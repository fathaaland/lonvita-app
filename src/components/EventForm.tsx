'use client'

import { useEffect, useRef, useState } from 'react'
import { getEventCategories, uploadEventImage, EventRow, OrganizationRef } from '@/integrations/payload/queries'
import { LocationPicker } from '@/components/map/LocationPickerClient'
import type { PickedLocation } from '@/components/map/LocationPicker'
import { CoOrganizerPicker } from '@/components/CoOrganizerPicker'
import { ImagePositionEditor, CENTERED_IMAGE_POSITION, ImagePosition } from '@/components/ImagePositionEditor'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { ArrowLeft, ArrowRight, Check, HandHeart, ImagePlus } from 'lucide-react'
import { EventCard, type EventCardData } from '@/components/EventCard'
import { toast } from 'sonner'
import { z } from 'zod'
import { cn } from '@/lib/utils'
import { ImageUploadError, prepareImageForUpload } from '@/lib/image'
import {
  MULTI_DAY_END_MESSAGE,
  formatPragueEventWhen,
  nextDateInputValue,
  pragueWallTimeToDate,
  toDateInputValue,
  toTimeInputValue,
} from '@/lib/date'
import { SMS_LARGE_EVENT_CAPACITY, UNLIMITED_CAPACITY, isUnlimitedCapacity, smsSentForCapacity } from '@/lib/capacity'
import { useMunicipalityFeatures } from '@/hooks/useMunicipalityFeatures'
import { MUNICIPALITY_ORGANIZATION_TYPE } from '@/lib/organizations'
import { CO_ORGANIZING_INVITATION_HOURS } from '@/lib/requestDeadlines'

const ACCESSIBILITY_OPTIONS = [
  { value: 'wheelchair_access', label: 'Bezbariérový přístup' },
  { value: 'induction_loop', label: 'Indukční smyčka' },
  { value: 'seating', label: 'Možnost sezení' },
  { value: 'accessible_wc', label: 'WC pro invalidy' },
]

/** The wizard's steps — the rail's labels and each step's heading ("Základ *akce*"). */
const STEPS = [
  { title: 'Základ', hint: 'Fotka, název, popis', heading: 'Základ', accent: 'akce' },
  { title: 'Kdy a kde', hint: 'Datum, čas, místo', heading: 'Kdy a', accent: 'kde' },
  { title: 'Účast', hint: 'Kapacita, přihlašování', heading: 'Kdo a jak se', accent: 'přihlásí' },
  { title: 'Kontrola', hint: 'Shrnutí a uložení', heading: 'Vše', accent: 'zkontrolovat' },
] as const

/** Which schema fields each step fills in — a problem in one sends the person back to its step. */
const STEP_FIELDS: string[][] = [
  ['title', 'description', 'category_ids'],
  ['date', 'time', 'endDate', 'endTime'],
  ['capacity', 'priceCzk'],
  [],
]

const schema = z.object({
  title: z.string().trim().min(3, 'Název musí mít alespoň 3 znaky').max(120),
  description: z.string().trim().min(10, 'Popis musí mít alespoň 10 znaků').max(2000),
  date: z.string().min(1, 'Vyberte datum'),
  time: z.string().min(1, 'Vyberte čas'),
  endDate: z.string().optional(),
  endTime: z.string().optional(),
  capacity: z.coerce.number().int().min(1).max(UNLIMITED_CAPACITY),
  category_ids: z.array(z.string()).min(1, 'Vyberte alespoň jednu kategorii'),
  priceCzk: z.coerce.number().min(0).optional(),
})

export type EventFormValues = {
  title: string
  description: string
  dateTimeIso: string
  endDateTimeIso: string | null
  location: PickedLocation
  accessibilityTags: string[]
  capacity: number
  registrationApprovalMode: 'auto' | 'manual'
  categoryIds: string[]
  /** Only set when a new photo was uploaded in this form — otherwise the event keeps its photo. */
  imageId: string | null
  /** Which part of the photo the 16:10 crop shows (cards, detail). */
  imagePosition: ImagePosition
  isVolunteering: boolean
  isPaid: boolean
  priceCents: number | null
  /** The spolupořadatelé already on the event that stay on it. */
  coOrganizationIds: string[]
  /** Newly picked organizations — invited after saving, they join once they accept (CoOrganizingRequests). */
  inviteOrganizationIds: string[]
  /** Saved as a draft ("Uložit jako koncept") rather than published. */
  isDraft: boolean
}

/** Starting values for a new event (EventForm `prefill`) — times as the inputs take them, empty when unknown. */
export type EventFormPrefill = {
  title: string
  description: string
  date: string
  time: string
  endDate: string
  endTime: string
  location: PickedLocation | null
  categoryIds: string[]
  capacity: number
  registrationApprovalMode: 'auto' | 'manual'
  isPaid: boolean
  priceCzk: number | null
  /** A picture already saved as media (an imported event's, from its source) — and its address. */
  image?: { id: string; url: string } | null
  accessibilityTags?: string[]
}

// The time as the obec reads it (Prague), whichever time zone this browser is set to.
const toLocalTime = toTimeInputValue

const chipClass = (active: boolean) =>
  cn(
    'px-3 py-2 rounded-full text-sm font-semibold border-[1.5px] transition-colors',
    active
      ? 'bg-primary text-primary-foreground border-primary'
      : 'bg-card text-foreground border-border hover:border-brand-purple',
  )

interface Props {
  userId: string
  /** Present when editing an existing event — prefills every field. */
  initial?: EventRow
  /** A new event's starting values — an imported one the admin completes before taking it over. */
  prefill?: EventFormPrefill
  municipalityId: string
  municipalityCenter: [number, number]
  /** The viewer acts for the obec (its admin, or a platform admin) — may take any spolupořadatel off. */
  isObecAdmin: boolean
  /** The viewer answers for a neighbouring obec co-organizing the event — may take an organization
   * off it, never an obec (Events guardCoOrganizedChanges). */
  isNeighbourObecAdmin?: boolean
  /** The volunteering flag is the event creator's alone: "set" (the creator — the obec's admins when
   * the obec runs it — or a platform admin; no obec approval), "none" (everyone else, the obec
   * co-organizing it included), "no-pool" (the creator, but an organizer the obec hasn't let into its
   * volunteer pool — they may take the mark off, never put it on; lib/volunteers/pool). */
  volunteering: 'set' | 'none' | 'no-pool'
  /** The event is (or, created by the obec's admin, will be) the obec's own. */
  runsAsObec?: boolean
  /** Organizations invited to co-organize the event that haven't answered yet. */
  pendingCoOrganizations?: OrganizationRef[]
  submitLabel: string
  /** Offers a second button that saves the event as a draft — its creator's alone until published.
   * Only for whoever may decide that (the creator, a platform admin). */
  draftLabel?: string
  /** Handles its own success/error toasts; the form only tracks the submitting state. */
  onSubmit: (values: EventFormValues) => Promise<void>
  /** The live preview as a side column on wide screens (default). Off where the form sits in a
   * narrow card (the superadmin panel) — then the preview shows in the last step only. */
  sidePreview?: boolean
}

/** The event create/edit form (brief §4 "Vytvoření akce" + organizer self-service edit). */
export function EventForm({
  userId,
  initial,
  prefill,
  municipalityId,
  municipalityCenter,
  isObecAdmin,
  isNeighbourObecAdmin = false,
  volunteering,
  runsAsObec = false,
  pendingCoOrganizations = [],
  submitLabel,
  draftLabel,
  onSubmit,
  sidePreview = true,
}: Props) {
  const [categories, setCategories] = useState<{ id: string; name: string; icon?: string; color?: string }[]>([])
  const [form, setForm] = useState(
    !initial && prefill
      ? {
          title: prefill.title,
          description: prefill.description,
          date: prefill.date,
          time: prefill.time,
          endDate: prefill.endDate,
          endTime: prefill.endTime,
          capacity: String(prefill.capacity),
          priceCzk: prefill.priceCzk ? String(prefill.priceCzk) : '',
        }
      : {
          title: initial?.title ?? '',
          description: initial?.description ?? '',
          date: initial ? toDateInputValue(initial.date_time) : '',
          time: initial ? toLocalTime(initial.date_time) : '',
          endDate: initial?.end_date_time ? toDateInputValue(initial.end_date_time) : '',
          endTime: initial?.end_date_time ? toLocalTime(initial.end_date_time) : '',
          capacity: String(initial?.capacity ?? 10),
          priceCzk: initial?.price_cents ? String(initial.price_cents / 100) : '',
        },
  )
  const [location, setLocation] = useState<PickedLocation | null>(
    initial && initial.lat != null && initial.lng != null
      ? { lat: initial.lat, lng: initial.lng, label: initial.location_text }
      : (prefill?.location ?? null),
  )
  const [categoryIds, setCategoryIds] = useState<string[]>(initial?.category_ids ?? prefill?.categoryIds ?? [])
  const [accessibilityTags, setAccessibilityTags] = useState<string[]>(
    initial?.accessibility_tags ?? prefill?.accessibilityTags ?? [],
  )
  const [isVolunteering, setIsVolunteering] = useState(Boolean(initial?.is_volunteering))
  const [isMultiDay, setIsMultiDay] = useState(Boolean(initial?.end_date_time ?? prefill?.endDate))
  const [approvalMode, setApprovalMode] = useState<'auto' | 'manual'>(
    initial?.registration_approval_mode ?? prefill?.registrationApprovalMode ?? 'manual',
  )
  const [coOrganizations, setCoOrganizations] = useState<OrganizationRef[]>(initial?.co_organizations ?? [])
  const [unlimitedCapacity, setUnlimitedCapacity] = useState(isUnlimitedCapacity(initial?.capacity ?? prefill?.capacity ?? 0))
  // The obec texts registrants on a cancel — but only for an event of fewer than SMS_LARGE_EVENT_CAPACITY places.
  const { sms: obecSendsSms } = useMunicipalityFeatures(municipalityId)
  const capacityValue = unlimitedCapacity ? UNLIMITED_CAPACITY : Number(form.capacity)
  const smsWithheld = obecSendsSms && Number.isFinite(capacityValue) && capacityValue >= 1 && !smsSentForCapacity(capacityValue)
  const [isPaid, setIsPaid] = useState(Boolean(initial?.is_paid ?? prefill?.isPaid))
  const [imageId, setImageId] = useState<string | null>(initial ? null : (prefill?.image?.id ?? null))
  const [imagePreview, setImagePreview] = useState<string | null>(initial?.image_url ?? prefill?.image?.url ?? null)
  const [imagePosition, setImagePosition] = useState<ImagePosition>(initial?.image_position ?? CENTERED_IMAGE_POSITION)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const volunteeringLocked = volunteering === 'none' || (volunteering === 'no-pool' && !initial?.is_volunteering)
  // A volunteer has signed up — the mark stays (Events guardIsVolunteering), so there's nothing to untick.
  const volunteeringKept = Boolean(initial?.volunteering_locked)
  const savedCoOrganizationIds = new Set((initial?.co_organizations ?? []).map((o) => o.id))
  const pendingIds = pendingCoOrganizations.map((o) => o.id)
  const toggleInArray = (arr: string[], setArr: (v: string[]) => void, value: string) => {
    setArr(arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value])
  }

  useEffect(() => {
    getEventCategories().then(setCategories)
  }, [])

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Reset so picking the same file again (e.g. after a failed upload) still fires onChange.
    e.target.value = ''
    if (!file) return
    setImagePreview(URL.createObjectURL(file))
    // A different photo needs its own framing — start from the centre.
    setImagePosition(CENTERED_IMAGE_POSITION)
    setUploadingImage(true)
    try {
      const prepared = await prepareImageForUpload(file)
      const uploaded = await uploadEventImage(prepared, form.title || 'Fotografie akce')
      setImageId(uploaded.id)
    } catch (error) {
      toast.error(error instanceof ImageUploadError ? error.message : 'Nahrání fotografie se nepodařilo.')
      setImageId(initial ? null : (prefill?.image?.id ?? null))
      setImagePreview(initial?.image_url ?? prefill?.image?.url ?? null)
      setImagePosition(initial?.image_position ?? CENTERED_IMAGE_POSITION)
    } finally {
      setUploadingImage(false)
    }
  }

  // --- Wizard ---------------------------------------------------------------------------
  // Four steps over the one form: every field keeps its state while another step is shown, and the
  // last step submits. Editing an event may open any step at once; a new one is filled in order.
  const [step, setStep] = useState(0)
  const [reached, setReached] = useState(initial ? STEPS.length - 1 : 0)
  const lastStep = STEPS.length - 1

  const startsInPast = () => {
    if (!form.date || !form.time) return false
    const startsAt = pragueWallTimeToDate(form.date, form.time)
    const startChanged =
      !initial ||
      startsAt.getTime() !== pragueWallTimeToDate(toDateInputValue(initial.date_time), toLocalTime(initial.date_time)).getTime()
    return startChanged && startsAt.getTime() < Date.now()
  }

  /** What stops a step from being done — the first problem, in the words the toast says it. */
  const stepProblem = (index: number): string | null => {
    const parsed = schema.safeParse({ ...form, category_ids: categoryIds })
    const issue = parsed.success ? undefined : parsed.error.issues.find((i) => STEP_FIELDS[index].includes(String(i.path[0])))
    if (issue) return issue.message
    if (index === 1) {
      if (isMultiDay && (!form.endDate || !form.endTime)) return 'Vyplňte datum a čas konce akce.'
      if (isMultiDay && form.endDate <= form.date) return MULTI_DAY_END_MESSAGE
      if (startsInPast()) return 'Akce nemůže začínat v minulosti.'
      if (!location) return 'Vyberte místo konání na mapě.'
    }
    return null
  }

  const formTop = useRef<HTMLDivElement>(null)
  const showStep = (index: number) => {
    setStep(index)
    setReached((r) => Math.max(r, index))
    formTop.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  /** Forward only past steps that are done — stops at the first that isn't and says why. */
  const goTo = (target: number) => {
    if (target <= step) return showStep(target)
    for (let k = step; k < target; k++) {
      const problem = stepProblem(k)
      if (problem) {
        toast.error(problem)
        if (k !== step) showStep(k)
        return
      }
    }
    showStep(target)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // Enter in a field before the last step moves on rather than saving half an event.
    if (step < lastStep) {
      goTo(step + 1)
      return
    }
    // Anything still missing — show the step it's on.
    for (let k = 0; k < lastStep; k++) {
      const problem = stepProblem(k)
      if (problem) {
        toast.error(problem)
        showStep(k)
        return
      }
    }
    // Which button sent it — "Uložit jako koncept" carries name="draft".
    const asDraft = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.name === 'draft'
    const parsed = schema.safeParse({ ...form, category_ids: categoryIds })
    if (!parsed.success) {
      toast.error(parsed.error.issues[0].message)
      return
    }
    if (!location) {
      toast.error('Vyberte místo konání na mapě.')
      return
    }
    if (isMultiDay && (!parsed.data.endDate || !parsed.data.endTime)) {
      toast.error('Vyplňte datum a čas konce akce.')
      return
    }

    const startsAt = pragueWallTimeToDate(parsed.data.date, parsed.data.time)
    // Editing an event that already started is fine as long as its start isn't moved.
    const startChanged =
      !initial ||
      startsAt.getTime() !== pragueWallTimeToDate(toDateInputValue(initial.date_time), toLocalTime(initial.date_time)).getTime()
    if (startChanged && startsAt.getTime() < Date.now()) {
      toast.error('Akce nemůže začínat v minulosti.')
      return
    }
    const endsAt = isMultiDay ? pragueWallTimeToDate(parsed.data.endDate!, parsed.data.endTime!) : null
    // Both "YYYY-MM-DD" — they compare as strings.
    if (isMultiDay && parsed.data.endDate! <= parsed.data.date) {
      toast.error(MULTI_DAY_END_MESSAGE)
      return
    }

    setSubmitting(true)
    try {
      await onSubmit({
        title: parsed.data.title,
        description: parsed.data.description,
        // Unchanged start keeps the stored instant exactly (seconds included).
        dateTimeIso: startChanged || !initial ? startsAt.toISOString() : initial.date_time,
        endDateTimeIso: endsAt ? endsAt.toISOString() : null,
        // Nothing generates the later dates of a series yet, so the form no longer offers one — it
        // would promise "každé úterý" and deliver a single date. An older event keeps what it has,
        // untouched: changing it would announce "opakování" as an edit to everyone signed up.
        location,
        accessibilityTags,
        capacity: parsed.data.capacity,
        registrationApprovalMode: approvalMode,
        coOrganizationIds: coOrganizations.filter((c) => savedCoOrganizationIds.has(c.id)).map((c) => c.id),
        inviteOrganizationIds: coOrganizations.filter((c) => !savedCoOrganizationIds.has(c.id)).map((c) => c.id),
        categoryIds: parsed.data.category_ids,
        imageId,
        imagePosition,
        isVolunteering,
        isPaid,
        priceCents: isPaid && parsed.data.priceCzk ? Math.round(parsed.data.priceCzk * 100) : null,
        isDraft: asDraft,
      })
    } finally {
      setSubmitting(false)
    }
  }

  const today = toDateInputValue()

  // A multi-day event ends on a later day than it starts — moving the start onto or past the end
  // moves the end along, to the day after.
  const changeStartDate = (date: string) => {
    setForm((prev) => ({
      ...prev,
      date,
      endDate: prev.endDate && date && prev.endDate <= date ? nextDateInputValue(date) : prev.endDate,
    }))
  }
  const toggleMultiDay = (on: boolean) => {
    setIsMultiDay(on)
    if (on) setForm((prev) => (prev.endDate || !prev.date ? prev : { ...prev, endDate: nextDateInputValue(prev.date) }))
  }
  // Editing used to leave the date picker's `min` unset entirely, so an organizer/admin could
  // pick a brand-new past date for an *upcoming* event — a selection that then silently failed
  // at submit time (handleSubmit's startChanged/past-date check above). Only lift the floor when
  // the event's own original date is already in the past (so its existing value stays pickable).
  const originalEventIsPast = !!initial && new Date(initial.date_time).getTime() < Date.now()

  const selectedCategories = categories.filter((c) => categoryIds.includes(c.id))
  const previewEvent: EventCardData = {
    id: initial?.id ?? 'nahled',
    title: form.title.trim() || 'Název vaší akce',
    date_time:
      form.date && form.time
        ? pragueWallTimeToDate(form.date, form.time).toISOString()
        : new Date(Date.now() + 7 * 86_400_000).toISOString(),
    location_text: location?.label || 'Místo konání',
    capacity: capacityValue || 0,
    image_url: imagePreview,
    image_position: imagePosition,
    registrations_count: 0,
    categories: selectedCategories.map((c) => ({ id: c.id, name: c.name, icon: c.icon ?? '', color: c.color ?? '' })),
    is_paid: isPaid,
    price_cents: isPaid && form.priceCzk ? Math.round(Number(form.priceCzk) * 100) : null,
    is_volunteering: isVolunteering,
    organization: initial?.organization ?? null,
    co_organizations: coOrganizations,
  }
  const preview = (
    <div className="space-y-2">
      <p className="eyebrow">Živý náhled</p>
      <EventCard event={previewEvent} preview className="pointer-events-none" />
      <p className="text-xs text-muted-foreground">Takhle akci uvidí lidé v přehledu.</p>
    </div>
  )

  return (
    <form
      onSubmit={handleSubmit}
      className={cn(
        'px-4 py-5',
        sidePreview && 'lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8 xl:grid-cols-[minmax(0,1fr)_23rem]',
      )}
      noValidate
    >
      <div ref={formTop} className="min-w-0 space-y-5 scroll-mt-[calc(var(--top-bar-h,0px)+5rem)]">
        {/* Steps — a numbered rail; done ones get a tick, those not reached yet stay shut. */}
        <ol className="grid grid-cols-4 gap-2" aria-label="Kroky">
          {STEPS.map((st, i) => {
            const current = i === step
            const done = i < step || (i <= reached && i !== step && !stepProblem(i))
            const open = i <= reached || i === step + 1
            return (
              <li key={st.title} className="min-w-0">
                <button
                  type="button"
                  onClick={() => goTo(i)}
                  disabled={!open}
                  aria-current={current ? 'step' : undefined}
                  className={cn(
                    'group flex w-full flex-col items-start gap-1.5 rounded-2xl border-[1.5px] p-2 sm:p-3 text-left transition-colors',
                    current
                      ? 'border-primary bg-primary-soft'
                      : 'border-border bg-card hover:border-primary disabled:opacity-60 disabled:hover:border-border',
                  )}
                >
                  <span
                    className={cn(
                      'inline-flex h-8 w-8 items-center justify-center rounded-full text-sm font-extrabold tabular-nums',
                      current || done ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                    )}
                    aria-hidden
                  >
                    {done && !current ? <Check className="h-4 w-4" /> : i + 1}
                  </span>
                  <span className="w-full truncate text-xs sm:text-sm font-bold text-foreground">{st.title}</span>
                  <span className="hidden w-full truncate text-xs text-muted-foreground md:block">{st.hint}</span>
                  <span className="sr-only">{done ? '(hotovo)' : ''}</span>
                </button>
              </li>
            )
          })}
        </ol>

        <section
          aria-labelledby="krok-nadpis"
          className="space-y-5 rounded-3xl border border-border bg-card p-4 shadow-card sm:p-6 high-contrast:border-2 high-contrast:border-foreground"
        >
          <div>
            <p className="eyebrow">
              Krok {step + 1} ze {STEPS.length}
            </p>
            <h2 id="krok-nadpis" className="mt-1 text-2xl font-extrabold">
              {STEPS[step].heading} <em className="italic text-accent-ink">{STEPS[step].accent}</em>
            </h2>
          </div>

          {step === 0 && (
            <>
              <div>
                <Label className="text-base">Fotografie</Label>
                {imagePreview ? (
                  <div className="mt-1.5 space-y-2">
                    <ImagePositionEditor
                      src={imagePreview}
                      value={imagePosition}
                      onChange={setImagePosition}
                      className="aspect-[16/10] w-full sm:mx-auto sm:w-[calc(100%_-_2rem)] sm:max-w-3xl"
                    />
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm text-muted-foreground">Tento výřez uvidí účastníci v přehledu akcí i na detailu.</p>
                      <label
                        className={cn(
                          'shrink-0 text-sm font-semibold text-primary',
                          uploadingImage ? 'opacity-70' : 'cursor-pointer hover:underline',
                        )}
                      >
                        {uploadingImage ? 'Nahrávám…' : 'Změnit fotografii'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleImageChange}
                          disabled={uploadingImage}
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <label className="mt-1.5 flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-border bg-muted cursor-pointer sm:mx-auto sm:w-[calc(100%_-_2rem)] sm:max-w-3xl">
                    <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
                      <ImagePlus className="h-8 w-8" />
                      <span className="text-sm font-medium">{uploadingImage ? 'Nahrávám…' : 'Nahrát fotografii'}</span>
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleImageChange}
                      disabled={uploadingImage}
                    />
                  </label>
                )}
              </div>

              <div>
                <Label htmlFor="title" className="text-base">
                  Název akce *
                </Label>
                <Input
                  id="title"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="h-12 mt-1.5"
                />
              </div>
              <div>
                <Label className="text-base">
                  Kategorie * <span className="font-normal text-muted-foreground">(vyberte jednu nebo víc)</span>
                </Label>
                <div className="flex flex-wrap gap-2 mt-1.5">
                  {categories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleInArray(categoryIds, setCategoryIds, c.id)}
                      className={chipClass(categoryIds.includes(c.id))}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label htmlFor="desc" className="text-base">
                  Popis *
                </Label>
                <Textarea
                  id="desc"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="min-h-32 mt-1.5"
                  placeholder="O čem akce je, pro koho, co si vzít s sebou…"
                />
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="date" className="text-base">
                    Datum {isMultiDay ? 'začátku' : ''} *
                  </Label>
                  <Input
                    id="date"
                    type="date"
                    min={originalEventIsPast ? undefined : today}
                    value={form.date}
                    onChange={(e) => changeStartDate(e.target.value)}
                    className="h-12 mt-1.5"
                  />
                </div>
                <div>
                  <Label htmlFor="time" className="text-base">
                    Čas {isMultiDay ? 'začátku' : ''} *
                  </Label>
                  <Input
                    id="time"
                    type="time"
                    value={form.time}
                    onChange={(e) => setForm({ ...form, time: e.target.value })}
                    className="h-12 mt-1.5"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-sm cursor-pointer">
                <Checkbox checked={isMultiDay} onCheckedChange={(v) => toggleMultiDay(v === true)} className="mt-0.5" />
                <span>Akce trvá víc dní.</span>
              </label>

              {isMultiDay && (
                <div className="grid grid-cols-2 gap-3 -mt-2">
                  <div>
                    <Label htmlFor="endDate" className="text-base">
                      Datum konce *
                    </Label>
                    <Input
                      id="endDate"
                      type="date"
                      min={
                        form.date ? nextDateInputValue(form.date) : originalEventIsPast ? undefined : nextDateInputValue(today)
                      }
                      value={form.endDate}
                      onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                      className="h-12 mt-1.5"
                    />
                  </div>
                  <div>
                    <Label htmlFor="endTime" className="text-base">
                      Čas konce *
                    </Label>
                    <Input
                      id="endTime"
                      type="time"
                      value={form.endTime}
                      onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                      className="h-12 mt-1.5"
                    />
                  </div>
                </div>
              )}

              <div>
                <Label className="text-base">Místo konání *</Label>
                <div className="mt-1.5">
                  <LocationPicker value={location} onChange={setLocation} initialCenter={municipalityCenter} />
                </div>
              </div>

              <div>
                <Label className="text-base">Přístupnost místa</Label>
                <div className="space-y-2 mt-1.5">
                  {ACCESSIBILITY_OPTIONS.map((opt) => (
                    <label key={opt.value} className="flex items-center gap-2.5 text-sm cursor-pointer">
                      <Checkbox
                        checked={accessibilityTags.includes(opt.value)}
                        onCheckedChange={() => toggleInArray(accessibilityTags, setAccessibilityTags, opt.value)}
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <Label htmlFor="cap" className="text-base">
                  Kapacita *
                </Label>
                <Input
                  id="cap"
                  type="number"
                  min="1"
                  max={UNLIMITED_CAPACITY - 1}
                  disabled={unlimitedCapacity}
                  value={unlimitedCapacity ? '' : form.capacity}
                  placeholder={unlimitedCapacity ? 'Neomezená' : undefined}
                  onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                  className="h-12 mt-1.5 disabled:opacity-60"
                />
                <label className="flex items-center gap-2.5 text-sm cursor-pointer mt-2">
                  <Checkbox
                    checked={unlimitedCapacity}
                    onCheckedChange={(v) => {
                      const on = v === true
                      setUnlimitedCapacity(on)
                      // Remember what was typed so unchecking restores it instead of leaving "999999".
                      setForm((f) => ({
                        ...f,
                        capacity: on ? String(UNLIMITED_CAPACITY) : f.capacity === String(UNLIMITED_CAPACITY) ? '10' : f.capacity,
                      }))
                    }}
                  />
                  <span>Neomezená kapacita.</span>
                </label>
                {unlimitedCapacity && (
                  <p className="text-xs text-muted-foreground mt-1.5">
                    U akce bez omezení kapacity se nevyplňuje docházka — po akci jen ohodnotíte dobrovolníky.
                  </p>
                )}
                {smsWithheld && (
                  <p className="text-xs text-warning mt-1.5">
                    U akce pro {SMS_LARGE_EVENT_CAPACITY} a více lidí (i s neomezenou kapacitou) se SMS neposílají — o zrušení
                    dostanou účastníci upozornění pouze e-mailem a v aplikaci.
                  </p>
                )}
              </div>

              <div>
                <Label className="text-base">Přihlašování účastníků</Label>
                <div className="flex gap-2 mt-1.5">
                  {[
                    { v: 'manual' as const, label: 'S potvrzením organizátora' },
                    { v: 'auto' as const, label: 'Bez schvalování' },
                  ].map((opt) => (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => setApprovalMode(opt.v)}
                      className={cn(
                        'flex-1 h-11 rounded-lg text-sm font-semibold border-[1.5px] transition-colors',
                        approvalMode === opt.v
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-card text-foreground border-border hover:border-brand-purple',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label className="text-base">
                  Spolupořadatelé <span className="font-normal text-muted-foreground">(nepovinné)</span>
                </Label>
                <p className="text-sm text-muted-foreground mt-0.5 mb-2">
                  Pozvaná organizace se stane spolupořadatelem, až pozvánku přijme — má na to {CO_ORGANIZING_INVITATION_HOURS}{' '}
                  hodin. Pak má k akci stejná práva jako vy.
                </p>
                <CoOrganizerPicker
                  municipalityId={municipalityId}
                  eventId={initial?.id}
                  value={[...pendingCoOrganizations, ...coOrganizations]}
                  onChange={(value) => setCoOrganizations(value.filter((o) => !pendingIds.includes(o.id)))}
                  excludeIds={initial?.organization ? [initial.organization.id] : []}
                  excludeOwnerId={initial ? undefined : userId}
                  // The event's obec never puts itself on an event (its pořadatel invites it), and once it has
                  // left one it doesn't come back (CoOrganizingRequests). Neighbouring obce stay on offer.
                  excludeObec={runsAsObec || isObecAdmin || Boolean(initial?.obec_left)}
                  pendingIds={pendingIds}
                  // Only the obec admin takes an organization off; an organizer — even their own — leaves only
                  // through a deletion request (Events guardCoOrganizedChanges). The obec itself leaves through
                  // "Ukončit spolupořádání" in the event detail, which asks first. A sent invitation stays
                  // until it's answered or lapses.
                  fixedIds={[
                    ...pendingIds,
                    ...(initial
                      ? initial.co_organizations
                          .filter(
                            (o) =>
                              !(isObecAdmin || (isNeighbourObecAdmin && !runsAsObec)) ||
                              o.type === MUNICIPALITY_ORGANIZATION_TYPE,
                          )
                          .map((o) => o.id)
                      : []),
                  ]}
                />
                {initial &&
                  isObecAdmin &&
                  initial.co_organizations.some(
                    (o) => o.type === MUNICIPALITY_ORGANIZATION_TYPE && o.municipality_id === municipalityId,
                  ) && (
                    <p className="text-sm text-muted-foreground mt-2">
                      Spolupořádání obce ukončíte v detailu akce tlačítkem „Ukončit spolupořádání“ — obec se pak k akci už vrátit
                      nemůže.
                    </p>
                  )}
                {initial && !isObecAdmin && isNeighbourObecAdmin && !runsAsObec && initial.co_organizations.length > 0 && (
                  <p className="text-sm text-muted-foreground mt-2">
                    Za sousední obec můžete z akce odebrat organizace. Obce odebrat nejde — kdo akci pořádat nechce, ukončí
                    spolupořádání v detailu akce.
                  </p>
                )}
                {initial && !isObecAdmin && (!isNeighbourObecAdmin || runsAsObec) && initial.co_organizations.length > 0 && (
                  <p className="text-sm text-muted-foreground mt-2">
                    Spolupořadatele odebrat nejde. Kdo akci pořádat nechce, požádá v detailu akce o její smazání — ostatní ho pak
                    můžou z akce pustit, případně rozhodne obec.
                  </p>
                )}
              </div>

              {volunteeringKept ? (
                <p className="flex items-start gap-2.5 text-sm">
                  <HandHeart className="h-4 w-4 mt-0.5 shrink-0 text-primary" aria-hidden />
                  <span>Dobrovolnická aktivita — přihlásil se už dobrovolník, takže označení zůstává.</span>
                </p>
              ) : (
                <label className={cn('flex items-start gap-2.5 text-sm', volunteeringLocked ? 'opacity-70' : 'cursor-pointer')}>
                  <Checkbox
                    checked={isVolunteering}
                    disabled={volunteeringLocked}
                    onCheckedChange={(v) => setIsVolunteering(v === true)}
                    className="mt-0.5"
                  />
                  <span>
                    {volunteering === 'set'
                      ? 'Tohle je dobrovolnická aktivita.'
                      : volunteering === 'no-pool'
                        ? volunteeringLocked
                          ? 'Dobrovolníky může hledat jen organizátor s přístupem k poolu dobrovolníků — požádejte o něj obec v sekci Organizace.'
                          : 'Dobrovolnická aktivita — k poolu dobrovolníků už přístup nemáte, příznak můžete jen odebrat.'
                        : isVolunteering
                          ? 'Dobrovolnická aktivita — příznak spravuje ten, kdo akci založil.'
                          : 'Příznak Dobrovolnictví může přidat jen ten, kdo akci založil.'}
                  </span>
                </label>
              )}

              <label className="flex items-start gap-2.5 text-sm cursor-pointer">
                <Checkbox checked={isPaid} onCheckedChange={(v) => setIsPaid(v === true)} className="mt-0.5" />
                <span>Placená akce.</span>
              </label>

              {isPaid && (
                <div>
                  <Label htmlFor="price" className="text-base">
                    Cena (Kč) *
                  </Label>
                  <Input
                    id="price"
                    type="number"
                    min="0"
                    value={form.priceCzk}
                    onChange={(e) => setForm({ ...form, priceCzk: e.target.value })}
                    className="h-12 mt-1.5"
                  />
                  <p className="text-sm text-muted-foreground mt-1.5">
                    Platbu si s účastníky domlouváte sami mimo aplikaci — Lonvita platby nezpracovává.
                  </p>
                </div>
              )}
            </>
          )}

          {step === 3 && (
            <>
              <dl className="divide-y divide-border rounded-2xl border border-border">
                {[
                  { label: 'Název', value: form.title || '—', step: 0 },
                  { label: 'Kategorie', value: selectedCategories.map((c) => c.name).join(', ') || '—', step: 0 },
                  {
                    label: 'Kdy',
                    value:
                      form.date && form.time
                        ? formatPragueEventWhen(
                            pragueWallTimeToDate(form.date, form.time).toISOString(),
                            isMultiDay && form.endDate && form.endTime
                              ? pragueWallTimeToDate(form.endDate, form.endTime).toISOString()
                              : null,
                          )
                        : '—',
                    step: 1,
                  },
                  { label: 'Kde', value: location?.label || '—', step: 1 },
                  {
                    label: 'Kapacita',
                    value: unlimitedCapacity ? 'Neomezená' : `${form.capacity} míst`,
                    step: 2,
                  },
                  {
                    label: 'Přihlašování',
                    value: approvalMode === 'auto' ? 'Bez schvalování' : 'S potvrzením organizátora',
                    step: 2,
                  },
                  {
                    label: 'Cena',
                    value: isPaid ? (form.priceCzk ? `${form.priceCzk} Kč` : 'Placená') : 'Zdarma',
                    step: 2,
                  },
                ].map((row) => (
                  <div key={row.label} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{row.label}</dt>
                      <dd className="mt-0.5 break-words font-semibold first-letter:uppercase">{row.value}</dd>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-11 shrink-0 rounded-full text-accent-ink"
                      onClick={() => showStep(row.step)}
                    >
                      Upravit<span className="sr-only"> – {row.label}</span>
                    </Button>
                  </div>
                ))}
              </dl>
              {/* Phones and tablets have no side column — the preview sits here, before saving. */}
              <div className={cn(sidePreview && 'lg:hidden')}>{preview}</div>
              <Button type="submit" disabled={submitting || uploadingImage} className="w-full h-14 text-base font-semibold">
                {submitLabel}
              </Button>
              {draftLabel && (
                <div className="space-y-1.5">
                  <Button
                    type="submit"
                    name="draft"
                    variant="outline"
                    disabled={submitting || uploadingImage}
                    className="w-full h-12 text-base font-semibold"
                  >
                    {draftLabel}
                  </Button>
                  <p className="text-center text-sm text-muted-foreground">
                    Koncept vidíte jen vy. Přihlášky a pozvánky se otevřou až po zveřejnění.
                  </p>
                </div>
              )}{' '}
            </>
          )}
        </section>

        {/* Back / next — the last step has its own submit buttons above. */}
        {step < lastStep && (
          <div className="flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-12 rounded-full px-5 gap-2"
              onClick={() => showStep(step - 1)}
              disabled={step === 0}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> Zpět
            </Button>
            <Button
              type="button"
              className="h-12 rounded-full px-6 gap-2 text-base font-semibold"
              onClick={() => goTo(step + 1)}
              disabled={uploadingImage}
            >
              Pokračovat: {STEPS[step + 1].title} <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        )}
        {step === lastStep && (
          <Button type="button" variant="ghost" className="h-11 rounded-full gap-2" onClick={() => showStep(step - 1)}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Zpět
          </Button>
        )}
      </div>

      {sidePreview && <aside className="hidden lg:block lg:sticky lg:top-[calc(var(--top-bar-h,0px)+1rem)]">{preview}</aside>}
    </form>
  )
}
