import type { CollectionConfig } from 'payload'

import { sendPushToUser } from '@/lib/notifications/push'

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
      type: 'relationship',
      relationTo: 'users',
      required: true,
      admin: {
        description: 'Recipient of this notification.',
      },
    },
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    {
      name: 'message',
      type: 'textarea',
      required: true,
    },
    {
      name: 'link',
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
      name: 'readAt',
      type: 'date',
      index: true,
      admin: {
        description: 'Set when the recipient opens/dismisses the notification.',
      },
    },
  ],
  hooks: {
    // Every in-app notification also reaches the phone, if the account has a live push token.
    // Fire-and-forget: the row is already written, and a dead phone must not fail the operation.
    afterChange: [
      ({ doc, operation, req }) => {
        if (operation !== 'create') return
        const userId = typeof doc.user === 'object' ? doc.user.id : doc.user
        if (userId == null) return
        void sendPushToUser(req.payload, userId, {
          title: doc.title,
          message: doc.message,
          link: doc.link,
        }).catch((error) =>
          req.payload.logger.error({ err: error, userId }, 'Push notification failed'),
        )
      },
    ],
  },
  timestamps: true,
}
