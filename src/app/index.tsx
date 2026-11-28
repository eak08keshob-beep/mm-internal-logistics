import Ionicons from '@expo/vector-icons/Ionicons'
import * as Notifications from 'expo-notifications'
import { useCallback, useEffect, useRef, useState, type ComponentType, type Ref } from 'react'
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
  type WebViewProps,
} from 'react-native-webview'

const AppWebView = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebView> }>
import {
  getBiometricStatus,
  isBiometricLockEnabled,
  promptBiometric,
  setBiometricLockEnabled,
} from '../lib/biometrics'
import { getExpoPushToken } from '../lib/push'

const BASE_URL = 'https://www.mminternallogistics.com'
const ALLOWED_HOSTS = new Set(['mminternallogistics.com', 'www.mminternallogistics.com'])

function resolveAppUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  if (raw.startsWith('/')) return `${BASE_URL}${raw}`
  try {
    const parsed = new URL(raw)
    if (ALLOWED_HOSTS.has(parsed.hostname)) return parsed.toString()
  } catch {}
  return null
}

export default function LogisticsPortalScreen() {
  const insets = useSafeAreaInsets()
  const webViewRef = useRef<WebView>(null)
  const [canGoBack, setCanGoBack] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pushToken, setPushToken] = useState<string | null>(null)
  const [locked, setLocked] = useState(false)
  const [lockChecked, setLockChecked] = useState(false)
  const [targetUrl, setTargetUrl] = useState(BASE_URL)
  const appStateRef = useRef(AppState.currentState)

  const postToWeb = useCallback((payload: object) => {
    const json = JSON.stringify(payload)
    // Deliver via postMessage + global fallback so Next.js client hooks receive it reliably.
    const script = `
      (function() {
        try {
          var msg = ${json};
          if (msg && msg.type === 'expo-push-token') {
            window.__MM_PUSH_TOKEN__ = { token: msg.token, platform: msg.platform };
          }
          window.postMessage(JSON.stringify(msg), '*');
        } catch (e) {}
      })();
      true;
    `
    webViewRef.current?.injectJavaScript(script)
  }, [])

  const unlock = useCallback(async () => {
    const ok = await promptBiometric('Unlock MM Internal Logistics')
    if (ok) setLocked(false)
  }, [])

  // Initial biometric lock check + background-to-foreground lock trigger
  useEffect(() => {
    isBiometricLockEnabled().then(async (enabled) => {
      if (enabled) {
        setLocked(true)
        const ok = await promptBiometric('Unlock MM Internal Logistics')
        if (ok) setLocked(false)
      }
      setLockChecked(true)
    })

    const sub = AppState.addEventListener('change', async (nextState) => {
      const prev = appStateRef.current
      appStateRef.current = nextState
      if ((prev === 'background' || prev === 'inactive') && nextState === 'active') {
        const enabled = await isBiometricLockEnabled()
        if (enabled) {
          setLocked(true)
          const ok = await promptBiometric('Unlock MM Internal Logistics')
          if (ok) setLocked(false)
        }
      }
    })
    return () => sub.remove()
  }, [])

  // Fetch Expo push token on launch and push it into WebView
  useEffect(() => {
    getExpoPushToken().then((tok) => {
      if (tok) {
        setPushToken(tok)
        postToWeb({ type: 'expo-push-token', token: tok, platform: Platform.OS })
      }
    })
  }, [postToWeb])

  // Deep link to notification URL on tap (cold start + background/foreground)
  useEffect(() => {
    Notifications.getLastNotificationResponseAsync().then((res) => {
      const next = resolveAppUrl(res?.notification.request.content.data?.url)
      if (next) setTargetUrl(next)
    })
    const sub = Notifications.addNotificationResponseReceivedListener((res) => {
      const next = resolveAppUrl(res.notification.request.content.data?.url)
      if (next) {
        setTargetUrl(next)
        webViewRef.current?.injectJavaScript(`window.location.href = ${JSON.stringify(next)}; true;`)
      }
    })
    return () => sub.remove()
  }, [])

  // Android hardware back button navigates within the WebView first
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack()
        return true
      }
      return false
    })
    return () => sub.remove()
  }, [canGoBack])

  const handleBridgeMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      let msg: { type?: string; enabled?: boolean } | null = null
      try {
        msg = JSON.parse(event.nativeEvent.data)
      } catch {
        return
      }
      if (!msg?.type) return

      if (msg.type === 'request-push-token') {
        const tok = pushToken ?? (await getExpoPushToken())
        if (tok) {
          setPushToken(tok)
          postToWeb({ type: 'expo-push-token', token: tok, platform: Platform.OS })
        }
      } else if (msg.type === 'biometric-status-request') {
        postToWeb(await getBiometricStatus())
      } else if (msg.type === 'biometric-set' && typeof msg.enabled === 'boolean') {
        postToWeb(await setBiometricLockEnabled(msg.enabled))
      }
    },
    [pushToken, postToWeb],
  )

  const preloadedBridgeScript = pushToken
    ? `window.__MM_PUSH_TOKEN__ = ${JSON.stringify({ token: pushToken, platform: Platform.OS })}; true;`
    : 'true;'

  // Respect status bar at top and Android 3-button / gesture navigation bar at bottom
  const paddingTop = insets.top
  const paddingBottom = Math.max(insets.bottom, 16)

  if (!lockChecked) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#1E3A8A" />
      </View>
    )
  }

  return (
    <View style={[styles.container, { paddingTop, paddingBottom }]}>
      {loadError ? (
        <View style={styles.center}>
          <Ionicons name="cloud-offline-outline" size={44} color="#64748B" />
          <Text style={styles.errorTitle}>Could not load MM Internal Logistics</Text>
          <Text style={styles.errorBody}>{loadError}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setLoadError(null)
              setLoading(true)
              webViewRef.current?.reload()
            }}
            style={styles.retryButton}
          >
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <AppWebView
          ref={webViewRef}
          source={{ uri: targetUrl }}
          style={styles.webview}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          allowFileAccess
          allowsBackForwardNavigationGestures
          pullToRefreshEnabled
          injectedJavaScriptBeforeContentLoaded={preloadedBridgeScript}
          onMessage={handleBridgeMessage}
          onNavigationStateChange={(nav: WebViewNavigation) => setCanGoBack(nav.canGoBack)}
          onLoadStart={() => setLoading(true)}
          onLoadEnd={() => {
            setLoading(false)
            if (pushToken) {
              postToWeb({ type: 'expo-push-token', token: pushToken, platform: Platform.OS })
            }
          }}
          onError={(e) => {
            setLoading(false)
            setLoadError(e.nativeEvent.description || 'Check your internet connection and try again.')
          }}
          onShouldStartLoadWithRequest={(req) => {
            try {
              const url = new URL(req.url)
              if (url.protocol === 'http:' || url.protocol === 'https:') {
                if (ALLOWED_HOSTS.has(url.hostname) || url.hostname.endsWith('.vercel.app')) {
                  return true
                }
                Linking.openURL(req.url).catch(() => {})
                return false
              }
              Linking.openURL(req.url).catch(() => {})
              return false
            } catch {
              return true
            }
          }}
        />
      )}

      {loading && !loadError ? (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color="#1E3A8A" />
        </View>
      ) : null}

      {locked ? (
        <View style={styles.lockOverlay}>
          <Ionicons name="lock-closed" size={44} color="#1E3A8A" />
          <Text style={styles.lockTitle}>MM Internal Logistics Locked</Text>
          <Text style={styles.lockBody}>Authenticate to open your workspace.</Text>
          <Pressable accessibilityRole="button" onPress={unlock} style={styles.retryButton}>
            <Text style={styles.retryText}>Unlock</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  webview: { flex: 1, backgroundColor: '#FFFFFF' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12, backgroundColor: '#FFFFFF' },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  lockOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
    backgroundColor: '#FFFFFF',
  },
  lockTitle: { fontSize: 20, fontWeight: '700', color: '#0F172A', textAlign: 'center' },
  lockBody: { fontSize: 14, color: '#64748B', textAlign: 'center' },
  errorTitle: { fontSize: 18, fontWeight: '700', color: '#0F172A', textAlign: 'center' },
  errorBody: { fontSize: 14, color: '#64748B', textAlign: 'center' },
  retryButton: {
    marginTop: 8,
    backgroundColor: '#1E3A8A',
    borderRadius: 10,
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  retryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
})
