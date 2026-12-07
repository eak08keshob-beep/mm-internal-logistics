import Ionicons from '@expo/vector-icons/Ionicons'
import * as Notifications from 'expo-notifications'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Dimensions,
  Linking,
  PermissionsAndroid,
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
import { nativeWallet } from '../../modules/mm-wallet'
import { FallbackTabBar } from '../components/FallbackTabBar'
import {
  DEFAULT_WORKSPACE_TABS,
  buildPreloadedScript,
  isWorkspaceRoute,
  type TabNavItem,
} from '../lib/webview-enhancements'
import {
  getBiometricStatus,
  isBiometricLockEnabled,
  promptBiometric,
  setBiometricLockEnabled,
} from '../lib/biometrics'
import { getExpoPushToken } from '../lib/push'

const AppWebView = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebView> }>

const BASE_URL = 'https://www.mminternallogistics.com'
const ALLOWED_HOSTS = new Set(['mminternallogistics.com', 'www.mminternallogistics.com'])
const RELOCK_AFTER_MS = 60_000

function resolveAppUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  if (raw.startsWith('/')) return `${BASE_URL}${raw}`
  try {
    const parsed = new URL(raw)
    if (ALLOWED_HOSTS.has(parsed.hostname)) return parsed.toString()
  } catch {}
  return null
}

function isWalletPass(url: string): boolean {
  try {
    const { pathname } = new URL(url)
    return /^\/api\/logistics\/badge\/[^/]+\/pass$/.test(pathname) || pathname.endsWith('.pkpass')
  } catch {
    return false
  }
}

export default function LogisticsPortalScreen() {
  const insets = useSafeAreaInsets()
  const webViewRef = useRef<WebView>(null)
  const [canGoBack, setCanGoBack] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pushToken, setPushToken] = useState<string | null>(null)
  const [locked, setLocked] = useState(false)
  const [lockChecked, setLockChecked] = useState(false)
  const [targetUrl, setTargetUrl] = useState(BASE_URL)
  const [rootHeight, setRootHeight] = useState<number | null>(null)
  const backgroundedAt = useRef<number | null>(null)

  const postToWeb = useCallback((payload: object) => {
    webViewRef.current?.postMessage(JSON.stringify(payload))
  }, [])

  const unlock = useCallback(async () => {
    const ok = await promptBiometric('Unlock MM Logistics')
    if (ok) setLocked(false)
  }, [])

  // Initial biometric lock check + background-to-foreground re-lock after RELOCK_AFTER_MS
  useEffect(() => {
    isBiometricLockEnabled().then(async (enabled) => {
      if (enabled) {
        setLocked(true)
        const ok = await promptBiometric('Unlock MM Logistics')
        if (ok) setLocked(false)
      }
      setLockChecked(true)
    })

    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        backgroundedAt.current = Date.now()
      } else if (nextState === 'active') {
        const bgAt = backgroundedAt.current
        backgroundedAt.current = null
        if (bgAt && Date.now() - bgAt > RELOCK_AFTER_MS) {
          const enabled = await isBiometricLockEnabled()
          if (enabled) {
            setLocked(true)
            const ok = await promptBiometric('Unlock MM Logistics')
            if (ok) setLocked(false)
          }
        }
      }
    })
    return () => sub.remove()
  }, [])

  // Request camera permission on Android for QR scanner ("Open product") & push token on launch
  useEffect(() => {
    if (Platform.OS === 'android') {
      PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA).catch(() => {})
    }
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

  // Android hardware back button navigates inside WebView when possible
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

  const [initialLoading, setInitialLoading] = useState(true)
  const [navBusy, setNavBusy] = useState(false)
  const [addingPass, setAddingPass] = useState(false)
  const [webSafeTop, setWebSafeTop] = useState<number | null>(null)
  const [webSafeBottom, setWebSafeBottom] = useState<number | null>(null)
  const [hasWebTabBar, setHasWebTabBar] = useState(false)
  const [webPathname, setWebPathname] = useState('/')
  const [knownTabs, setKnownTabs] = useState<TabNavItem[]>(DEFAULT_WORKSPACE_TABS)

  useEffect(() => {
    const safetyTimer = setTimeout(() => setInitialLoading(false), 3500)
    return () => clearTimeout(safetyTimer)
  }, [])

  const handleBridgeMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      let msg: {
        type?: string
        enabled?: boolean
        busy?: boolean
        pathname?: string
        hasTabBar?: boolean
        safeTop?: number | null
        safeBottom?: number | null
        tabs?: TabNavItem[] | null
      } | null = null
      try {
        msg = JSON.parse(event.nativeEvent.data)
      } catch {
        return
      }
      if (!msg?.type) return

      if (msg.type === '__mm_layout_state') {
        setInitialLoading(false)
        setNavBusy(false)
        if (typeof msg.pathname === 'string') setWebPathname(msg.pathname)
        if (typeof msg.hasTabBar === 'boolean') setHasWebTabBar(msg.hasTabBar)
        if (typeof msg.safeTop === 'number') setWebSafeTop(msg.safeTop)
        if (typeof msg.safeBottom === 'number') setWebSafeBottom(msg.safeBottom)
        if (Array.isArray(msg.tabs) && msg.tabs.length > 0) setKnownTabs(msg.tabs)
      } else if (msg.type === '__mm_nav_state') {
        setNavBusy(Boolean(msg.busy))
      } else if (msg.type === 'request-push-token') {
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

  const preloadedBridgeScript = useMemo(
    () => buildPreloadedScript(pushToken ? { token: pushToken, platform: Platform.OS } : null, Platform.OS),
    [pushToken],
  )

  const addPass = useCallback(async (url: string) => {
    if (!nativeWallet) return
    setAddingPass(true)
    try {
      const result = await nativeWallet.addPassFromUrl(url)
      if (result === 'added') {
        Alert.alert('Added to Apple Wallet', 'Your MM Logistics badge is now in your Wallet.')
      } else if (result === 'alreadyAdded') {
        Alert.alert('Already in Apple Wallet', 'This badge is already in your Wallet.')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Please try again.'
      Alert.alert("Couldn't add to Apple Wallet", message)
    } finally {
      setAddingPass(false)
    }
  }, [])

  const webViewSource = useMemo(() => ({ uri: targetUrl }), [targetUrl])

  const handleFallbackNavigate = useCallback((href: string, openMenu?: boolean) => {
    const js = `if (typeof window.__MM_NAVIGATE__ === 'function') { window.__MM_NAVIGATE__(${JSON.stringify(href)}, ${Boolean(openMenu)}); } else { window.location.assign(${JSON.stringify(href)}); } true;`
    webViewRef.current?.injectJavaScript(js)
  }, [])

  // Avoid double bottom padding on Android: if the system Activity window already
  // stops above the 3-button navigation bar (screenHeight - rootHeight >= insets.bottom),
  // no extra inset is needed. When edge-to-edge IS active, Android Chromium WebView
  // already reports env(safe-area-inset-bottom) (> 4px), so React Native must keep
  // paddingBottom = 0 to avoid pushing MobileTabBar up by a second nav-bar height.
  const screenHeight = Dimensions.get('screen').height
  const needsEdgeToEdgeBottomInset =
    Platform.OS === 'android' &&
    rootHeight !== null &&
    insets.bottom > 0 &&
    screenHeight - rootHeight < insets.bottom - 4
  const webHandlesSafeTop = webSafeTop !== null && webSafeTop > 4
  const webHandlesSafeBottom = webSafeBottom === null || webSafeBottom > 4
  const showFallbackNav =
    !hasWebTabBar && isWorkspaceRoute(webPathname) && !loadError && !initialLoading && !locked
  const navBottomInset =
    Platform.OS === 'ios' ? insets.bottom : needsEdgeToEdgeBottomInset ? insets.bottom : 0
  const paddingTop = webHandlesSafeTop ? 0 : insets.top
  const paddingBottom = showFallbackNav
    ? 0
    : Platform.OS === 'ios'
      ? insets.bottom
      : needsEdgeToEdgeBottomInset && !webHandlesSafeBottom
        ? insets.bottom
        : 0

  if (!lockChecked) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#144E95" />
      </View>
    )
  }

  return (
    <View
      style={[styles.container, { paddingTop, paddingBottom }]}
      onLayout={(e) => setRootHeight(e.nativeEvent.layout.height)}
    >
      {loadError ? (
        <View style={styles.center}>
          <Ionicons name="cloud-offline-outline" size={44} color="#64748B" />
          <Text style={styles.errorTitle}>Could not load MM Internal Logistics</Text>
          <Text style={styles.errorBody}>{loadError}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setLoadError(null)
              webViewRef.current?.reload()
            }}
            style={styles.retryButton}
          >
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <AppWebView
            ref={webViewRef}
            source={webViewSource}
            style={styles.webview}
            applicationNameForUserAgent="MMLogisticsApp/1.0"
            javaScriptEnabled
            domStorageEnabled
            cacheEnabled
            cacheMode="LOAD_DEFAULT"
            textZoom={100}
            androidLayerType="hardware"
            overScrollMode="never"
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            mediaCapturePermissionGrantType="grant"
            allowFileAccess
            setSupportMultipleWindows={false}
            allowsBackForwardNavigationGestures
            pullToRefreshEnabled
            injectedJavaScriptBeforeContentLoaded={preloadedBridgeScript}
            onMessage={handleBridgeMessage}
            onLoadStart={() => setNavBusy(true)}
            onLoadProgress={(e) => {
              if (e.nativeEvent.progress >= 0.7) setInitialLoading(false)
              if (e.nativeEvent.progress >= 0.95) setNavBusy(false)
            }}
            onLoadEnd={() => {
              setInitialLoading(false)
              setNavBusy(false)
              webViewRef.current?.injectJavaScript(
                'if (typeof window.__MM_SYNC_LAYOUT__ === "function") window.__MM_SYNC_LAYOUT__(); true;',
              )
            }}
            onNavigationStateChange={(nav: WebViewNavigation) => {
              setCanGoBack(nav.canGoBack)
              if (nav.url) {
                try {
                  setWebPathname(new URL(nav.url).pathname)
                } catch {}
              }
            }}
            onOpenWindow={(e) => {
              const url = e.nativeEvent?.targetUrl
              if (url) Linking.openURL(url).catch(() => {})
            }}
            onShouldStartLoadWithRequest={(req) => {
              if (req.url.startsWith('http') && isWalletPass(req.url)) {
                if (nativeWallet) {
                  if (!addingPass) addPass(req.url)
                } else {
                  Linking.openURL(req.url).catch(() => {})
                }
                return false
              }
              return true
            }}
            onError={(e) => {
              setInitialLoading(false)
              setNavBusy(false)
              setLoadError(e.nativeEvent.description || 'Check your internet connection and try again.')
            }}
          />

          {navBusy && !initialLoading && !locked ? (
            <View pointerEvents="none" style={styles.navProgressTrack}>
              <View style={styles.navProgressBar} />
            </View>
          ) : null}

          {showFallbackNav ? (
            <FallbackTabBar
              tabs={knownTabs}
              pathname={webPathname}
              bottomInset={navBottomInset}
              onNavigate={handleFallbackNavigate}
            />
          ) : null}

          {initialLoading && !locked ? (
            <View pointerEvents="none" style={styles.initialLoadingOverlay}>
              <ActivityIndicator size="large" color="#144E95" />
              <Text style={styles.initialLoadingText}>Loading workspace…</Text>
            </View>
          ) : null}

          {addingPass ? (
            <View style={styles.passLoadingOverlay} accessibilityLiveRegion="polite">
              <View style={styles.passLoadingCard}>
                <ActivityIndicator size="large" color="#144E95" />
                <Text style={styles.initialLoadingText}>Preparing your Wallet pass…</Text>
              </View>
            </View>
          ) : null}
        </>
      )}

      {locked ? (
        <View style={styles.lockOverlay}>
          <Ionicons name="lock-closed" size={44} color="#144E95" />
          <Text style={styles.lockTitle}>MM Logistics is locked</Text>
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
  navProgressTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: '#DBEAFE',
    overflow: 'hidden',
  },
  navProgressBar: {
    width: '65%',
    height: '100%',
    backgroundColor: '#144E95',
  },
  initialLoadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
  },
  initialLoadingText: { fontSize: 14, fontWeight: '500', color: '#64748B' },
  passLoadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
  },
  passLoadingCard: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 24,
    paddingVertical: 20,
    borderRadius: 16,
    alignItems: 'center',
    gap: 12,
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
    backgroundColor: '#144E95',
    borderRadius: 10,
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  retryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
})
