import type { Access, CollectionConfig } from 'payload'

/** Passkeys are security plumbing, not content: the app manages them through the scoped
 * /api/auth/passkey routes (Local API, overrideAccess), never through Payload's own REST surface. */
const adminOnly: Access = ({ req }) => req.user?.role === 'admin'

/**
 * One row per passkey (WebAuthn credential). The private key never leaves the device; this is only
 * the public key plus the replay counter. A Face ID / Touch ID / Android biometric unlock is the
 * platform authenticator's job — no face image or fingerprint is stored here.
 */
export const WebAuthnCredentials: CollectionConfig = {
  slug: 'webauthn-credentials',
  labels: {
    singular: 'Passkey',
    plural: 'Passkeys',
  },
  admin: {
    useAsTitle: 'deviceLabel',
    defaultColumns: ['user', 'deviceLabel', 'lastUsedAt', 'createdAt'],
    description: 'Passkeys (Face ID / Touch ID / Android biometrics). Public keys only — no biometric data.',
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
      name: 'credentialId',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { description: 'Base64url credential ID returned by the authenticator.' },
    },
    {
      name: 'publicKey',
      type: 'text',
      required: true,
      admin: { description: 'Base64url COSE public key. Safe to store; the private key stays on the device.' },
    },
    {
      name: 'counter',
      type: 'number',
      required: true,
      defaultValue: 0,
      admin: { description: 'Signature counter — must only ever grow.' },
    },
    {
      name: 'transports',
      type: 'text',
      admin: { description: 'JSON array of authenticator transports (internal, hybrid, usb…).' },
    },
    {
      name: 'deviceLabel',
      type: 'text',
      admin: { description: 'Human name shown in the profile, e.g. "iPhone Jana".' },
    },
    {
      name: 'deviceType',
      type: 'text',
      admin: { description: 'singleDevice | multiDevice.' },
    },
    {
      name: 'backedUp',
      type: 'checkbox',
      defaultValue: false,
    },
    {
      name: 'aaguid',
      type: 'text',
      admin: { description: "Authenticator's attestation GUID — tells iCloud Keychain from Google Password Manager." },
    },
    {
      name: 'lastUsedAt',
      type: 'date',
      index: true,
    },
  ],
  timestamps: true,
}
