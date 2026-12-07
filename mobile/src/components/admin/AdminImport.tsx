import { Ionicons } from '@expo/vector-icons'
import * as DocumentPicker from 'expo-document-picker'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'

import { Button } from '@/components/Button'
import { Chip } from '@/components/Chip'
import {
  IMPORT_LIMITS,
  IMPORT_WARNINGS,
  SYNC_FIELD_LABELS,
  SYNC_NOTICES,
  addImportSource,
  approveImportCandidate,
  approveImportCandidates,
  decideImportSync,
  deleteImportSource,
  importFromFile,
  importFromText,
  importSourceActivity,
  isReadyToApprove,
  loadImportRunByJob,
  loadImportSources,
  loadImportSyncNotices,
  loadLatestSourceRun,
  loadMunicipalityDetail,
  loadPendingImportCandidates,
  loadRunningManualImports,
  rejectImportCandidate,
  runImportSource,
  setImportSourceEnabled,
  setImportSourceIgnoreRobots,
  type ImportCandidateRow,
  type ImportRunRow,
  type ImportSourceRow,
  type ImportSyncRow,
} from '@/lib/admin'
import { formatDate, formatTime } from '@/lib/format'
import { loadCategories } from '@/lib/reference'
import { colors, fontSize, radius, spacing } from '@/theme'

/** While anything is being read, the panel looks again this often. */
const POLL_EVERY_MS = 5_000
/** After the admin asks for a read the panel keeps looking at least this long — until the worker
 * has picked it up. */
const POLL_GRACE_MS = 20_000

const ROBOTS_ALLOW_LINES = 'User-agent: LonvitaBot\nAllow: /'

const FORMAT_LABELS: Record<string, string> = {
  ical: 'kalendář iCal',
  jsonld: 'strukturovaná data',
  html: 'webová stránka',
  feed: 'RSS',
  pdf: 'PDF',
  image: 'obrázek',
}

const newCountLabel = (n: number) =>
  n === 1 ? '1 nová akce' : n >= 2 && n <= 4 ? `${n} nové akce` : `${n} nových akcí`

const whenLabel = (iso: string, timeKnown = true) =>
  timeKnown ? `${formatDate(iso)} ${formatTime(iso)}` : formatDate(iso)

const hostOf = (url: string) => {
  try {
    const withoutProtocol = url.replace(/^https?:\/\//i, '')
    return (withoutProtocol.split('/')[0] ?? withoutProtocol).replace(/^www\./, '')
  } catch {
    return url
  }
}

const detailText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

const errorText = (error: unknown, fallback: string) => {
  const status = (error as { status?: number }).status
  return status != null && status < 500 && error instanceof Error ? error.message : fallback
}

const robotsRequestText = (url: string) => `Dobrý den,

prosíme o úpravu souboru robots.txt na webu ${hostOf(url)}. Akce z kalendáře na webu přebíráme do aplikace Lonvita (https://lonvita.cz), kde je obyvatelé najdou a mohou se na ně přihlásit. Soubor robots.txt teď pouští jen vyhledávače, takže stránku s akcemi číst nemůžeme.

Stačí do robots.txt přidat tyto dva řádky:

${ROBOTS_ALLOW_LINES}

Lonvita stránku s akcemi kontroluje jednou denně a představuje se jako LonvitaBot.

Děkujeme.`

/** A pasted programme or a file sent off for reading — watched until its run is over. */
type ManualJob = { key: string; jobId: string | null; label: string; since: number }

type Notice = { text: string; tone: 'success' | 'danger' } | null

/** Import akcí (docs/import-akci-z-webu.md) of an obec, in its dashboard: the web pages and
 * calendars its events are read from each night, the events found — none of which reaches Lonvita
 * until its owner takes it over — and the taken-over ones whose source changed in a way the import
 * left to the owner. Pasted text or a file can be imported too, when the obec has the AI import. */
export function AdminImport({
  municipalityId,
  onPendingCountChange,
}: {
  municipalityId: string
  onPendingCountChange?: (count: number) => void
}) {
  const router = useRouter()

  const [sources, setSources] = useState<ImportSourceRow[]>([])
  const [candidates, setCandidates] = useState<ImportCandidateRow[]>([])
  const [syncRows, setSyncRows] = useState<ImportSyncRow[]>([])
  const [categoryNames, setCategoryNames] = useState<Record<string, string>>({})
  const [importAi, setImportAi] = useState(false)
  const [loading, setLoading] = useState(true)
  const [url, setUrl] = useState('')
  const [consent, setConsent] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<'source' | 'text' | 'file' | 'bulk' | null>(null)
  const [manualJobs, setManualJobs] = useState<ManualJob[]>([])
  const [runningManual, setRunningManual] = useState<ImportRunRow[]>([])
  const [notice, setNotice] = useState<Notice>(null)
  const pollUntil = useRef(0)
  /** What each source was up to at the last look — a read that just ended is announced. */
  const lastActivity = useRef(new Map<string, 'running' | 'queued' | null>())

  const load = useCallback(async () => {
    const [loadedSources, loadedCandidates, loadedSyncRows, loadedRunning] = await Promise.all([
      loadImportSources(municipalityId),
      loadPendingImportCandidates(municipalityId),
      loadImportSyncNotices(municipalityId),
      loadRunningManualImports(municipalityId).catch(() => []),
    ])

    for (const source of loadedSources) {
      const activity = importSourceActivity(source)
      const before = lastActivity.current.get(source.id)
      if (before && !activity) {
        void loadLatestSourceRun(source.id)
          .then((run) => {
            if (!run || run.status === 'running' || run.status === 'skipped') return
            if (run.status === 'failed') {
              setNotice({
                text: `${source.label}: ${run.error ?? 'Zdroj se nepodařilo načíst.'}`,
                tone: 'danger',
              })
            } else if (run.status === 'unchanged') {
              setNotice({ text: `${source.label}: od minula beze změny.`, tone: 'success' })
            } else {
              setNotice({
                text: `${source.label}: na stránce ${run.found ?? 0} akcí, k převzetí ${newCountLabel(
                  run.created ?? 0,
                )}.`,
                tone: 'success',
              })
            }
          })
          .catch(() => {})
      }
      lastActivity.current.set(source.id, activity)
    }

    setSources(loadedSources)
    setCandidates(loadedCandidates)
    setSyncRows(loadedSyncRows)
    setRunningManual(loadedRunning)
    onPendingCountChange?.(loadedCandidates.length + loadedSyncRows.length)
    setLoading(false)
  }, [municipalityId, onPendingCountChange])

  useEffect(() => {
    let active = true
    setLoading(true)
    setNotice(null)
    lastActivity.current = new Map()
    void load().catch((cause) => {
      if (!active) return
      setLoading(false)
      setNotice({
        text: detailText(cause, 'Import se nepodařilo načíst.'),
        tone: 'danger',
      })
    })
    void loadMunicipalityDetail(municipalityId)
      .then((detail) => active && setImportAi(detail.import_ai_enabled))
      .catch(() => active && setImportAi(false))
    void loadCategories()
      .then((categories) => {
        if (!active) return
        setCategoryNames(
          Object.fromEntries(categories.map((category) => [category.id, category.name])),
        )
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [municipalityId, load])

  /** The manual imports whose run is over — announced and let go. */
  const checkManualJobs = useCallback(async () => {
    if (manualJobs.length === 0) return
    const stale = Date.now() - IMPORT_LIMITS.runStaleMinutes * 60_000
    const done: string[] = []
    await Promise.all(
      manualJobs.map(async (job) => {
        const run = job.jobId ? await loadImportRunByJob(job.jobId).catch(() => null) : null
        if (run && run.status !== 'running') {
          if (run.status === 'failed') {
            setNotice({
              text: `${job.label}: ${run.error ?? 'Import se nepodařil.'}`,
              tone: 'danger',
            })
          } else if ((run.created ?? 0) > 0) {
            setNotice({
              text: `${job.label}: k převzetí ${newCountLabel(run.created as number)}.`,
              tone: 'success',
            })
          } else {
            setNotice({ text: `${job.label}: žádné nové akce.`, tone: 'success' })
          }
          done.push(job.key)
        } else if (job.since < stale) {
          done.push(job.key)
        }
      }),
    )
    if (done.length > 0) {
      setManualJobs((jobs) => jobs.filter((job) => !done.includes(job.key)))
    }
  }, [manualJobs])

  const active =
    sources.some((source) => importSourceActivity(source)) ||
    manualJobs.length > 0 ||
    runningManual.length > 0

  useEffect(() => {
    const timer = setInterval(() => {
      if (!active && Date.now() >= pollUntil.current) return
      void load().catch(() => {})
      void checkManualJobs()
    }, POLL_EVERY_MS)
    return () => clearInterval(timer)
  }, [active, load, checkManualJobs])

  const startPolling = useCallback(() => {
    pollUntil.current = Date.now() + POLL_GRACE_MS
    void load().catch(() => {})
  }, [load])

  const watchManual = (jobId: string | null, label: string) => {
    setManualJobs((jobs) => [
      ...jobs,
      { key: `${Date.now()}-${Math.random()}`, jobId, label, since: Date.now() },
    ])
    startPolling()
  }

  const addSource = async () => {
    if (!url.trim() || !consent) return
    setBusy('source')
    setNotice(null)
    try {
      await addImportSource(municipalityId, url.trim())
      setUrl('')
      setConsent(false)
      setNotice({ text: 'Zdroj přidán — průběh vidíte u něj.', tone: 'success' })
      startPolling()
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Zdroj se nepodařilo přidat.'), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  const submitText = async () => {
    setBusy('text')
    setNotice(null)
    try {
      const jobId = await importFromText(municipalityId, text)
      setText('')
      watchManual(jobId, 'Vložený text')
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Text se nepodařilo odeslat.'), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  const submitFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
        copyToCacheDirectory: true,
        multiple: false,
      })
      if (result.canceled) return
      const asset = result.assets[0]
      if (!asset) return
      if (asset.size && asset.size > IMPORT_LIMITS.fileMaxBytes) {
        Alert.alert(
          'Soubor je moc velký',
          'Nahrát jde PDF nebo fotku do 4 MB. Zmenšete ji prosím a zkuste to znovu.',
        )
        return
      }
      setBusy('file')
      setNotice(null)
      const jobId = await importFromFile(municipalityId, {
        uri: asset.uri,
        name: asset.name,
        type: asset.mimeType ?? 'application/octet-stream',
      })
      watchManual(jobId, `Soubor „${asset.name}“`)
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Soubor se nepodařilo nahrát.'), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  const ready = candidates.filter((candidate) => isReadyToApprove(candidate.warnings))

  const approveReady = async () => {
    setBusy('bulk')
    setNotice(null)
    try {
      const results = await approveImportCandidates(ready.slice(0, 50).map((candidate) => candidate.id))
      const done = results.filter((row) => row.eventId).length
      const failed = results.filter((row) => row.error)
      if (done > 0) {
        setNotice({ text: `Převzato akcí: ${done}.`, tone: 'success' })
      }
      if (failed.length > 0) {
        setNotice({
          text: `${failed.length} akcí převzít nešlo: ${failed[0]?.error ?? 'neznámá chyba'}`,
          tone: 'danger',
        })
      }
      await load()
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Akce se nepodařilo převzít.'), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.purple} />
        <Text style={styles.muted}>Načítám import…</Text>
      </View>
    )
  }

  const sourceHint = importAi
    ? municipalityId
      ? 'Vložte odkaz na stránku, kde obec (nebo kulturní dům, spolek…) zveřejňuje program akcí — třeba „Kalendář akcí“ na webu obce nebo veřejný Google Kalendář.'
      : ''
    : 'Vložte odkaz na kalendář, kde obec (nebo kulturní dům, spolek…) zveřejňuje program akcí — veřejný Google Kalendář, kalendář iCal, nebo stránku webu, která akce nabízí v kalendářovém formátu.'

  return (
    <View style={styles.wrap}>
      {notice ? (
        <View style={[styles.notice, notice.tone === 'danger' && styles.noticeDanger]}>
          <Ionicons
            name={notice.tone === 'danger' ? 'alert-circle-outline' : 'checkmark-circle-outline'}
            size={16}
            color={notice.tone === 'danger' ? colors.danger : colors.success}
          />
          <Text
            style={[styles.noticeText, notice.tone === 'danger' && styles.noticeTextDanger]}
          >
            {notice.text}
          </Text>
        </View>
      ) : null}

      <SectionCard
        icon="globe-outline"
        title="Zdroje akcí"
        description={`${sourceHint} Lonvita ji každou noc zkontroluje, jednou týdně projde celou a nové akce vám nabídne k převzetí. Akce, které už jste převzali, upraví podle webu, pokud jste je v Lonvitě neměnili. Facebook projít nejde.`}
      >
        <View style={styles.urlRow}>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="https://www.obec.cz/kalendar-akci"
            placeholderTextColor={colors.inkFaint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="Adresa stránky s akcemi"
            style={styles.urlInput}
          />
          <Button
            label="Přidat"
            size="sm"
            loading={busy === 'source'}
            disabled={!url.trim() || !consent}
            onPress={() => void addSource()}
          />
        </View>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consent }}
          onPress={() => setConsent((value) => !value)}
          style={styles.checkRow}
        >
          <Ionicons
            name={consent ? 'checkbox' : 'square-outline'}
            size={20}
            color={consent ? colors.purple : colors.inkFaint}
          />
          <Text style={styles.checkText}>
            Web provozujeme my, nebo nám jeho provozovatel převzetí akcí dovolil.
          </Text>
        </Pressable>

        {sources.length > 0 ? (
          <View style={styles.list}>
            {sources.map((source) => (
              <SourceRow
                key={source.id}
                source={source}
                onChanged={startPolling}
                setNotice={setNotice}
              />
            ))}
          </View>
        ) : null}
      </SectionCard>

      {importAi ? (
        <SectionCard
          icon="create-outline"
          title="Jednorázový import"
          description="Program, který na webu není — z e-mailu, zpravodaje, plakátu. Vložte text, nebo nahrajte PDF či fotku (do 4 MB)."
        >
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            maxLength={IMPORT_LIMITS.textMaxChars}
            placeholder="Např. „So 14. 11. v 19:00 – Martinská zábava, sokolovna, vstupné 150 Kč…“"
            placeholderTextColor={colors.inkFaint}
            accessibilityLabel="Text programu"
            style={styles.textArea}
          />
          <View style={styles.actions}>
            <Button
              label="Načíst akce z textu"
              size="sm"
              loading={busy === 'text'}
              disabled={text.trim().length < 20}
              onPress={() => void submitText()}
              style={styles.flexButton}
            />
            <Button
              label={busy === 'file' ? 'Nahrávám…' : 'Nahrát PDF nebo fotku'}
              variant="ghost"
              size="sm"
              icon="cloud-upload-outline"
              loading={busy === 'file'}
              onPress={() => void submitFile()}
              style={styles.flexButton}
            />
          </View>
          {manualJobs.map((job) => (
            <Working key={job.key}>
              {job.label} se zpracovává — může to trvat pár minut…
            </Working>
          ))}
          {manualJobs.length === 0 && runningManual.length > 0 ? (
            <Working>Zpracovává se dříve spuštěný import…</Working>
          ) : null}
        </SectionCard>
      ) : null}

      {syncRows.length > 0 ? (
        <SectionCard
          icon="sync-outline"
          title={`Změny u převzatých akcí (${syncRows.length})`}
          description="Web akci změnil a Lonvita ji sama neupravila — buď jste ji tu mezitím změnili, nebo změna potřebuje vaše doplnění. Zrušit akci kvůli webu musíte vždy sami."
        >
          <View style={styles.list}>
            {syncRows.map((row) => (
              <SyncRow
                key={row.id}
                row={row}
                onChanged={() => void load()}
                onEdit={(eventId) => router.push(`/events/edit/${eventId}`)}
                setNotice={setNotice}
              />
            ))}
          </View>
        </SectionCard>
      ) : null}

      <SectionCard
        icon="add-circle-outline"
        title={`Akce k převzetí${candidates.length > 0 ? ` (${candidates.length})` : ''}`}
        description={
          candidates.length > 0
            ? 'Převzatá akce se založí za obec, s neomezenou kapacitou a přihlašováním bez schvalování.'
            : undefined
        }
      >
        {ready.length > 1 ? (
          <Button
            label={`Převzít připravené (${Math.min(ready.length, 50)})`}
            size="sm"
            loading={busy === 'bulk'}
            onPress={() => void approveReady()}
          />
        ) : null}

        {candidates.length === 0 ? (
          <Text style={styles.muted}>
            Teď tu nic nečeká. Nalezené akce se tu objeví — do Lonvity se dostanou, až je
            převezmete.
          </Text>
        ) : (
          <View style={styles.list}>
            {candidates.map((candidate) => (
              <CandidateRow
                key={candidate.id}
                candidate={candidate}
                categoryNames={categoryNames}
                onChanged={() => void load()}
                onOpenDetail={(eventId) => router.push(`/events/${eventId}`)}
                setNotice={setNotice}
              />
            ))}
          </View>
        )}
      </SectionCard>
    </View>
  )
}

function SectionCard({
  icon,
  title,
  description,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap
  title: string
  description?: string
  children?: React.ReactNode
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.iconCircle}>
          <Ionicons name={icon} size={18} color={colors.purpleDark} />
        </View>
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      {description ? <Text style={styles.description}>{description}</Text> : null}
      {children}
    </View>
  )
}

function Working({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.working}>
      <ActivityIndicator size="small" color={colors.purple} />
      <Text style={styles.workingText}>{children}</Text>
    </View>
  )
}

function SourceRow({
  source,
  onChanged,
  setNotice,
}: {
  source: ImportSourceRow
  onChanged: () => void
  setNotice: (notice: Notice) => void
}) {
  const [busy, setBusy] = useState(false)
  const activity = importSourceActivity(source)

  const toggle = async (enabled: boolean) => {
    setBusy(true)
    try {
      await setImportSourceEnabled(source.id, enabled)
      if (enabled) onChanged()
      onChanged()
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Zdroj se nepodařilo upravit.'), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    setBusy(true)
    try {
      await runImportSource(source.id)
      onChanged()
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Zdroj se nepodařilo spustit.'), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const stopIgnoringRobots = async () => {
    setBusy(true)
    try {
      await setImportSourceIgnoreRobots(source.id, false)
      onChanged()
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Zdroj se nepodařilo upravit.'), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const remove = () => {
    Alert.alert(
      'Odebrat zdroj?',
      'Akce, které už jste převzali, zůstanou. Ty, které čekají na převzetí, zůstanou ve frontě.',
      [
        { text: 'Ponechat', style: 'cancel' },
        {
          text: 'Odebrat',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true)
              try {
                await deleteImportSource(source.id)
                onChanged()
              } catch (cause) {
                setNotice({
                  text: errorText(cause, 'Zdroj se nepodařilo odebrat.'),
                  tone: 'danger',
                })
              } finally {
                setBusy(false)
              }
            })()
          },
        },
      ],
    )
  }

  const status = activity
    ? null
    : !source.last_run_at
      ? 'Ještě nenačteno.'
      : source.last_error
        ? null
        : `Načteno ${whenLabel(source.last_run_at)}${
            source.format ? ` (${FORMAT_LABELS[source.format] ?? source.format})` : ''
          }${
            source.last_found_count != null
              ? ` — na stránce ${source.last_found_count} akcí`
              : ''
          }`

  return (
    <View style={styles.sourceRow}>
      <View style={styles.sourceTop}>
        <Ionicons name="globe-outline" size={16} color={colors.inkMuted} style={styles.sourceIcon} />
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(source.url).catch(() => {})}
          style={styles.sourceBody}
        >
          <Text style={styles.sourceLabel}>{source.label}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Projít teď"
          disabled={busy || !source.enabled || Boolean(activity)}
          hitSlop={6}
          onPress={() => void run()}
          style={[styles.iconButton, (busy || !source.enabled || Boolean(activity)) && styles.faded]}
        >
          <Ionicons name="refresh-outline" size={18} color={colors.inkMuted} />
        </Pressable>
        <Switch
          value={source.enabled}
          onValueChange={(value) => void toggle(value)}
          disabled={busy}
          trackColor={{ false: colors.sand, true: colors.purpleLight }}
          thumbColor={colors.surface}
          accessibilityLabel={source.enabled ? 'Vypnout zdroj' : 'Zapnout zdroj'}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Odebrat zdroj"
          disabled={busy}
          hitSlop={6}
          onPress={remove}
          style={styles.iconButton}
        >
          <Ionicons name="trash-outline" size={18} color={colors.inkMuted} />
        </Pressable>
      </View>

      {activity === 'running' ? <Working>Prochází se — může to trvat pár minut…</Working> : null}
      {activity === 'queued' ? <Working>Ve frontě, za chvíli se začne procházet…</Working> : null}
      {status ? <Text style={styles.sourceMeta}>{status}</Text> : null}
      {source.last_error && !activity ? (
        <Text style={styles.sourceError}>
          {source.last_run_at ? `${whenLabel(source.last_run_at)}: ` : ''}
          {source.last_error}
        </Text>
      ) : null}
      {source.ignore_robots ? (
        <Text style={styles.sourceMeta}>
          Čte se i přes robots.txt — web provozuje obec
          {source.ignore_robots_at ? ` (povoleno ${formatDate(source.ignore_robots_at)})` : ''}.{' '}
          <Text style={styles.link} onPress={() => void stopIgnoringRobots()}>
            Zrušit
          </Text>
        </Text>
      ) : null}
      {source.last_error_code === 'robots_disallowed' && !source.ignore_robots && !activity ? (
        <RobotsBlocked
          source={source}
          onChanged={onChanged}
          setNotice={setNotice}
        />
      ) : null}
    </View>
  )
}

/** A source the web's robots.txt keeps out: the obec may let the import in past it when the web is
 * its own, and either way can ask whoever runs the web to let LonvitaBot in for good. */
function RobotsBlocked({
  source,
  onChanged,
  setNotice,
}: {
  source: ImportSourceRow
  onChanged: () => void
  setNotice: (notice: Notice) => void
}) {
  const [ours, setOurs] = useState(false)
  const [busy, setBusy] = useState(false)

  const waive = async () => {
    setBusy(true)
    try {
      await setImportSourceIgnoreRobots(source.id, true)
      setNotice({
        text: 'Povoleno — web se prochází, nové akce se tu objeví za chvíli.',
        tone: 'success',
      })
      onChanged()
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Výjimku se nepodařilo uložit.'), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const shareRequest = async () => {
    try {
      await Share.share({ message: robotsRequestText(source.url) })
    } catch {
      setNotice({ text: 'Žádost se nepodařilo otevřít.', tone: 'danger' })
    }
  }

  return (
    <View style={styles.robots}>
      <Text style={styles.robotsText}>
        Web automatické čtení zakazuje v souboru robots.txt. Často jde o výchozí nastavení od
        dodavatele webu, které nikdo nezměnil.
      </Text>
      <Text style={styles.robotsTitle}>Je to web vaší obce?</Text>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: ours }}
        onPress={() => setOurs((value) => !value)}
        style={styles.checkRow}
      >
        <Ionicons
          name={ours ? 'checkbox' : 'square-outline'}
          size={19}
          color={ours ? colors.purple : colors.inkFaint}
        />
        <Text style={styles.checkText}>
          Web provozuje naše obec a souhlasíme, aby ho Lonvita četla i přes robots.txt.
        </Text>
      </Pressable>
      <Button
        label="Povolit a projít"
        size="sm"
        loading={busy}
        disabled={!ours}
        onPress={() => void waive()}
      />
      <Text style={styles.robotsText}>
        Trvalé řešení (i pro weby, které neprovozujete): požádejte správce webu, ať do robots.txt
        přidá:
      </Text>
      <Text style={styles.code}>{ROBOTS_ALLOW_LINES}</Text>
      <Button
        label="Poslat žádost správci webu"
        variant="ghost"
        size="sm"
        icon="share-outline"
        onPress={() => void shareRequest()}
      />
    </View>
  )
}

function CandidateRow({
  candidate,
  categoryNames,
  onChanged,
  onOpenDetail,
  setNotice,
}: {
  candidate: ImportCandidateRow
  categoryNames: Record<string, string>
  onChanged: () => void
  onOpenDetail: (eventId: string) => void
  setNotice: (notice: Notice) => void
}) {
  const [busy, setBusy] = useState(false)
  const router = useRouter()
  const ready = isReadyToApprove(candidate.warnings)
  const origin =
    candidate.origin === 'text'
      ? 'vložený text'
      : candidate.origin === 'file'
        ? (candidate.origin_label ?? 'soubor')
        : hostOf(candidate.origin_label ?? '')

  const decide = async (approve: boolean) => {
    setBusy(true)
    try {
      if (approve) {
        await approveImportCandidate(candidate.id)
        setNotice({ text: `Akce „${candidate.title}“ je v Lonvitě.`, tone: 'success' })
      } else {
        await rejectImportCandidate(candidate.id)
      }
      onChanged()
    } catch (cause) {
      setNotice({
        text: errorText(
          cause,
          approve ? 'Akci se nepodařilo převzít.' : 'Akci se nepodařilo zamítnout.',
        ),
        tone: 'danger',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.item}>
      <Text style={styles.itemTitle}>{candidate.title}</Text>
      <Text style={styles.itemMeta}>{whenLabel(candidate.starts_at, candidate.time_known)}</Text>
      <Text style={styles.itemText}>
        {candidate.location_text ?? 'Místo neuvedeno'}
      </Text>
      {candidate.category_ids.length > 0 ? (
        <Text style={styles.itemMeta}>
          {candidate.category_ids
            .map((id) => categoryNames[id])
            .filter(Boolean)
            .join(' · ')}
        </Text>
      ) : null}

      {candidate.warnings.length > 0 ? (
        <View style={styles.warnings}>
          {candidate.warnings.map((warning) => (
            <View key={warning} style={styles.warningRow}>
              <Ionicons name="warning-outline" size={14} color={colors.warning} />
              <Text style={styles.warningText}>
                {IMPORT_WARNINGS[warning] ?? warning}
                {warning === 'possible_duplicate' && candidate.duplicate_of ? (
                  <>
                    {' '}
                    <Text
                      style={styles.link}
                      onPress={() => onOpenDetail(candidate.duplicate_of as string)}
                    >
                      Zobrazit akci
                    </Text>
                  </>
                ) : null}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.itemActions}>
        {ready ? (
          <Button
            label="Převzít"
            size="sm"
            loading={busy}
            onPress={() => void decide(true)}
          />
        ) : null}
        <Button
          label={ready ? 'Upravit a převzetí' : 'Doplnit a převzít'}
          variant="secondary"
          size="sm"
          disabled={busy}
          onPress={() => void router.push(`/import-candidate/${candidate.id}`)}
        />
        <Button
          label="Zamítnout"
          variant="ghost"
          size="sm"
          disabled={busy}
          onPress={() => void decide(false)}
        />
        <Text style={styles.origin} numberOfLines={1}>
          Zdroj: {origin}
        </Text>
        {candidate.detail_url ? (
          <Pressable
            accessibilityRole="link"
            hitSlop={6}
            onPress={() => void Linking.openURL(candidate.detail_url as string).catch(() => {})}
            style={styles.detailLink}
          >
            <Text style={styles.link}>detail</Text>
            <Ionicons name="open-outline" size={12} color={colors.purpleDark} />
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

function SyncRow({
  row,
  onChanged,
  onEdit,
  setNotice,
}: {
  row: ImportSyncRow
  onChanged: () => void
  onEdit: (eventId: string) => void
  setNotice: (notice: Notice) => void
}) {
  const [busy, setBusy] = useState(false)
  const canApply = row.notices.some(
    (noticed) => noticed.code === 'changed' || noticed.code === 'not_applied',
  )

  const decide = async (action: 'apply' | 'dismiss') => {
    setBusy(true)
    try {
      await decideImportSync(row.id, action)
      if (action === 'apply') {
        setNotice({ text: `Akce „${row.title}“ je upravená podle webu.`, tone: 'success' })
      }
      onChanged()
    } catch (cause) {
      setNotice({ text: errorText(cause, 'Změnu se nepodařilo uložit.'), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.item}>
      <Text style={styles.itemTitle}>{row.title}</Text>
      <View style={styles.warnings}>
        {row.notices.map((noticed) => (
          <View key={noticed.code} style={styles.warningRow}>
            <Ionicons name="warning-outline" size={14} color={colors.warning} />
            <Text style={styles.warningText}>
              {SYNC_NOTICES[noticed.code] ?? noticed.code}
              {noticed.fields && noticed.fields.length > 0
                ? ` (${noticed.fields
                    .map((field) => SYNC_FIELD_LABELS[field] ?? field)
                    .join(', ')})`
                : ''}
            </Text>
          </View>
        ))}
      </View>
      {canApply ? (
        <Text style={styles.itemMeta}>
          Na webu teď: {whenLabel(row.starts_at, row.time_known)} ·{' '}
          {row.location_text ?? 'místo neuvedeno'}
        </Text>
      ) : null}
      <View style={styles.itemActions}>
        {canApply ? (
          <Button
            label="Převzít z webu"
            size="sm"
            loading={busy}
            onPress={() => void decide('apply')}
          />
        ) : null}
        {row.event_id ? (
          <Button
            label="Upravit akci"
            variant="ghost"
            size="sm"
            disabled={busy}
            onPress={() => onEdit(row.event_id as string)}
          />
        ) : null}
        <Button
          label="Beru na vědomí"
          variant="ghost"
          size="sm"
          disabled={busy}
          onPress={() => void decide('dismiss')}
        />
        {row.detail_url ? (
          <Pressable
            accessibilityRole="link"
            hitSlop={6}
            onPress={() => void Linking.openURL(row.detail_url as string).catch(() => {})}
            style={styles.detailLink}
          >
            <Text style={styles.link}>na webu</Text>
            <Ionicons name="open-outline" size={12} color={colors.purpleDark} />
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  loading: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  muted: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.successPale,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  noticeDanger: { backgroundColor: colors.dangerPale },
  noticeText: { flex: 1, fontSize: fontSize.sm, color: colors.success, lineHeight: 19 },
  noticeTextDanger: { color: colors.danger },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { flex: 1, fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  urlRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  urlInput: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
  },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  checkText: { flex: 1, fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  list: { gap: spacing.sm },
  sourceRow: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceMuted,
    paddingTop: spacing.sm,
    gap: 3,
  },
  sourceTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sourceIcon: { marginTop: 1 },
  sourceBody: { flex: 1 },
  sourceLabel: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.ink,
  },
  sourceMeta: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  sourceError: { fontSize: fontSize.xs, color: colors.danger, lineHeight: 17 },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faded: { opacity: 0.35 },
  working: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 2 },
  workingText: { flex: 1, fontSize: fontSize.xs, color: colors.purpleDark, lineHeight: 17 },
  robots: {
    marginTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  robotsTitle: { fontSize: fontSize.sm, fontWeight: '700', color: colors.ink },
  robotsText: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 19 },
  code: {
    fontFamily: 'Courier',
    fontSize: fontSize.xs,
    color: colors.ink,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  textArea: {
    minHeight: 110,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    fontSize: fontSize.sm,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  flexButton: { flexGrow: 1 },
  item: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceMuted,
    paddingTop: spacing.md,
    gap: 3,
  },
  itemTitle: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  itemMeta: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
  itemText: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 20 },
  warnings: { gap: 3, marginTop: 2 },
  warningRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 5 },
  warningText: { flex: 1, fontSize: fontSize.xs, color: colors.warning, lineHeight: 17 },
  itemActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  origin: { flexGrow: 1, flexShrink: 1, fontSize: fontSize.xs, color: colors.inkMuted },
  detailLink: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  link: { fontSize: fontSize.xs, fontWeight: '700', color: colors.purpleDark, textDecorationLine: 'underline' },
})
