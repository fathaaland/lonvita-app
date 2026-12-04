import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { loadMunicipalityServices, type MunicipalityServices } from '@/lib/admin'
import { colors, fontSize, radius, spacing } from '@/theme'

const READ_ONLY_MESSAGE =
  'Obec má kvůli nezaplacené licenci přístup jen pro čtení — nic nového teď založit ani upravit nejde. Přihlášky na zveřejněné akce a jejich rušení fungují dál. Obnovu licence vyřídí provozovatel Lonvity.'

const date = (iso: string) =>
  new Date(iso).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })

const lastDay = (iso: string) => date(new Date(new Date(iso).getTime() - 1).toISOString())

/** Above every section of the obec's administration while its licence is suspended or read-only
 * (lib/billing/status) — the admin finds out before a save is refused, not from it. */
export function BillingStatusNotice({ municipalityId }: { municipalityId: string }) {
  const [services, setServices] = useState<MunicipalityServices | null>(null)

  useEffect(() => {
    let active = true
    setServices(null)
    void loadMunicipalityServices(municipalityId)
      .then((loaded) => active && setServices(loaded))
      .catch(() => active && setServices(null))
    return () => {
      active = false
    }
  }, [municipalityId])

  if (!services) return null

  const next = services.billingNextStepAt ? date(services.billingNextStepAt) : null

  if (services.billingStatus === 'active') {
    if (!services.licence.lapsed || !services.licence.paidUntil) return null
    return (
      <Notice
        text={`Licence obce byla zaplacená do ${lastDay(
          services.licence.paidUntil,
        )} a vypršela. Nová roční kvóta SMS se nenačetla a bez prodloužení se služby obce brzy pozastaví. Prodloužení vyřídí provozovatel Lonvity.`}
      />
    )
  }

  const text =
    services.billingStatus === 'terminated'
      ? `Smlouva obce s Lonvitou skončila, obec je jen pro čtení.${
          next ? ` ${next} se všechny údaje obce smažou —` : ''
        } stáhněte si je včas v Nastavení (Všechna data obce).`
      : services.billingStatus === 'read_only'
        ? READ_ONLY_MESSAGE + (next ? ` Pokud licenci neobnovíte do ${next}, smlouva skončí.` : '')
        : 'Licence obce je kvůli nezaplacení pozastavená: SMS a import akcí z webu neběží.' +
          (next ? ` Pokud ji neobnovíte do ${next}, obec přejde do režimu jen pro čtení.` : '')

  return <Notice text={text} />
}

function Notice({ text }: { text: string }) {
  return (
    <View style={styles.notice}>
      <Ionicons name="warning-outline" size={18} color={colors.danger} style={styles.icon} />
      <Text style={styles.text}>{text}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerPale,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  icon: { marginTop: 1 },
  text: { flex: 1, fontSize: fontSize.sm, color: colors.danger, lineHeight: 20 },
})
