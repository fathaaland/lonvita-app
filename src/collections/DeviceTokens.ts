import type { Access, CollectionConfig } from 'payload'

/** Push tokens are managed by the app through /api/notifications/device-tokens, never by a client
 * hitting Payload's generic REST surface. */
const adminOnly: Access = ({ req }) => req.user?.role === 'admin'

/**
 * One row per installed app instance that agreed to notifications. Expo's push service relays to
 * APNs/FCM; this table only keeps the opaque Expo push token and the account it belongs to.
 */
export const DeviceTokens: CollectionConfig = {
  slug: 'device-tokens',
  labels: {
    singular: 'Device token',
    plural: 'Device tokens',
  },
  admin: {
    useAsTitle: 'token',
    defaultColumns: ['user', 'platform', 'lastSeenAt', 'revokedAt'],
    description: 'Push tokens of installed app instances. Never shown to other users.',
  },
  access: {
    read: adminOnly,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  fields: [
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      index: true,
    },
    {
      name: 'platform',
      type: 'select',
      required: true,
      options: [
        { label: 'iOS', value: 'ios' },
        { label: 'Android', value: 'android' },
      ],
    },
    {
      name: 'token',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { description: 'Expo push token (ExponentPushToken[…]).' },
    },
    {
      name: 'appVersion',
      type: 'text',
    },
    {
      name: 'lastSeenAt',
      type: 'date',
      index: true,
    },
    {
      name: 'revokedAt',
      type: 'date',
      index: true,
      admin: { description: 'Set on sign-out or when APNs/FCM says the token is gone.' },
    },
  ],
  timestamps: true,
}
