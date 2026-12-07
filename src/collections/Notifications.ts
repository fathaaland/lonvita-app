import type { CollectionConfig, FieldAccess } from 'payload'

// Over the API a recipient may only mark a notification read: recipient, text and link are written by
// server hooks (overrideAccess). Without this, PATCHing one's own row with {user: victim, link: phishing}
// moved it into someone else's inbox.
const serverOnly: { create: FieldAccess; update: FieldAccess } = { create: () => false, update: () => false }

export const Notifications: CollectionConfig = {
  slug: 'notifications',
  labels: {
    singular: 'Notification',
    plural: 'Notifications',
  },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['user', 'title', 'readAt', 'createdAt'],
    description: 'In-app notifications. Written by server-side hooks (overrideAccess), not user-created.',
  },
  access: {
    read: ({ req: { user } }) => {
      if (!user) return false
      if (user.role === 'admin') return true
      return { user: { equals: user.id } }
    },
    create: () => false,
    // A user may only touch their own notifications — in practice, marking `readAt`.
    update: ({ req: { user } }) => {
      if (!user) return false
      if (user.role === 'admin') return true
      return { user: { equals: user.id } }
    },
    delete: () => false,
  },
  fields: [
    {
      name: 'user',
      access: serverOnly,
      type: 'relationship',
      relationTo: 'users',
      required: true,
      admin: {
        description: 'Recipient of this notification.',
      },
    },
    {
      name: 'title',
      access: serverOnly,
      type: 'text',
      required: true,
    },
    {
      name: 'message',
      access: serverOnly,
      type: 'textarea',
      required: true,
    },
    {
      name: 'link',
      access: serverOnly,
      type: 'text',
      admin: {
        description: 'In-app route opened when the notification is clicked, e.g. "/akce/12". Empty = not clickable.',
      },
    },
    {
      // A broadcast that may run twice (a worker job retried after a crash) names each recipient's
      // copy, so the rerun skips those already written instead of doubling them.
      name: 'dedupKey',
      type: 'text',
      unique: true,
      access: { read: () => false, create: () => false, update: () => false },
      admin: { hidden: true },
    },
    {
      // User ids whose name, e-mail or own words the text carries (shared/notify `about`) — the row
      // goes when any of them deletes their account.
      name: 'aboutUsers',
      type: 'json',
      access: { read: () => false, create: () => false, update: () => false },
      admin: { hidden: true },
    },
    {
      name: 'readAt',
      type: 'date',
      index: true,
      admin: {
        description: 'Set when the recipient opens/dismisses the notification.',
      },
    },
  ],
  timestamps: true,
}
