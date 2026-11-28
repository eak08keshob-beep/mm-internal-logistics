import * as LocalAuthentication from 'expo-local-authentication'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

const LOCK_ENABLED_KEY = 'mm.biometric.lock.enabled'

export type BiometricKind = 'faceid' | 'touchid' | 'fingerprint' | 'face' | 'none'

export type BiometricStatus = {
  type: 'biometric-status'
  available: boolean
  enrolled: boolean
  kind: BiometricKind
  enabled: boolean
  error?: string
}

async function detectKind(): Promise<BiometricKind> {
  const types = await LocalAuthentication.supportedAuthenticationTypesAsync().catch(
    () => [] as LocalAuthentication.AuthenticationType[],
  )
  if (Platform.OS === 'ios') {
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'faceid'
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'touchid'
  } else {
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'fingerprint'
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'face'
  }
  return 'none'
}

export async function isBiometricLockEnabled(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(LOCK_ENABLED_KEY)) === '1'
  } catch {
    return false
  }
}

export async function getBiometricStatus(error?: string): Promise<BiometricStatus> {
  const [available, enrolled, kind, enabled] = await Promise.all([
    LocalAuthentication.hasHardwareAsync().catch(() => false),
    LocalAuthentication.isEnrolledAsync().catch(() => false),
    detectKind(),
    isBiometricLockEnabled(),
  ])
  return {
    type: 'biometric-status',
    available,
    enrolled,
    kind,
    enabled: available && enrolled ? enabled : false,
    ...(error ? { error } : {}),
  }
}

export async function promptBiometric(reason = 'Unlock MM Internal Logistics'): Promise<boolean> {
  try {
    const res = await LocalAuthentication.authenticateAsync({
      promptMessage: reason,
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    })
    return res.success
  } catch {
    return false
  }
}

export async function setBiometricLockEnabled(next: boolean): Promise<BiometricStatus> {
  const ok = await promptBiometric(next ? 'Enable biometric lock' : 'Disable biometric lock')
  if (!ok) {
    return getBiometricStatus('Verification was cancelled.')
  }
  await SecureStore.setItemAsync(LOCK_ENABLED_KEY, next ? '1' : '0').catch(() => {})
  return getBiometricStatus()
}
