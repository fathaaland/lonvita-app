# Nativní parita s webem

Cíl: nativní aplikace v `mobile/` má umět **všechno, co web** — pro účastníka, organizátora,
správce obce i superadmina. Backend zůstává stejný (Next.js + Payload); mobil je další klient
stejného REST API.

Tento dokument je zdroj pravdy o tom, co je hotové a co chybí. Stav se mění vždy s commitem.

Legenda: ✅ hotovo · 🟡 částečně · ⬜ chybí · 🔒 vyžaduje účet/klíč nebo fyzické zařízení

## Fáze

| Fáze | Rozsah | Stav |
|---|---|---|
| 0 | Účet, přihlášení, push, passkeys, Turnstile, deep linky | ✅ (čeká na device test) |
| 1 | Plná parita účastníka | 🟡 |
| 2 | Organizátor | 🟡 |
| 3 | Správce obce | ✅ (čeká na device test) |
| 4 | Superadmin, billing, audit, compliance, import | 🟡 (obce, uživatelé, role, žádosti, organizace, mikroregiony, import, fakturace, compliance, audit, ops alert) |

---

## 1. Účet a přihlášení

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Registrace e-mailem | ✅ | ✅ | ✅ |
| Ověření e-mailu kódem | ✅ | ✅ | ✅ |
| Přihlášení heslem | ✅ | ✅ | ✅ |
| Passkey / biometrika | ✅ | ✅ | ✅ |
| Turnstile při registraci a přihlášení | ✅ | ✅ přes systémový prohlížeč | ✅ |
| Obnova session | cookie | `refresh-token` | ✅ |
| Odhlášení | ✅ | ✅ | ✅ |
| Smazání účtu v aplikaci | ✅ | ✅ | ✅ |
| Zapomenuté heslo | ✅ e-mail s odkazem | ✅ žádost v aplikaci, odkaz vede na web | ✅ |
| Onboarding (obec, věk, podmínky) | ✅ | 🟡 registrace řeší většinu | 🟡 |
| Google přihlášení | ✅ | ⬜ (vyžaduje i Sign in with Apple) | ⬜ |
| Přístupnost (velikost písma, kontrast) | ✅ | ⬜ | ⬜ |
| Právní dokumenty | ✅ | 🟡 odkaz do prohlížeče | 🟡 |

## 2. Domů a procházení akcí

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Procházení bez přihlášení | ✅ | ✅ | ✅ |
| Přepínač obce | ✅ mapa | ✅ vyhledávací seznam | ✅ |
| „Všechny obce“ | ✅ | ✅ | ✅ |
| Doporučené akce podle zájmů | ✅ | ✅ | ✅ |
| Filtr Dnes / Tento týden / Vše | ✅ | ✅ | ✅ |
| Filtr kategorií | ✅ | ✅ | ✅ |
| Hledání v názvu a místě | ✅ | ✅ | ✅ |
| Řazení podle vzdálenosti | ✅ | ✅ | ✅ |
| Mapa obcí s body | ✅ | ⬜ | ⬜ |
| Počet přihlášených / volná kapacita | ✅ | ⬜ | ⬜ |
| Stránkování / nekonečný seznam | ✅ | 🟡 limit 200 | 🟡 |

## 3. Detail akce

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Základní informace, foto, kategorie | ✅ | ✅ | ✅ |
| Odkaz do mapy | ✅ | ✅ | ✅ |
| Sdílení | ✅ | ✅ | ✅ |
| Přihlášení / žádost / odhlášení | ✅ | ✅ | ✅ |
| Potvrzení a stav přihlášky | ✅ | ✅ | ✅ |
| Kontakt na organizátora | ✅ | ✅ | ✅ |
| Spolupořadatelé | ✅ | ✅ zobrazení | ✅ |
| Dobrovolnická nabídka | ✅ | ✅ nabídka, pozvánka i hodnocení | ✅ |
| Zpětná vazba po akci | ✅ | ✅ hodnocení po potvrzené účasti | ✅ |
| Přidání do kalendáře | ✅ | ⬜ | ⬜ |
| Přihlášení na konkrétní směnu | ✅ | ⬜ | ⬜ |

## 4. Moje akce

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Nadcházející / proběhlé přihlášky | ✅ | ✅ | ✅ |
| Stav přihlášky a role | ✅ | ✅ | ✅ |
| Záložka „Pořádám“ | ✅ | ✅ | ✅ |
| Spolupořádané akce | ✅ | ✅ | ✅ |
| Docházka (účast, omluva) | ✅ | ✅ u správy akce | ✅ |
| Hodnocení akce | ✅ | 🟡 z „Moje akce“ po potvrzené účasti | 🟡 |
| Hodnocení dobrovolníka | ✅ | ✅ u správy akce | ✅ |
| Export do kalendáře | ✅ | 🟡 soubor .ics ke sdílení do kalendářové aplikace | 🟡 |

## 5. Profil

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Jméno, e-mail, role | ✅ | ✅ | ✅ |
| Profilová fotografie | ✅ | ✅ | ✅ |
| Osobní údaje (telefon, narození, pohlaví, zájmy, obec) | ✅ | ✅ | ✅ |
| Statistika (nadcházející, navštíveno, dobrovolnické hodiny) | ✅ | ✅ | ✅ |
| Notifikace e-mailem / kategorie / SMS | ✅ | ✅ | ✅ |
| Marketingový souhlas | ✅ | ✅ | ✅ |
| Passkeys | ✅ | ✅ | ✅ |
| Push notifikace | ✅ | ✅ | ✅ |
| Dobrovolník (pool, kontakty, obec) | ✅ | ⬜ | ⬜ |
| Žádost o roli organizátora | ✅ | ⬜ | ⬜ |
| Žádost o přístup k dobrovolníkům | ✅ | ⬜ | ⬜ |
| Export osobních dat | ✅ | ⬜ | ⬜ |
| Smazání účtu | ✅ | ✅ | ✅ |
| Odhlášení | ✅ | ✅ | ✅ |

## 6. Oznámení

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Seznam, nepřečtené, označit vše | ✅ | ✅ | ✅ |
| Proklik z oznámení | ✅ | ✅ | ✅ |
| Push doručení | – | ✅ | ✅ |
| Push podle kategorií | – | ⬜ server posílá vše | ⬜ |

## 7. Dobrovolníci

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Nabídka pomoci u akce | ✅ | ✅ z detailu akce | ✅ |
| Moje pozvánky a žádosti | ✅ | 🟡 u detailu akce | 🟡 |
| Přijetí / odmítnutí pozvánky | ✅ | ✅ u detailu akce | ✅ |
| Mapa dobrovolníků | ✅ | ⬜ | ⬜ |
| Hodnocení dobrovolníka | ✅ | 🟡 jen pořadatel u správy akce | 🟡 |
| Pool dobrovolníků, pozvánky obce | ✅ | ⬜ | ⬜ |

## 8. Organizace

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Adresář organizací | ✅ | ⬜ | ⬜ |
| Profil organizace, foto, popis | ✅ | ⬜ | ⬜ |
| Recenze a hodnocení | ✅ | ⬜ | ⬜ |
| Nahlášení recenze | ✅ | ⬜ | ⬜ |
| Spolupořádání a pozvánky | ✅ | ⬜ | ⬜ |
| Správa vlastních organizací | ✅ | ⬜ | ⬜ |

## 9. Vytváření a správa akcí (organizátor)

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Vytvoření akce | ✅ | ✅ | ✅ |
| Úprava akce | ✅ | ✅ | ✅ |
| Fotka + ořez/pozice | ✅ | 🟡 nahrání fotky, bez ručního ořezu | 🟡 |
| Mapa a výběr místa | ✅ | 🟡 hledání adresy přes /api/geocode, bez mapy | 🟡 |
| Kategorie, kapacita, schvalování | ✅ | ✅ | ✅ |
| Spolupořadatelé | ✅ | ✅ pozvání a seznam | ✅ |
| Uložení konceptu | ✅ | ✅ | ✅ |
| Správa přihlášek (schválit/zamítnout) | ✅ | ✅ | ✅ |
| Docházka | ✅ | ✅ | ✅ |
| Zpráva účastníkům | ✅ | ✅ | ✅ |
| Dobrovolníci u akce | ✅ | ✅ nabídky pomoci, pozvánky a hodnocení | ✅ |
| Zrušení akce a žádost o smazání | ✅ | 🟡 přímé zrušení; souhlas spolupořadatelů zůstává na webu | 🟡 |
| Follow-up žádosti | ✅ | ✅ pozvánky spolupořadatelům | ✅ |
| Sdílený obrázek akce | ✅ | ⬜ | ⬜ |
| SMS preview | ✅ | ✅ před potvrzeným zrušení akce | ✅ |
| Export přihlášených | ✅ | ✅ CSV ke sdílení ze správy akce | ✅ |

## 10. Správa obce

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Dashboard obce | ✅ | ✅ přehled, období, komunitní zpráva | ✅ |
| Žádosti o role a stížnosti | ✅ | ✅ role, spolupořádání, odchod, recenze | ✅ |
| Akce obce, schvalování | ✅ | ✅ seznam, úprava, zrušení a správa v detailu | ✅ |
| Organizátoři obce | ✅ | ✅ dobrovolníci i odebrání role | ✅ |
| Dobrovolníci obce | ✅ | ✅ pool, hledání, odebírání, pozvánky i pozvání na akci | ✅ |
| Nastavení obce a služeb | ✅ | ✅ pravidla zakládání, balíčky jen pro čtení | ✅ |
| Balíčky, SMS, import AI | ✅ | 🟡 přehled čerpání; objednávky dělá provozovatel | 🟡 |
| Import akcí | ✅ | 🟡 zdroje, ruční text i soubor, převzetí, hromadné převzetí, editace před převzetím a změny z webu | 🟡 |
| Export dat obce | ✅ | ✅ ZIP ke stažení a sdílení | ✅ |
| Mikroregiony | ✅ | ✅ upozornění na sdílení a přehled obcí | ✅ |
| Fakturace / licence | ✅ | ✅ stav licence, balíčky a čerpání jen pro čtení | ✅ |
| Review complaints | ✅ | ✅ | ✅ |

## 11. Superadmin

| Funkce | Web | Mobil | Stav |
|---|---|---|---|
| Přehled obcí | ✅ | ✅ seznam, vytvoření, úprava i smazání | ✅ |
| Detail obce, uživatelé, role | ✅ | ✅ obec i profily a role v obcích | ✅ |
| Vytvoření uživatele | ✅ | ✅ | ✅ |
| Anonymizace účtu | ✅ | ✅ | ✅ |
| Žádosti napříč obcemi | ✅ | ✅ role, spolupořádání, stížnosti i obce bez správce | ✅ |
| Organizace | ✅ | ✅ seznam, filtr, vytvoření, úprava i smazání | ✅ |
| Compliance | ✅ | ✅ jednorázová kontrola předpisů | ✅ |
| Fakturace | ✅ | ✅ přehled obcí, detail licence, snímek uživatelů, smazání | ✅ |
| Auditní log | ✅ | ✅ filtry, stránkování, export do CSV | ✅ |
| Ops alert test | ✅ | ✅ testovací alert na Discorde/e-mailu | ✅ |
| Import runs | ✅ | 🟡 přehled zdrojů, nákladů AI a vypínače; log běhů chybí | 🟡 |
| Mikroregiony, dopad | ✅ | 🟡 seznam, vytváření a úprava s upozorněním na společné akce; mapa akcí chybí | 🟡 |
| Usage dashboard | ✅ | ⬜ | ⬜ |
| Pool pozvánek | ✅ | ⬜ | ⬜ |
| Ops alert test | ✅ | ⬜ | ⬜ |

---

## Co je potřeba doplnit na backendu

Většina API už existuje. Mobil občas potřebuje jiný tvar než webové server actions:

- stránkování a filtry pro velké seznamy (admin, audit),
- souhrnné endpointy pro dashboardy (některé už jsou: `/api/municipalities/:id/dashboard`),
- nahrávání souborů a CSV už jde přes Payload REST,
- mapové podklady: mobil může použít `react-native-maps` nebo externí mapu.

## Doporučené pořadí

1. Dokončit zbytek fáze 1 a 2: export do kalendáře, ruční ořez fotky, sdílený obrázek a export
   přihlášených.
2. Fáze 3 — obec: hotový dashboard, žádosti, organizátoři, dobrovolníci, nastavení s balíčky,
   import, export, mikroregion i stav licence.
3. Fáze 4 — superadmin: hotové obce, uživatelé, role, organizace, mikroregiony, import a žádosti;
   zbývá fakturace, audit, compliance a usage.
4. Před vydáním doplnit fyzické testy na iPhonu a Androidu a projít review.

Každou fázi je potřeba otestovat na fyzickém iPhonu a Androidu a projít App Store/Play review.
