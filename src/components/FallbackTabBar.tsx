import { MaterialCommunityIcons } from '@expo/vector-icons'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { TabNavItem } from '../lib/webview-enhancements'

interface FallbackTabBarProps {
  tabs: TabNavItem[]
  pathname: string
  bottomInset: number
  onNavigate: (href: string, openMenu?: boolean) => void
}

function isTabActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

function iconForHref(href: string): keyof typeof MaterialCommunityIcons.glyphMap {
  if (href === '/') return 'home-outline'
  if (href.startsWith('/shipments')) return 'truck-outline'
  if (href.startsWith('/jobs')) return 'wrench-outline'
  if (href.startsWith('/stock')) return 'cube-outline'
  return 'view-grid-outline'
}

/**
 * Fallback bottom navigation bar displayed seamlessly whenever the active web
 * route (such as /jobs Repairs) omits MobileTabBar, keeping navigation pinned
 * to the bottom above Android's navigation buttons.
 */
export function FallbackTabBar({ tabs, pathname, bottomInset, onNavigate }: FallbackTabBarProps) {
  return (
    <View style={[styles.bar, { paddingBottom: bottomInset }]}>
      <View style={styles.row}>
        {tabs.map((tab) => {
          const active = isTabActive(tab.href, pathname)
          const color = active ? '#144E95' : '#64748B'
          return (
            <Pressable
              key={tab.href}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onNavigate(tab.href, false)}
              style={styles.tab}
            >
              <View style={[styles.pill, active && styles.pillActive]}>
                <MaterialCommunityIcons name={iconForHref(tab.href)} size={21} color={color} />
              </View>
              <Text numberOfLines={1} style={[styles.label, active && styles.labelActive]}>
                {tab.label}
              </Text>
            </Pressable>
          )
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open workspace menu"
          onPress={() => onNavigate('/', true)}
          style={styles.tab}
        >
          <View style={styles.pill}>
            <MaterialCommunityIcons name="menu" size={21} color="#64748B" />
          </View>
          <Text numberOfLines={1} style={styles.label}>
            Menu
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  row: {
    height: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
  },
  pill: {
    width: 48,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActive: {
    backgroundColor: '#EFF6FF',
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
    color: '#64748B',
  },
  labelActive: {
    color: '#144E95',
    fontWeight: '600',
  },
})
