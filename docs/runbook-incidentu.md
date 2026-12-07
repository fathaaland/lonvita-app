# Runbook: incident, výpadek, obnova dat

Platí od 7. 12. 2026. Kdo drží pohotovost: provozovatel (Lonvita platform s.r.o.). Co je tu
označené **[potvrdit]**, závisí na smlouvách s obcemi (blokér 5 auditu). Po podpisu smluv to doplňte.

## 0. Cíle obnovy (RTO a RPO)

| Situace | Kolik dat smíme ztratit (RPO) | Za jak dlouho zase běžíme (RTO) | Z čeho |
|---|---|---|---|
| Chyba v datech nebo smazání (aplikace, člověk) | méně než 1 minuta | 1 hodina | Neon PITR, okno 7 dní |
| Ztráta celého projektu v Neonu | nejvýš 24 hodin | 4 hodiny | noční šifrovaný dump v R2 |
| Výpadek webu (Vercel) | nic | 15 minut | rollback nasazení |
| Výpadek workeru (Railway) | nic (úlohy čekají v Redis/outboxu) | 30 minut | restart nebo rollback služby |
| Ztráta Redis (Upstash) | rozpracované úlohy ve frontě | 30 minut | outbox a hodinová obnova připomínek si je doplní |

RTO u obnovy z dumpu zatím nikdo nezměřil. Při prvním cvičení (kapitola 6) ho změřte a tabulku opravte.

## 1. Kde co je

| Část | Kde | Hlídání |
|---|---|---|
| Web a API | Vercel, projekt `lonvita-app-9qf3` (tým `lonvita`) | `/api/health?scope=core` (uptime), `/api/health` (vše) |
| Worker | Railway, projekt `nurturing-nature`: `lonvita-app` (main, e-maily, SMS), `lonvita-worker-heavy` | heartbeat v `/api/health`, `/api/health?scope=jobs` (plánované úlohy) |
| Záloha | Railway, služba `db-backup` → R2 bucket `lonvita-backups`, gpg | Discord při selhání, heartbeat `BACKUP_HEARTBEAT_URL`, Sentry `lonvita-database-backup` |
| Databáze | Neon, projekt `young-shadow-64365883`, větev `main`, PITR 7 dní | Sentry, `/api/health` |
| Fronty, limity | Upstash Redis (Frankfurt) | `/api/health` |
| Soubory | Cloudflare R2 (média; zálohy; neměnná kopie audit logu `AUDIT_EXPORT_BUCKET`) | `scripts/check-services.mjs` |
| E-maily, SMS | Resend, BulkGate | `scripts/check-services.mjs` |
| Chyby | Sentry, org `dobrovolny` | e-mail ze Sentry |
| Rychlé alerty | Discord (`OPS_DISCORD_WEBHOOK_URL`) a e-mail (`OPS_ALERT_EMAILS`) | lib/alerts/ops |

Stav všech služeb třetích stran jen ke čtení, nic nemění:

```bash
railway run --service lonvita-app node scripts/check-services.mjs
```

## 2. První hodina u každého incidentu

1. **Zapsat čas zjištění.** Od něj běží lhůty (72 h pro ÚOOÚ, lhůty obcí).
2. **Založit záznam incidentu.** Stačí sdílený dokument: co se děje, od kdy, co jste udělali a kdy. Zapisovat průběžně.
3. **Zjistit rozsah.** `/api/health`, Sentry, logy na Vercelu a Railway, audit log (Superadmin → Audit log).
4. **Rozhodnout, jestli jde o osobní údaje.** Pokud ano, pokračovat kapitolou 3 souběžně s technickou opravou.
5. **Zastavit škody, nehledat hned viníka** (kapitola 4 nebo 5).

## 3. Únik nebo ztráta osobních údajů (GDPR čl. 33 a 34)

Porušení zabezpečení je i neoprávněný přístup, ztráta, nechtěné smazání bez zálohy nebo odeslání
údajů špatnému adresátovi (například hromadný e-mail se seznamem příjemců).

**Hodiny 0–4: zastavit**
1. Odříznout útočníka podle kapitoly 4 (relace, hesla, klíče).
2. Uložit důkazy dřív, než je přepíše retence: export audit logu (Superadmin → Audit log → CSV), logy z Vercelu a Railway, issue ze Sentry. Neměnná kopie audit logu je v `AUDIT_EXPORT_BUCKET`.
3. Zjistit, čí údaje a jaké: obce, počet lidí, kategorie údajů (kontakt, telefon, účast na akcích, hodnocení spolehlivosti dobrovolníků).

**Do 24 hodin: dát vědět obcím** [potvrdit lhůtu ve smlouvě]
- Pokud je obec správce a Lonvita zpracovatel, Lonvita jí ohlásí incident **bez zbytečného odkladu** (čl. 33 odst. 2) a obec hlásí ÚOOÚ sama.
- Obec, která spadá pod zákon o kybernetické bezpečnosti (264/2025 Sb.), musí vážný incident sama hlásit NÚKIB rychle. Proto ji informujte co nejdřív, cílem je do 24 hodin.
- Co obci napsat: co se stalo, kdy, jaké údaje a kolika jejích lidí se to týká, co jste už udělali, kontakt (`info@lonvita.cz`).

**Do 72 hodin: ohlášení ÚOOÚ**, pokud je Lonvita správce (nebo společný správce) a riziko pro lidi není nepravděpodobné.
- Formulář „Ohlášení porušení zabezpečení osobních údajů“ na webu ÚOOÚ (uoou.gov.cz).
- Co nevíte, doplníte později. Ohlášení se nemá zdržovat kvůli úplnosti.

**Lidem, kterých se to týká** (čl. 34): napsat jim, pokud jde o **vysoké riziko** (například hesla, telefonní čísla ve velkém, citlivé hodnocení). Srozumitelně, co mají udělat (změnit heslo, dát si pozor na podvodné SMS).

**Vždycky**, i když se nic nehlásí: zapsat incident do evidence porušení (čl. 33 odst. 5). Co se stalo, následky, opatření a proč se (ne)hlásilo.

## 4. Kompromitovaný účet, heslo nebo klíč

**Jeden účet** (například ukradené heslo správce obce):
1. Ukončit všechny jeho relace (v SQL editoru v Neonu):
   ```sql
   DELETE FROM users_sessions WHERE _parent_id = <id účtu>;
   ```
2. Poslat mu odkaz na obnovu hesla („Zapomněli jste heslo?“). Obnova sama ukončí i relace otevřené později.
3. Projít audit log účtu (Superadmin → Audit log, filtr „Kdo (e-mail)“): co měnil, mazal a exportoval.

**Superadmin:** má 2FA. Při podezření se přihlásit, na `/auth/dvoufazove-overeni` nastavit nový telefon (tím se ukončí ostatní relace) a změnit heslo.

**Všichni najednou** (únik `PAYLOAD_SECRET` nebo databáze):
1. Ve Vercelu i na Railway (`lonvita-app`, `lonvita-worker-heavy`) nastavit nový `PAYLOAD_SECRET` a nasadit znovu.
2. Tím přestanou platit všechna přihlášení, rozeslané odkazy pro odhlášení z e-mailů, rozpracované ověřovací kódy a **2FA superadmina** (tajný klíč je šifrovaný klíčem z `PAYLOAD_SECRET`). Superadminovi pak 2FA vynulovat a nastavit znovu:
   ```sql
   UPDATE users SET totp_enabled_at = NULL, totp_secret = NULL, totp_pending_secret = NULL,
     totp_last_step = NULL, totp_recovery_codes = NULL WHERE role = 'admin';
   ```
   Do nastavení nemá účet práva správce, takže je to bezpečné. Hned se přihlásit a nastavit.
3. Uniklá databáze: kromě kroku 1 vyměnit heslo role v Neonu (`DATABASE_URI` ve Vercelu i Railway) a jít podle kapitoly 3.

**Klíč služby třetí strany** (Resend, BulkGate, R2, Upstash, Google OAuth): vygenerovat nový v konzoli služby, starý zneplatnit, nastavit ve Vercelu i Railway, nasadit. Ověřit `check-services.mjs`.

## 5. Výpadek

**Web nejde (Vercel):**
1. `/api/health?scope=core`: když hlásí `database: false`, jde o databázi (dál níže). Když neodpovídá vůbec, jde o Vercel.
2. Po špatném nasazení: Vercel → Deployments → poslední dobré nasazení → **Instant Rollback**.
3. Výpadek Vercelu samotného: status stránka Vercelu, nic víc se dělat nedá. Obcím dát vědět, pokud trvá déle než hodinu.

**Databáze (Neon):** status stránka Neonu. Compute se nesmí uspávat (scale-to-zero je vypnutý). Při zahlcení zvednout strop CU v nastavení compute.

**Worker (Railway)** (`/api/health` → `worker: false` nebo `workerQueues` s `false`):
1. Railway → služba → Deployments. Restart, případně rollback na předchozí nasazení.
2. Nic se neztratí: úlohy čekají ve frontě, oznámení v outboxu (posílá je znovu každou minutu).
3. Úlohy, které vyčerpaly pokusy: `GET /api/superadmin/queues` ukáže počty neúspěšných úloh, `POST /api/superadmin/queues` s `{"queue": "<název>"}` je pošle znovu (jako superadmin; frontu SMS jen vědomě, zpožděná SMS o zrušení může škodit).

**Noční úloha nedoběhla** (`/api/health?scope=jobs` → `overdue`): v logu služby na Railway najít úlohu podle názvu. Opravit příčinu. Úloha poběží znovu v příštím termínu podle plánu.

**Redis (Upstash):** po obnově se fronty naplní samy. Outbox pošle nedoručená oznámení, připomínky akcí doplní hodinová úloha `restore-reminders`. Hromadné e-maily, které ve frontě byly, je potřeba zkontrolovat (`GET /api/superadmin/queues`).

## 6. Obnova databáze

### 6a. Z PITR v Neonu (chyba v datech, posledních 7 dní)

1. **Nejdřív zastavit zápisy, které škodu zvětšují** (například vadnou úlohu: zastavit službu na Railway).
2. Neon → projekt → Branches → `main` → **Restore** → zvolit čas těsně před chybou. Neon vytvoří záložní větev se stavem před obnovou, takže krok jde vrátit.
3. Nejde-li o celou databázi: místo obnovy `main` vytvořit z daného času novou větev a vybrané řádky přenést ručně (SQL).
4. Po obnově: `/api/health`, přihlášení, otevřít pár akcí.
5. **Znovu smazat účty smazané po zvoleném čase** (GDPR čl. 17), viz 6c.

### 6b. Z nočního dumpu (Neon projekt ztracený nebo PITR nestačí)

1. Najít poslední dump: bucket `lonvita-backups`, cesta `postgres/<rok>/<měsíc>/lonvita-<čas>.dump.gpg`.
2. Stáhnout a dešifrovat (heslo `BACKUP_PASSPHRASE` ze správce hesel):
   ```bash
   aws s3 cp s3://lonvita-backups/<klíč> - --endpoint-url <R2 endpoint> | gpg --decrypt > restore.dump
   ```
3. Založit novou databázi v Neonu (stejný region `aws-eu-central-1`) a obnovit:
   ```bash
   pg_restore --no-owner --no-acl -d "<nová DATABASE_URI, přímý host bez -pooler>" restore.dump
   ```
4. Spustit role a limity: `scripts/neon-roles.sql`, `scripts/neon-timeouts.sql`.
5. Nové `DATABASE_URI` (pooler) a `DATABASE_URI_READ` nastavit ve Vercelu i Railway, nasadit. Migrace doběhnou samy.
6. Změřit, jak dlouho obnova trvala, a opravit RTO v tabulce nahoře.
7. Znovu smazat účty smazané po dumpu, viz 6c.

### 6c. Po každé obnově: smazané účty znovu smazat

```bash
DATABASE_URI=<obnovená databáze> pnpm tsx scripts/replay-anonymizations.ts --since <UTC den zálohy nebo času obnovy>
```

Nejdřív nanečisto. Výpis zkontrolovat, pak spustit znovu s `--apply`. Potřebuje `AUDIT_EXPORT_BUCKET` a `S3_*` proměnné audit bucketu. Smazání novější než poslední noční kopie audit logu přidat přes `--ids` (najdete je ve starém audit logu, `action = 'users.anonymize'`).

## 7. Po incidentu

- Do 5 pracovních dnů krátké vyhodnocení: příčina, co pomohlo, co chybělo, úkoly (s termínem a jménem).
- Obcím, kterých se incident týkal, poslat závěrečnou zprávu. [potvrdit ve smlouvě]
- Upravit tento runbook, pokud v něm něco chybělo nebo neplatilo.

## 8. Cvičení

- **Čtvrtletně:** obnova posledního dumpu do nové větve Neonu, spustit aplikaci proti ní, `replay-anonymizations` nanečisto, změřit RTO. Noční služba `db-backup` testuje obnovu každou neděli, ale kontroluje jen počty řádků. Cvičení ověří, že aplikace nad obnovenými daty opravdu běží.
- **Jednou ročně:** projít kapitoly 3 a 4 na papíře s modelovým únikem. Zkontrolovat kontakty a lhůty ze smluv s obcemi.
