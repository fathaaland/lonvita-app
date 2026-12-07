# Lonvita jako nativní aplikace — architektura, uvedení a checklist

> Stav: **rozhodnuto a rozpracováno** — React Native / Expo, ne Capacitor.
> Datum: 2026-12-03

## 1. Rozhodnutí

Lonvita dostane **samostatnou nativní aplikaci v React Native / Expo** (SDK 58, Expo Router,
TypeScript) v adresáři `mobile/`. Web a Payload admin zůstávají bez změny architektury; aplikace
konzumuje existující REST API.

Proč ne Capacitor / WebView:

- App Store hodnotí WebView obal podle guideline 4.2 jako „minimální funkcionalitu“ a může ho
  odmítnout. Nativní aplikace s passkeys, push, kamerou a polohou tomu předchází.
- Nativní push, passkeys a biometrika nejsou ve WebView spolehlivé (zejména iOS).
- React Native dává lepší výkon, nativní gesture a přístup k systémovým funkcím.
- Cena je vyšší (druhá sada obrazovek), ale rozsah první verze je záměrně „účastník“, ne celý web.

## 2. Architektura

```
┌─────────────────────────────────────┐
│  Expo / React Native aplikace       │
│  ├─ Expo Router (file-based)        │
│  ├─ SecureStore (JWT)               │
│  ├─ react-native-passkeys           │
│  ├─ expo-notifications + Expo Push  │
│  ├─ expo-location / expo-image-picker│
│  └─ Authorization: JWT <token>      │
└───────────────┬─────────────────────┘
                │ HTTPS (JSON)
┌───────────────▼─────────────────────┐
│ Next.js 16 + Payload 3.93           │
│  ├─ /api/auth/passkey/*   (nové)    │
│  ├─ /api/notifications/device-tokens│
│  ├─ /api/events/*         (stávající)│
│  ├─ /.well-known/apple-app-site-association
│  └─ /.well-known/assetlinks.json    │
└───────────────┬─────────────────────┘
                │
     PostgreSQL · Redis · S3 · Expo Push
```

### Autentizace

- Web dál používá httpOnly cookie `payload-token`.
- Nativní aplikace dostane **stejný JWT** v JSON odpovědi a posílá ho jako
  `Authorization: JWT <token>`. Server ho přijímá ve strategii
  `src/collections/auth/strategies/payload-token-jwt.ts`.
- Token má 2hodinovou platnost a nese `sid` session; odhlášení, reset hesla nebo zrušení session
  token zneplatní okamžitě. Aplikace si token obnovuje přes `POST /api/users/refresh-token`
  s Authorization hlavičkou, takže se nemusí každé dvě hodiny přihlašovat znovu.
- Passkeys vydávají token stejnou cestou (`buildPayloadToken`), takže web i aplikace končí
  v identické session.

### Co je hotové na serveru

| Oblast | Soubory |
|---|---|
| Přijetí `Authorization: JWT/Bearer` | `src/collections/auth/strategies/payload-token-jwt.ts` |
| Vydání tokenu bez cookie | `src/lib/auth/session-cookie.ts` (`buildPayloadToken`) |
| Kolekce passkeys | `src/collections/WebAuthnCredentials.ts` |
| Challenge store (Redis, jednorázový) | `src/lib/auth/webauthn-challenge.ts` |
| RP ID, originy, base64url, user handle | `src/lib/auth/webauthn-server.ts` |
| Registrace passkey | `src/app/api/auth/passkey/register/{options,verify}/route.ts` |
| Přihlášení passkey | `src/app/api/auth/passkey/login/{options,verify}/route.ts` |
| Správa vlastních passkeys | `src/app/api/auth/passkey/route.ts` |
| Rate limity passkey | `src/lib/security/rate-limit.ts` |
| Push tokeny | `src/collections/DeviceTokens.ts`, `src/app/api/notifications/device-tokens/route.ts` |
| Odesílání push | `src/lib/notifications/push.ts`, hook v `src/collections/Notifications.ts` |
| Asociační soubory | `src/app/.well-known/apple-app-site-association/route.ts`, `assetlinks.json/route.ts` |
| Turnstile pro nativní klienta | `src/app/(frontend)/nativni-overeni/`, `/api/auth/mode` |
| Migrace | `20261203_120000_webauthn_credentials`, `20261203_130000_device_tokens` |
| Úklid při anonymizaci účtu | `src/collections/Users.ts` |

### Co je hotové v aplikaci

- přihlášení heslem, registrace s Turnstile přes systémový prohlížeč, ověření e-mailu kódem,
- passkeys: přihlášení obličejem/otiskem, přidání a odebrání zařízení,
- Domů: nadcházející akce, filtr „Moje obec“, filtry data a kategorií, doporučení podle zájmů,
  řazení podle vzdálenosti (expo-location),
- detail akce, přihlášení/odhlášení, stav žádosti, sdílení, otevření v Mapy.cz, kontakt na pořadatele,
  nabídka pomoci a odpověď na pozvánku pro dobrovolníky,
- Moje akce: nadcházející/proběhlé, stav přihlášky, záložka „Pořádám“, hodnocení akce po účasti,
- organizátor: vytvoření a úprava akce (fotka, hledání místa, kategorie, kapacita, schvalování,
  spolupořadatelé, koncept), správa přihlášek, docházka, nabídky dobrovolníků a jejich
  hodnocení, zpráva přihlášeným a zrušení akce,
  vše s nativními datumovými a časovými pickery (`@react-native-community/datetimepicker`),
- správa obce: přepínač více obcí, dashboard s obdobími a komunitní zprávou, seznam akcí obce
  (úprava a zrušení), žádosti (role organizátorů, spolupořádání, odchod z akce, stížnosti na
  recenze), organizátoři obce s přístupem k dobrovolníkům a odebráním role, dobrovolníci obce
  (hledání v poolu, odebírání, pozvánky do poolu i na akci), nastavení obce
  (pravidla zakládání akcí, balíčky licence, SMS a importu jen pro čtení), import akcí
  (zdroje, ruční text i PDF/fotka, převzetí a změny z webu) a export všech dat obce do ZIP,
  včetně upozornění na mikroregion a stav licence,
- superadmin: seznam obcí (vytvoření, úprava, smazání, hledání místa) a všech účtů
  (profil, zájmy, role v obcích, přístup k dobrovolníkům, anonymizace),
  organizace, mikroregiony, žádosti napříč obcemi, import (přehled zdrojů, AI vypínač),
  fakturace (přehled, detail licence, snímek uživatelů, smazání), compliance
  (kontrola předpisů), auditní log (filtry, CSV), test provozních alertů,
- Oznámení: seznam, označení přečteného, „označit vše“, deep link z push,
- Profil: avatar z kamery/galerie, passkeys, push oprávnění, odkazy na dokumenty,
  **smazání účtu** (App Store 5.1.1(v)),
- obnovování session, české chybové stavy, offline hlášky.

## 3. Účty a přístupy — krok za krokem

Pořadí je zvolené tak, aby se dalo co nejdřív testovat na Androidu a iOS řešit paralelně.

### 3.0 Doména a server (předpoklad)

- [ ] Produkční doména `app.lonvita.cz` s platným HTTPS certifikátem.
- [ ] `NEXT_PUBLIC_APP_URL=https://app.lonvita.cz`.
- [ ] Server umí přijímat požadavky z aplikace (žádný CORS problém — nativní klient CORS neřeší).
- [ ] Nasadit migrace: `pnpm migrate`.
- [ ] Ověřit `https://app.lonvita.cz/api/events/upcoming`.

### 3.1 Expo a EAS (1 hodina)

- [ ] Účet na [expo.dev](https://expo.dev) (zdarma).
- [ ] `npm i -g eas-cli && eas login`.
- [ ] V `mobile/`: `eas init` — zapíše `extra.eas.projectId` do `app.json`.
- [ ] Zapsat project ID také do `EXPO_PUBLIC_EAS_PROJECT_ID` pro push (nebo spoléhat na
      `Constants.expoConfig.extra.eas.projectId`).
- [ ] `eas build:configure` (už je připravený `eas.json`).
- [ ] Free plán EAS stačí na první buildy; pro tým a časté buildy zvážit Production plán.

### 3.2 Apple Developer (1–3 dny, 99 USD/rok)

- [ ] Apple ID s dvoufázovým ověřením.
- [ ] **Apple Developer Program**:
  - fyzická osoba: rychlé schválení,
  - organizace: D-U-N-S number, delší ověření (pro obec/spolek doporučuji organizaci).
- [ ] V Apple Developer → Certificates, Identifiers & Profiles:
  - [ ] App ID `cz.lonvita.app` s capability **Associated Domains**,
  - [ ] APNs Auth Key (.p8) pro push.
- [ ] App Store Connect → My Apps → nová aplikace:
  - [ ] platforma iOS, bundle ID `cz.lonvita.app`, SKU `lonvita-ios`,
  - [ ] primární jazyk čeština,
  - [ ] privacy policy URL a support URL.
- [ ] V EAS: `eas credentials` → iOS → distribuce a push.
- [ ] Zaplatit a ověřit, že účet není „pending“ — jinak TestFlight nefunguje.

### 3.3 Google Play (1–7 dní, 25 USD jednorázově)

- [ ] Google Play Console účet, ověření identity.
- [ ] Play App Signing: nechat zapnout (Google spravuje produkční klíč).
- [ ] Vytvořit aplikaci:
  - [ ] název Lonvita, výchozí jazyk čeština, aplikace zdarma,
  - [ ] package `cz.lonvita.app`.
- [ ] Uložit **upload key** a **App signing key** SHA-256 otisky.
- [ ] Nahrát AAB do **Internal testing** nebo **Closed testing**.
- [ ] Nové osobní účty: Google aktuálně vyžaduje uzavřené testování s minimálně 12 testery po
      14 dní před zpřístupněním produkce. Ověřte aktuální pravidla ve vašem účtu; organizační
      účty mívají výjimku.
- [ ] Vyplnit Data safety, obsahové hodnocení, cílovou skupinu, privacy policy.

### 3.4 Firebase / FCM (30 minut, zdarma)

- [ ] [Firebase Console](https://console.firebase.google.com) → nový projekt `lonvita`.
- [ ] Přidat Android aplikaci s package `cz.lonvita.app`.
- [ ] Stáhnout `google-services.json` do `mobile/` (klientská konfigurace, není tajná).
- [ ] Project settings → Service accounts → **Generate new private key**.
- [ ] V EAS: `eas credentials` → Android → Push Notifications → **FCM V1** → nahrát service
      account JSON. Tento soubor je tajný a necommituje se.
- [ ] iOS: APNs klíč z Apple Developer nahrát v EAS credentials (FCM pro iOS není potřeba).

### 3.5 Passkeys a deep linky (30 minut + propagace DNS/CDN)

Na serveru:

```env
WEBAUTHN_RP_ID=app.lonvita.cz
WEBAUTHN_ALLOWED_ORIGINS=https://app.lonvita.cz
APPLE_TEAM_ID=XXXXXXXXXX
IOS_BUNDLE_ID=cz.lonvita.app
ANDROID_PACKAGE_NAME=cz.lonvita.app
ANDROID_SHA256_CERT_FINGERPRINTS=AA:BB:...,CC:DD:...
```

- [ ] `WEBAUTHN_RP_ID` je **registrovatelná doména**, ne subdoména s cestou. `app.lonvita.cz` je
      v pořádku, `www.app.lonvita.cz` by nebylo.
- [ ] Android při prvním pokusu pošle origin `android:apk-key-hash:<…>`; přesnou hodnotu vzít
      z chyby serveru a přidat do `WEBAUTHN_ALLOWED_ORIGINS`.
- [ ] Ověřit AASA:
      `curl -s https://app.lonvita.cz/.well-known/apple-app-site-association | jq`
- [ ] Ověřit assetlinks:
      `curl -s https://app.lonvita.cz/.well-known/assetlinks.json | jq`
- [ ] Apple CDN: `https://app-site-association.cdn-apple.com/a/v1/app.lonvita.cz`
- [ ] Google kontrola:
      `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://app.lonvita.cz&relation=delegate_permission/common.get_login_creds`
- [ ] Po změně associated domains udělat **nový build** (nejde OTA).
- [ ] Deep link test: `npx uri-scheme open "lonvita://events/12" --android`.

### 3.6 Prostředí aplikace

`mobile/.env` (pro buildy nastavit v EAS):

```env
EXPO_PUBLIC_API_URL=https://app.lonvita.cz
EXPO_PUBLIC_EAS_PROJECT_ID=<uuid z eas init>
```

Nikdy nedávejte do aplikace `PAYLOAD_SECRET`, `EXPO_ACCESS_TOKEN` ani service account klíče —
všechno v `EXPO_PUBLIC_*` je součástí balíčku.

## 4. Vydání

### 4.1 Android APK ke stažení z webu

```bash
cd mobile
eas build -p android --profile preview
```

- profil `preview` staví APK s interní distribucí,
- odkaz/QR z Expo dashboardu dejte na web (`/aplikace`),
- uživatel povolí instalaci z neznámých zdrojů; Play Protect může varovat,
- pro aktualizace musí mít stejný package a podpisový klíč.

### 4.2 Google Play

```bash
eas build -p android --profile production   # AAB
eas submit -p android --profile production
```

- Internal testing → Closed testing (12 testerů / 14 dní u nových osobních účtů) → Production.
- Povinné: privacy policy, Data safety, content rating, screenshots, feature graphic, popis.

### 4.3 iOS TestFlight

```bash
eas build -p ios --profile production
eas submit -p ios --profile production
```

- Interní testeři (do 100) bez beta review; externí testeři beta review potřebují.
- Před buildu nastavit `ITSAppUsesNonExemptEncryption=false` (přidáno v `app.json`), jinak
  Apple bude řešit export compliance.
- TestFlight build vyprší po 90 dnech; produkce jde do App Store review.

### 4.4 App Store review — na co si dát pozor

| Pravidlo | Stav |
|---|---|
| 4.2 Minimum functionality | Native passkeys, push, kamera, poloha, offline hlášky — obhajitelné. |
| 4.8 Sign in with Apple | **Není potřeba**, dokud aplikace nenabízí Google/Facebook přihlášení. Až ho přidáte, musí přijít i Apple. |
| 5.1.1(v) Smazání účtu | Hotovo v Profilu (GET/POST `/api/account/delete`). |
| 5.1.1 Privacy policy | Odkaz v Profilu + URL v App Store Connect. |
| 2.1 Demo účet pro review | Připravit testovací účet s vyplněným profilem a jednou akcí. |
| 1.2 User-generated content | Akce a oznámení vytvářejí organizátoři; zvážit nahlášení obsahu, pokud bude UGC viditelné všem. |
| 3.1.1 In-app purchase | Aplikace dnes platby neprovádí, jen zobrazuje cenu. Pokud se platby přidají, musí přes IAP. |
| 4.3 Spam / duplicate | Jedna aplikace pro jednu obec — v pořádku. |

## 5. Bezpečnost a soukromí

- **Biometrika:** žádný obličej ani otisk se neposílá. Passkey je veřejný klíč; soukromý zůstává
  v Secure Enclave / Android Keystore. Server ověřuje podpis, origin, RP ID a counter.
- **Token:** pouze v SecureStore (Keychain/Keystore), ne v AsyncStorage. 2 h platnost + session.
- **Challenge:** jednorázová, v Redis, TTL 5 minut, `GETDEL` proti replay.
- **Rate limiting:** passkey endpointy mají vlastní limity; registrace a login zdědí existující.
- **Push token:** opaque Expo token, vázaný na uživatele; při odhlášení se revokuje.
- **Poloha:** používá se jen lokálně pro seřazení akcí, neukládá se na server.
- **Fotky:** nahrávají se do existující Media kolekce, práva řeší Payload.
- **Audit:** `auth.passkey_registered`, `auth.passkey_login`, `auth.passkey_removed`.
- **GDPR:** passkeys nejsou biometrický údaj ve smyslu čl. 9 (data zůstávají v zařízení).
  Aktualizovat záznamy o činnostech a privacy policy o push token a passkey.

## 6. Známé mezery a další fáze

### Před veřejným vydáním (blokující)

1. **Ověřit Turnstile flow na fyzických zařízeních.** Nativní klient otevírá
   `https://app.lonvita.cz/nativni-overeni` v systémovém prohlížeči; stránka po vyřešení
   challenge přesměruje na `lonvita://auth/turnstile?token=…`. Ověřte registraci i přihlášení
   po třech chybných pokusech s vypnutým i zapnutým `TURNSTILE_*`.
2. **Ověření AASA/assetlinks na skutečných podpisech** — bez Apple Team ID a Android otisků
   passkeys nefungují.
3. **TestFlight/Play review** — demo účet, screenshots, privacy policy, Data safety.
4. **Push credentials** — FCM V1 service account a APNs klíč v EAS.

### Doporučené pro druhou verzi

- Google přihlášení + **Sign in with Apple** (jinak 4.8).
- App attestation (App Attest / Play Integrity) jako doplněk k Turnstile.
- Offline cache seznamu akcí a profilu (`expo-sqlite` / AsyncStorage) + offline banner.
- Push preference podle kategorií (`Profiles.emailMuted` dnes řeší jen e-mail) a tiché hodiny.
- Sentry pro React Native.
- Automatické testy (Jest + Testing Library, Maestro pro E2E).
- Export do kalendáře a seznam mých dobrovolnických pozvánek.
- Ruční ořez a pozice fotky, sdílený obrázek akce a export přihlášených.
- Nativní kalendář (`expo-calendar`) a „Přidat do kalendáře“.
- Widgety / Live Activities pro nejbližší akci.
- Lokalizace (pokud se rozšíří mimo ČR).

### Záměrně mimo první verzi

- KYC / ověření obličeje podle dokladu (právně i technicky samostatný projekt).
- Platby v aplikaci (Apple/Google by vyžadovaly IAP).
- Fakturace a správa licencí obce (zůstává na webu).
- Offline vytváření a úprava akcí.

## 7. Odhad nákladů a času

| Položka | Cena | Poznámka |
|---|---|---|
| Apple Developer Program | 99 USD / rok | povinné pro iOS |
| Google Play Console | 25 USD jednorázově | povinné pro Play |
| Expo EAS | free tier / placené plány | první buildy zdarma |
| Firebase | zdarma | FCM je zdarma |
| Doména + server | stávající | žádná nová infrastruktura |
| Vývoj první verze | hotové základy | viz tento dokument |

Časový plán uvedení:

1. **Týden 1:** účty Apple/Google/Firebase, AASA/assetlinks, první Android APK.
2. **Týden 2:** iOS build, TestFlight interní testování, opravy z reálných zařízení.
3. **Týden 3–4:** externí TestFlight, Closed testing na Play (14 dní u nových účtů).
4. **Týden 5–6:** App Store review a produkce.

## 8. Rychlý kontrolní seznam před vydáním

- [ ] `pnpm typecheck`, `pnpm lint`, `npm --prefix mobile run typecheck` bez chyb.
- [ ] Migrace nasazené (`webauthn_credentials`, `device_tokens`).
- [ ] `WEBAUTHN_RP_ID`, `APPLE_TEAM_ID`, `ANDROID_SHA256_CERT_FINGERPRINTS` v produkci.
- [ ] AASA i assetlinks vrací 200 a správný JSON.
- [ ] Passkey přihlášení funguje na fyzickém iPhonu i Androidu.
- [ ] Push dorazí na obě platformy, token se po odhlášení revokuje.
- [ ] Deep link z push otevře detail akce.
- [ ] Registrace, ověření e-mailu, přihlášení, odhlášení, smazání účtu.
- [ ] Turnstile stránka `/nativni-overeni` a návrat `lonvita://auth/turnstile` fungují na iOS i Androidu.
- [ ] Privacy policy, podmínky, Data safety, App Privacy.
- [ ] Demo účet pro review.
- [ ] Screenshots pro všechny požadované velikosti, popis, klíčová slova.

## 9. Plná parita s webem

Rozsah nativní aplikace je postupně rozšiřován na všechno, co umí web — účastník, organizátor,
správce obce i superadmin. Aktuální stav po funkcích a rozdělení do fází drží
[`docs/nativni-parita.md`](./nativni-parita.md). Tento dokument popisuje architekturu a vydání;
paritní dokument říká, co je hotové a co následuje.
