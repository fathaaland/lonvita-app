import { Ionicons } from '@expo/vector-icons'
import { Tabs } from 'expo-router'
import { Platform, StyleSheet, type ColorValue } from 'react-native'

import { colors, fontSize } from '@/theme'

const icon =
  (name: keyof typeof Ionicons.glyphMap, focusedName: keyof typeof Ionicons.glyphMap) =>
  ({ focused, color, size }: { focused: boolean; color: ColorValue; size: number }) => (
    <Ionicons name={focused ? focusedName : name} size={size} color={color as string} />
  )

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.purpleDark,
        tabBarInactiveTintColor: colors.inkFaint,
        tabBarLabelStyle: styles.label,
        tabBarStyle: styles.bar,
        tabBarItemStyle: styles.item,
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Domů', tabBarIcon: icon('home-outline', 'home') }}
      />
      <Tabs.Screen
        name="my-events"
        options={{ title: 'Moje akce', tabBarIcon: icon('ticket-outline', 'ticket') }}
      />
      <Tabs.Screen
        name="notifications"
        options={{ title: 'Oznámení', tabBarIcon: icon('notifications-outline', 'notifications') }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profil', tabBarIcon: icon('person-outline', 'person') }}
      />
    </Tabs>
  )
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: colors.surface,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    height: Platform.OS === 'ios' ? 86 : 66,
    paddingTop: 6,
  },
  item: {
    paddingBottom: Platform.OS === 'ios' ? 2 : 8,
  },
  label: {
    fontSize: fontSize.xs,
    fontWeight: '600',
  },
})
