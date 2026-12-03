import { Redirect } from 'expo-router'

/** The root opens the public feed. Signed-in users land here too — the tabs are the app's home for
 * everyone; the routing guard in `_layout.tsx` only moves them for verification or onboarding. */
export default function Index() {
  return <Redirect href="/(tabs)" />
}
