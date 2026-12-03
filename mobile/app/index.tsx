import { LoadingView } from '@/components/LoadingView'

/** The root redirects by session state in `_layout.tsx`; this is only the first frame. */
export default function Index() {
  return <LoadingView />
}
