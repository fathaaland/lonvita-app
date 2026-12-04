import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { loadReference } from '@/lib/reference'
import { colors, fontSize, radius, spacing } from '@/theme'

type Region = {
  id: string
  name: string
  mainMunicipalityId: string | null
  municipalities: { id: string; name: string }[]
}

const names = (values: string[]) =>
  values.length <= 1
    ? (values[0] ?? '')
    : `${values.slice(0, -1).join(', ')} a ${values[values.length - 1]}`

/** The mikroregion the obec shares events, volunteers and co-organizing with (or that it stands
 * alone) — collapsed above the obec's sections, with the full list behind “Co to znamená”. */
export function RegionNotice({
  municipalityId,
  municipalityName,
}: {
  municipalityId: string
  municipalityName: string
}) {
  const [region, setRegion] = useState<Region | null | undefined>(undefined)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let active = true
    setRegion(undefined)
    setOpen(false)
    void loadReference()
      .then((reference) => {
        if (!active) return
        const found = reference.microregions.find((row) =>
          row.municipalities.some((id) => String(id) === municipalityId),
        )
        if (!found) {
          setRegion(null)
          return
        }
        const nameOf = new Map(
          reference.municipalities.map((municipality) => [municipality.id, municipality.name]),
        )
        const mainId = found.mainMunicipality ? String(found.mainMunicipality) : null
        const list = found.municipalities
          .map((id) => ({ id: String(id), name: nameOf.get(String(id)) ?? '' }))
          .filter((municipality) => municipality.name)
          .sort((a, b) =>
            a.id === mainId ? -1 : b.id === mainId ? 1 : a.name.localeCompare(b.name, 'cs'),
          )
        setRegion({ id: String(found.id), name: found.name, mainMunicipalityId: mainId, municipalities: list })
      })
      .catch(() => active && setRegion(null))
    return () => {
      active = false
    }
  }, [municipalityId])

  if (region === undefined) return null

  if (region === null) {
    return (
      <View style={styles.standalone}>
        <Ionicons name="location-outline" size={16} color={colors.inkMuted} />
        <Text style={styles.standaloneText}>
          Samostatná obec: akce, dobrovolníci i spolupořádání zůstávají v obci {municipalityName}.
        </Text>
      </View>
    )
  }

  const others = region.municipalities
    .filter((municipality) => municipality.id !== municipalityId)
    .map((municipality) => municipality.name)
  const sharing =
    others.length === 0
      ? 'Zatím v něm není jiná obec, sdílet začnete, jakmile správce Lonvity nějakou přidá.'
      : `Akce, dobrovolníky a spolupořádání sdílíte s ${
          others.length === 1 ? 'obcí' : 'obcemi'
        } ${names(others)}.`

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={styles.header}
      >
        <Ionicons name="git-network-outline" size={20} color={colors.purpleDark} />
        <View style={styles.headerText}>
          <Text style={styles.title}>Mikroregion {region.name}</Text>
          <Text style={styles.sharing}>{sharing}</Text>
        </View>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={colors.purpleDark}
        />
      </Pressable>

      {open ? (
        <View style={styles.body}>
          <View style={styles.pills}>
            {region.municipalities.map((municipality) => {
              const current = municipality.id === municipalityId
              return (
                <View key={municipality.id} style={[styles.pill, current && styles.pillCurrent]}>
                  <Text style={[styles.pillText, current && styles.pillTextCurrent]}>
                    {municipality.name}
                    {municipality.id === region.mainMunicipalityId ? ', hlavní obec' : ''}
                  </Text>
                </View>
              )
            })}
          </View>

          <View style={styles.columns}>
            <View style={styles.column}>
              <Text style={styles.columnTitle}>Sdílíte</Text>
              <Text style={styles.bullet}>• akce: obyvatelé všech obcí je vidí ve svém výpisu</Text>
              <Text style={styles.bullet}>• dobrovolníky: na své akce zvete i ty ze sousedních obcí</Text>
              <Text style={styles.bullet}>
                • spolupořádání: organizace i obce se mohou navzájem přizvat
              </Text>
            </View>
            <View style={styles.column}>
              <Text style={styles.columnTitle}>Zůstává vaše</Text>
              <Text style={styles.bullet}>• statistiky a přehledy obce</Text>
              <Text style={styles.bullet}>• žádosti o roli organizátora</Text>
              <Text style={styles.bullet}>• nastavení a import akcí</Text>
            </View>
          </View>

          <Text style={styles.faint}>Mikroregiony nastavuje správce Lonvity.</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  standalone: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  standaloneText: { flex: 1, fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 20 },
  card: {
    backgroundColor: colors.purplePale,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.purpleLight,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.md,
  },
  headerText: { flex: 1, gap: 2 },
  title: { fontSize: fontSize.sm, fontWeight: '800', color: colors.purpleDark },
  sharing: { fontSize: fontSize.sm, color: colors.ink, lineHeight: 19 },
  body: {
    borderTopWidth: 1,
    borderTopColor: colors.purpleLight,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    paddingTop: spacing.md,
    gap: spacing.md,
  },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  pill: {
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  pillCurrent: { backgroundColor: colors.purple },
  pillText: { fontSize: fontSize.xs, fontWeight: '700', color: colors.ink },
  pillTextCurrent: { color: '#FFFFFF' },
  columns: { gap: spacing.md },
  column: { gap: 2 },
  columnTitle: { fontSize: fontSize.sm, fontWeight: '800', color: colors.ink },
  bullet: { fontSize: fontSize.sm, color: colors.inkMuted, lineHeight: 19 },
  faint: { fontSize: fontSize.xs, color: colors.inkFaint },
})
