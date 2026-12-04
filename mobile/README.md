# Lonvita – mobilní aplikace (Expo)

Nativní klient k existujícímu Next.js + Payload API. React Native 0.88, Expo SDK 58, Expo Router,
TypeScript. Aplikace je záměrně **samostatný projekt** v `mobile/` — web ani admin se nemění.

## Co umí

- přihlášení e-mailem a heslem, registrace, ověření e-mailu kódem,
- **passkeys** (Face ID / Touch ID / Android biometrika) pro přihlášení i správu zařízení,
- seznam nadcházejících akcí, filtr na obec, řazení podle vzdálenosti,
- detail akce, přihlášení/odhlášení, stav žádosti,
- „Moje akce“ (nadcházející / proběhlé),
- oznámení v aplikaci + **push** přes Expo Push Service,
- profil, změna fotky z kamery/galerie, smazání účtu (App Store 5.1.1(v)),
- deep linky `lonvita://…` a `https://app.lonvita.cz/akce/…`.

## Rychlý start

```bash
cd mobile
cp .env.example .env
# V .env nastavte EXPO_PUBLIC_API_URL na adresu svého Next.js serveru.
# Z telefonu nesmí být "localhost" — použijte LAN IP počítače, např. http://192.168.1.20:3000
npm install
npx expo start
```

> **Expo Go nestačí** na passkeys ani push. Pro vývoj těchto funkcí potřebujete development build
> (`npx expo run:android` / `npx expo run:ios`, nebo EAS profil `development`). Běžné obrazovky
> (akce, profil, přihlášení heslem) v Expo Go fungují.

### Požadavky

- Node 20+, npm 10+
- pro lokální iOS build: macOS + Xcode 16+ (na tomto stroji Xcode není, použijte EAS Build)
- pro lokální Android build: JDK 17–21 (JDK 25 může Gradle odmítnout; EAS Build to řeší)
- účet Expo (zdarma) a EAS CLI: `npm i -g eas-cli`

## Skripty

| Příkaz | Co dělá |
|---|---|
| `npm start` | Metro + QR pro development build |
| `npm run android` | lokální Android build a instalace |
| `npm run ios` | lokální iOS build a instalace (jen macOS + Xcode) |
| `npm run typecheck` | TypeScript bez emitování |
| `npm run doctor` | kontrola verzí Expo modulů |

Z rootu: `pnpm mobile:start`, `pnpm mobile:typecheck`.

## EAS Build – Android APK z webu

```bash
cd mobile
npx eas-cli login
npx eas-cli init            # zapíše extra.eas.projectId do app.json
npx eas-cli build -p android --profile preview
```

Profil `preview` v `eas.json` staví **APK** s interní distribucí. Po dokončení dostanete odkaz
(QR) — tím se APK distribuuje mimo Google Play. Uživatel musí v Androidu povolit instalaci
z neznámých zdrojů a Play Protect může zobrazit varování.

Produkční build pro Play je AAB:

```bash
npx eas-cli build -p android --profile production
npx eas-cli submit -p android --profile production
```

### Podepisovací klíč

EAS při prvním buildu nabídne vygenerování keystore. Nechte ho EAS spravovat, dokud nebude potřeba
vlastní. Později: `npx eas-cli credentials` → Android → Keystore.

Pro passkeys a App Links je potřeba **SHA-256 otisk**:

- z EAS credentials (upload key),
- z Play Console → App integrity → App signing key certificate (Play App Signing).

Oba otisky patří do `ANDROID_SHA256_CERT_FINGERPRINTS` na serveru (viz níže). Android používá
pro passkeys i App Links jen otisky, které najde v `assetlinks.json`.

## EAS Build – iOS a TestFlight

Předpoklad: funkční Apple Developer Program a App ID `cz.lonvita.app`.

```bash
cd mobile
npx eas-cli build -p ios --profile production
npx eas-cli submit -p ios --profile production
```

EAS při prvním buildu vyřeší certifikát, provisioning profile a Associated Domains. Push klíč
(APNs) nahrajete v `npx eas-cli credentials` → iOS → Push Notifications. TestFlight build je
dostupný po zpracování v App Store Connect; externí testeři potřebují beta review.

## Push notifikace

1. **Expo projekt** – `eas init` nastaví `extra.eas.projectId`; aplikace ho použije pro
   `getExpoPushTokenAsync`. Volitelně lze stejný ID dát do `EXPO_PUBLIC_EAS_PROJECT_ID`.
2. **Android / FCM** – ve Firebase Console vytvořte projekt, přidejte Android app s package
   `cz.lonvita.app`, stáhněte `google-services.json` do `mobile/`. V EAS credentials nahrajte
   **FCM V1 service account key** (Firebase → Project settings → Service accounts → Generate new
   private key). Tento JSON je tajný, do gitu nepatří.
3. **iOS / APNs** – Apple Developer → Keys → nový APNs Auth Key (.p8). Nahrajte ho v EAS
   credentials. (`GoogleService-Info.plist` není pro Expo push potřeba.)
4. Server volitelně `EXPO_ACCESS_TOKEN` (Expo → Access Tokens) pro vyšší limity a sledování.

Token se registruje na `POST /api/notifications/device-tokens` po přihlášení a při každém startu.
Při odhlášení se revokuje. Push se posílá z `afterChange` hooku kolekce `Notifications`.

## Passkeys

Server i aplikace musí mít stejnou doménu. Používáme `app.lonvita.cz`.

### Server

Do prostředí serveru:

```env
WEBAUTHN_RP_ID=app.lonvita.cz
WEBAUTHN_ALLOWED_ORIGINS=https://app.lonvita.cz
APPLE_TEAM_ID=XXXXXXXXXX
IOS_BUNDLE_ID=cz.lonvita.app
ANDROID_PACKAGE_NAME=cz.lonvita.app
ANDROID_SHA256_CERT_FINGERPRINTS=AA:BB:...,CC:DD:...
```

Android navíc posílá origin `android:apk-key-hash:<…>`. Přesnou hodnotu zjistíte z chyby serveru
(`expectedOrigin`) při prvním pokusu a přidejte ji do `WEBAUTHN_ALLOWED_ORIGINS` (čárkou oddělené).

Ověření souborů:

```bash
curl -s https://app.lonvita.cz/.well-known/apple-app-site-association | jq
curl -s https://app.lonvita.cz/.well-known/assetlinks.json | jq
```

Apple cache: `https://app-site-association.cdn-apple.com/a/v1/app.lonvita.cz`.
Android kontrola:
`https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://app.lonvita.cz&relation=delegate_permission/common.get_login_creds`.

### Aplikace

`app.json` už obsahuje:

- iOS `associatedDomains`: `webcredentials:app.lonvita.cz`, `applinks:app.lonvita.cz`,
- Android `intentFilters` pro `https://app.lonvita.cz/akce/*` a `/oznameni/*`.

Po změně associated domains je potřeba nový build (nestačí OTA update).

## Deep linky

- schéma: `lonvita://`
- univerzální odkazy: `https://app.lonvita.cz/akce/12`, `/oznameni`
- notifikace nesou `data.link` ve webovém tvaru (`/akce/12`); aplikace ho mapuje na `/events/12`.

Pro test: `npx uri-scheme open "lonvita://events/12" --android` (nebo `--ios`).

## Struktura

```
mobile/
  app/                    # Expo Router
    (auth)/               # přihlášení, registrace
    (tabs)/               # Domů, Moje akce, Oznámení, Profil
    events/[id].tsx       # detail akce
    verify-email.tsx
  src/
    components/           # Button, TextField, EventCard, …
    lib/                  # api, push, passkeys, storage, mapování, formátování
    providers/auth.tsx    # session, profil, role, passkeys
    theme.ts              # barvy a rozměry webového design systému
```

## Řešení potíží

| Problém | Řešení |
|---|---|
| `Network request failed` | `EXPO_PUBLIC_API_URL` musí být dosažitelné z telefonu (LAN IP, ne localhost); server musí běžet. |
| Passkey se nenabídne | Musí být development/produkční build, ne Expo Go; musí být nasazené AASA/assetlinks a správný `WEBAUTHN_RP_ID`. |
| Push token se nenačte | Simulátor push neumí; chybí FCM/APNs credentials nebo `projectId`. |
| Registrace vrátí 428 | Server má zapnutý Cloudflare Turnstile. Aplikace má otevřít `/nativni-overeni` v prohlížeči; zkontrolujte, že je stránka nasazená, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` je nastavený a schéma `lonvita://` sedí. |
| iOS build selže na podpisu | Dokončete Apple Developer účet a spusťte `eas credentials`. |

## Co ještě chybí před veřejným vydáním

Viz `docs/nativni-aplikace.md` — zejména Google přihlášení (a s ním Sign in with Apple), offline
režim, testy a App Store/Play metadata.

Přesný seznam funkcí, které ještě chybí do plné parity s webem (účastník → organizátor → obec →
superadmin), je v [`docs/nativni-parita.md`](../docs/nativni-parita.md).
