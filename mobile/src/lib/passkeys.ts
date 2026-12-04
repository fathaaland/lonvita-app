import type * as PasskeysModule from 'react-native-passkeys'

/** `react-native-passkeys` binds to native code that is not in Expo Go. Loading it lazily lets the
 * rest of the app run there and simply report that passkeys need a development build. */
type Module = typeof PasskeysModule

let loaded: Promise<Module> | null = null

async function load(): Promise<Module> {
  loaded ??= import('react-native-passkeys')
  return loaded
}

export async function passkeysSupported(): Promise<boolean> {
  try {
    return (await load()).isSupported()
  } catch {
    return false
  }
}

export async function createPasskey(
  options: unknown,
): Promise<Awaited<ReturnType<Module['create']>>> {
  const module = await load()
  // The server's options come from SimpleWebAuthn and are already the JSON shape the module
  // expects; the cast only bridges the two packages' nominal types.
  return module.create(options as Parameters<Module['create']>[0])
}

export async function getPasskey(
  options: unknown,
): Promise<Awaited<ReturnType<Module['get']>>> {
  const module = await load()
  return module.get(options as Parameters<Module['get']>[0])
}
