/**
 * Every query the browser caches (TanStack Query), by what it's about — so a change invalidates
 * everything it touched by prefix (lib/query/invalidate), the way eduard-app does it. Everything
 * about events lives under `events`: one prefix refreshes every list, detail and dashboard.
 */
export const queryKeys = {
  events: {
    all: ['events'] as const,
    /** The home feed: an obec with its mikroregion, or every obec (`all`). */
    upcoming: (viewing: string) => ['events', 'upcoming', viewing] as const,
    detail: (id: string) => ['events', 'detail', id] as const,
    /** "Moje akce" — what the user organizes, an obec admin's obec's too. */
    mine: (userId: string) => ['events', 'mine', userId] as const,
    /** The obec's dashboard (admin-obce): its events table, numbers and charts. */
    municipalityDashboard: (municipalityId: string, scope: string) =>
      ['events', 'municipality-dashboard', municipalityId, scope] as const,
  },
  /** The person's saved events (Oblíbené) — which ids, and the full list on /oblibene. */
  favorites: {
    all: ['favorites'] as const,
    ids: (userId: string) => ['favorites', 'ids', userId] as const,
    list: (userId: string) => ['favorites', 'list', userId] as const,
  },
  imports: {
    all: ['imports'] as const,
    panel: (municipalityId: string) => ['imports', 'panel', municipalityId] as const,
    pendingCount: (municipalityId: string) => ['imports', 'pending-count', municipalityId] as const,
  },
  notifications: {
    all: ['notifications'] as const,
    unreadCount: ['notifications', 'unread-count'] as const,
  },
  jobs: {
    status: (jobId: string) => ['jobs', 'status', jobId] as const,
  },
  platform: {
    /** The superadmin's overview of event sources and how their reads went. */
    importProblems: ['platform', 'import-problems'] as const,
  },
} as const
