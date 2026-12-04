import { Ionicons } from '@expo/vector-icons'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'

import { Button } from '@/components/Button'
import { API_ORIGIN, authHeaders } from '@/lib/api'
import { loadExportStatus, requestMunicipalityArchive } from '@/lib/admin'
import { colors, fontSize, radius, spacing } from '@/theme'

const POLL_STEP_MS = 1_500
const POLL_TIMEOUT_MS = 60_000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Everything of the obec as a ZIP of CSVs (lib/exports/municipality-archive) — any time, and what
 * it takes along when its contract ends. The worker renders it; the app polls and then hands the
 * file to the system share sheet, where it can be saved or sent on. */
export function MunicipalityDataExportCard({ municipalityId }: { municipalityId: string }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  const start = async () => {
    setBusy(true)
    setStatus('Připravuji export…')
    try {
      const exportId = await requestMunicipalityArchive(municipalityId)
      const startedAt = Date.now()
      let fileName: string | null = null
      while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
        await sleep(POLL_STEP_MS)
        const current = await loadExportStatus(exportId)
        if (current.status === 'done') {
          fileName = current.fileName ?? 'data-obce.zip'
          break
        }
        if (current.status === 'failed') {
          throw new Error(current.error ?? 'Export se nepodařilo vygenerovat.')
        }
        setStatus(
          current.status === 'processing' ? 'Generuji soubor…' : 'Čekám ve frontě na vygenerování…',
        )
      }

      if (!fileName) {
        // Still rendering: the worker notifies when it's ready, and the download link stays valid.
        setStatus('Export pokračuje na pozadí — ozveme se v notifikacích, až bude hotový.')
        return
      }

      setStatus('Stahuji soubor…')
      const destination = new File(Paths.cache, fileName)
      const downloaded = await File.downloadFileAsync(
        `${API_ORIGIN}/api/exports/${exportId}/download`,
        destination,
        { headers: authHeaders(), idempotent: true },
      )

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(downloaded.uri, {
          mimeType: 'application/zip',
          dialogTitle: 'Data obce',
          UTI: 'public.zip-archive',
        })
        setStatus('Soubor je připravený ke sdílení.')
      } else {
        setStatus(`Soubor je uložený v ${downloaded.uri}`)
      }
    } catch (cause) {
      setStatus(null)
      Alert.alert(
        'Data obce se nepodařilo stáhnout',
        cause instanceof Error ? cause.message : 'Zkuste to prosím znovu.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.iconCircle}>
          <Ionicons name="archive-outline" size={18} color={colors.purpleDark} />
        </View>
        <Text style={styles.title}>Všechna data obce</Text>
      </View>
      <Text style={styles.description}>
        Akce, přihlášky s docházkou, organizace a role v obci jako tabulky CSV v jednom archivu ZIP.
      </Text>
      <Button
        label={busy ? 'Připravuji…' : 'Stáhnout data obce'}
        variant="ghost"
        icon="download-outline"
        loading={busy}
        onPress={() => void start()}
      />
      {status ? <Text style={styles.status}>{status}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.purplePale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1, fontSize: fontSize.md, fontWeight: '800', color: colors.ink },
  description: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  status: { fontSize: fontSize.xs, color: colors.inkMuted, lineHeight: 17 },
})
