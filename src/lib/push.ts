import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
})

export const EXPO_PROJECT_ID =
  Constants.expoConfig?.extra?.eas?.projectId ??
  Constants.easConfig?.projectId ??
  '0765e608-72b1-4ea4-b2cb-5eb3997fc6b1'

/** Configures high-priority default notification channel for Android (matches backend channelId: "default"). */
export async function ensureNotificationChannel(): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Logistics Alerts',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: '#1E3A8A',
      sound: 'default',
      enableVibrate: true,
      showBadge: true,
      enableLights: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    })
  }
}

/** Requests notification permission and returns the Expo push token if granted. */
export async function getExpoPushToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null
  try {
    await ensureNotificationChannel()
    let { status } = await Notifications.getPermissionsAsync()
    if (status !== 'granted') {
      const res = await Notifications.requestPermissionsAsync({
        ios: {
          allowAlert: true,
          allowBadge: true,
          allowSound: true,
        },
        android: {},
      })
      status = res.status
    }
    if (status !== 'granted') return null
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: EXPO_PROJECT_ID })
    return data
  } catch {
    return null
  }
}
