'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  listMunicipalitiesForSuperAdmin,
  createMunicipality,
  updateMunicipality,
  deleteMunicipality,
  createUserAsSuperAdmin,
  listAllUsersForSuperAdmin,
  updateUserAsSuperAdmin,
  deleteUserAsSuperAdmin,
  listAllEventsForSuperAdmin,
  grantCommunityRole,
  revokeCommunityRole,
  setVolunteerAccessAsSuperAdmin,
  getAllOrganizerRequestsForSuperAdmin,
  getMunicipalityComparison,
  listOrganizationsForSuperAdmin,
  MunicipalityRow,
  PlatformUserRow,
  SuperAdminEventRow,
  SuperAdminOrganizerRequestRow,
  MunicipalityComparisonRow,
  SuperAdminOrganizationRow,
} from '@/integrations/payload/superadmin-queries'
import {
  decideCoOrganizingRequest,
  decideOrganizerRequest,
  getCoOrganizingRequestsForAdmin,
  getPlatformReviewComplaints,
  type CoOrganizingRequestAdminRow,
  type ReviewComplaintAdminRow,
} from '@/integrations/payload/admin-queries'
import { ReviewComplaintCard } from '@/components/admin/ReviewComplaintCard'
import { getEventCategories, createEvent, listMunicipalities } from '@/integrations/payload/queries'
import type { MunicipalityMapPoint } from '@/components/map/MunicipalitiesMap'
import { PayloadApiError, post } from '@/integrations/payload/client'
import { useAuth } from '@/contexts/AuthContext'
import { SignOutButton } from '@/components/SignOutButton'
import { RequireAuth, RequireRole } from '@/components/RequireAuth'
import { PageHeader } from '@/components/PageHeader'
import { Loading } from '@/components/Loading'
import { CancelEventButton } from '@/components/CancelEventButton'
import {
  CoOrganizingRequestCard,
  OrganizerRequestReason,
  OrganizerRequestDecisionButtons,
  organizerDecisionToast,
  type OrganizerDecision,
  RequestsTable,
} from '@/components/admin/RequestsTable'
import { OrganizationsTab } from '@/components/admin/OrganizationsTab'
import { ImportAdminTab } from '@/components/admin/ImportAdminTab'
import { MicroregionsTab } from '@/components/admin/MicroregionsTab'
import { EventForm, EventFormValues } from '@/components/EventForm'
import { sendFollowUpRequests } from '@/lib/eventFollowUpRequests'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { ConfirmDeleteButton } from '@/components/ConfirmDeleteButton'
import { ForceDeleteButton } from '@/components/admin/ForceDeleteButton'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Building2,
  Users as UsersIcon,
  CalendarPlus,
  Shield,
  X,
  UserPlus,
  LogOut,
  MapPin,
  Pencil,
  ClipboardList,
  Handshake,
  BarChart3,
  Store,
  ShieldAlert,
  Flag,
  Download,
  Map as MapIcon,
  Wallet,
  MapPinned,
  HandHeart,
} from 'lucide-react'
import { pct } from '@/lib/report'
import { toast } from 'sonner'
import type { CategoryRow } from '@/lib/analytics'
import { LocationPicker } from '@/components/map/LocationPickerClient'
import type { PickedLocation } from '@/components/map/LocationPicker'
import { MunicipalitiesMap } from '@/components/map/MunicipalitiesMapClient'
import { formatEventDateTime, toDateInputValue, APP_TIME_ZONE } from '@/lib/date'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { INVALID_PHONE_MESSAGE, isValidPhone } from '@/lib/phone'

const CZECHIA_CENTER: [number, number] = [49.8175, 15.473]

const ROLE_LABEL: Record<string, string> = {
  municipality_admin: 'Admin obce',
  organizer: 'Organizátor',
  prescriber: 'Prescriber',
}

/** Radix Select has no empty-string value, so "bez obce" needs a sentinel of its own. */
const NO_MUNICIPALITY = 'none'

/** Roles that make someone a legitimate pořadatel in an obec — the same pair Events' own
 * `requireOrganizerRole` hook checks server-side. */
const ORGANIZER_ROLES = ['municipality_admin', 'organizer'] as const

type Gender = 'zena' | 'muz' | 'jine' | 'neuvedeno'

const GENDER_OPTIONS: { value: Gender; label: string }[] = [
  { value: 'zena', label: 'Žena' },
  { value: 'muz', label: 'Muž' },
  { value: 'jine', label: 'Jiné' },
  { value: 'neuvedeno', label: 'Neuvedeno' },
]

const chipClass = (active: boolean) =>
  cn(
    'px-3 py-2 rounded-full text-sm font-semibold border-[1.5px] transition-colors',
    active
      ? 'bg-primary text-primary-foreground border-primary'
      : 'bg-card text-foreground border-border hover:border-brand-purple',
  )

const SUPERADMIN_TABS = [
  'municipalities',
  'microregions',
  'users',
  'events',
  'roles',
  'organizations',
  'import',
  'requests',
]

function SuperAdminContent() {
  // A notification can open a section straight away — "?tab=requests" for an obec without an admin.
  const tabParam = useSearchParams().get('tab')
  const [tab, setTab] = useState(
    tabParam && SUPERADMIN_TABS.includes(tabParam) ? tabParam : 'municipalities',
  )
  useEffect(() => {
    if (tabParam && SUPERADMIN_TABS.includes(tabParam)) setTab(tabParam)
  }, [tabParam])
  const [municipalities, setMunicipalities] = useState<MunicipalityRow[]>([])
  const [mapPoints, setMapPoints] = useState<MunicipalityMapPoint[]>([])
  const [users, setUsers] = useState<PlatformUserRow[]>([])
  const [categories, setCategories] = useState<CategoryRow[]>([])
  const [events, setEvents] = useState<SuperAdminEventRow[]>([])
  const [organizations, setOrganizations] = useState<SuperAdminOrganizationRow[]>([])
  const [orgRequests, setOrgRequests] = useState<SuperAdminOrganizerRequestRow[]>([])
  const [coOrgRequests, setCoOrgRequests] = useState<CoOrganizingRequestAdminRow[]>([])
  // Complaints about reviews the obec itself is a party to — the platform admin decides them.
  const [platformComplaints, setPlatformComplaints] = useState<ReviewComplaintAdminRow[]>([])
  const [requestBusyId, setRequestBusyId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  // Obce tab — list vs. side-by-side comparison view
  const [muniView, setMuniView] = useState<'list' | 'comparison'>('list')
  const [comparison, setComparison] = useState<MunicipalityComparisonRow[] | null>(null)
  const [loadingComparison, setLoadingComparison] = useState(false)

  // Obce tab — new municipality form
  const [muniName, setMuniName] = useState('')
  const [muniDescription, setMuniDescription] = useState('')
  const [muniLocation, setMuniLocation] = useState<PickedLocation | null>(null)
  const [creatingMuni, setCreatingMuni] = useState(false)

  // Obce tab — edit existing municipality (inline, one at a time)
  const [editingMuniId, setEditingMuniId] = useState<string | null>(null)
  const [editMuniName, setEditMuniName] = useState('')
  const [editMuniDescription, setEditMuniDescription] = useState('')
  const [editMuniLocation, setEditMuniLocation] = useState<PickedLocation | null>(null)
  const [savingMuni, setSavingMuni] = useState(false)

  // Uživatelé tab — new user form: the same data a self-signup gives across registration
  // (/auth: home obec on the map or "bez obce") and onboarding (date of birth, gender, interests, phone).
  const [newFullName, setNewFullName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newUserMuniId, setNewUserMuniId] = useState('')
  const [newNoMunicipality, setNewNoMunicipality] = useState(false)
  const [newDob, setNewDob] = useState('')
  const [newGender, setNewGender] = useState<Gender>('neuvedeno')
  const [newPhone, setNewPhone] = useState('')
  const [newInterests, setNewInterests] = useState<string[]>([])
  const [creatingUser, setCreatingUser] = useState(false)

  // Uživatelé tab — edit an existing account (the pencil next to the bin). Profile data only:
  // the platform role isn't editable anywhere anymore (Users.role field access), the e-mail is
  // what Google sign-ins are matched on, and obec roles live in the Role tab.
  const [editUser, setEditUser] = useState<PlatformUserRow | null>(null)
  const [editFullName, setEditFullName] = useState('')
  const [editUserMuniId, setEditUserMuniId] = useState('')
  const [editDob, setEditDob] = useState('')
  const [editGender, setEditGender] = useState<Gender>('neuvedeno')
  const [editPhone, setEditPhone] = useState('')
  const [editInterests, setEditInterests] = useState<string[]>([])
  const [savingUser, setSavingUser] = useState(false)

  // Role tab — revoking someone's last obec role deletes the account with it, so that one
  // needs its own confirm (the other revokes are a single click, as before).
  const [lastRoleRevoke, setLastRoleRevoke] = useState<PlatformUserRow | null>(null)
  // Any other role — still asked about first, nothing goes until confirmed.
  const [roleRevoke, setRoleRevoke] = useState<{
    userRoleId: string
    who: string
    what: string
  } | null>(null)
  const [deletingLastRole, setDeletingLastRole] = useState(false)

  // Akce tab — new event form. Superadmin picks obec + pořadatel first (an organizer/admin's
  // own /vytvorit derives these from their own roles instead), then gets the exact same
  // EventForm every organizer/admin uses (brief §2 "flow ... musí kopírovat" — 1:1, not a
  // separate hand-rolled form).
  const [evMuniId, setEvMuniId] = useState('')
  const [evOrganizerId, setEvOrganizerId] = useState('')
  // Bumped after each successful create to remount EventForm with a clean slate — it owns its
  // own internal state, so there's nothing here to reset otherwise.
  const [eventFormKey, setEventFormKey] = useState(0)

  // Role tab — grant form
  const [grantUserId, setGrantUserId] = useState('')
  const [grantMuniId, setGrantMuniId] = useState('')
  const [granting, setGranting] = useState(false)

  const load = async () => {
    setLoading(true)
    // "Porovnání" used to be fetched once and cached forever, so every event/user/role mutation
    // made elsewhere in the panel silently went stale there until a full page reload (brief §3
    // "prubezne propisovani do porovnani"). load() is the one function every mutation handler
    // below already calls, so folding the comparison refetch in here — whenever that view is the
    // one on screen — keeps it live without threading a refetch through each handler individually.
    const wantsComparison = muniView === 'comparison'
    const [munis, points, us, cats, evs, orgs, orgReqs, coOrgReqs, complaints, comp] =
      await Promise.all([
        listMunicipalitiesForSuperAdmin(),
        listMunicipalities({ fresh: true }),
        listAllUsersForSuperAdmin(),
        getEventCategories({ fresh: true }),
        listAllEventsForSuperAdmin(),
        listOrganizationsForSuperAdmin(),
        getAllOrganizerRequestsForSuperAdmin(),
        getCoOrganizingRequestsForAdmin(),
        getPlatformReviewComplaints().catch(() => [] as ReviewComplaintAdminRow[]),
        wantsComparison ? getMunicipalityComparison() : Promise.resolve(null),
      ])
    setMunicipalities(munis)
    setMapPoints(points)
    setUsers(us)
    setCategories(cats)
    setEvents(evs)
    setOrganizations(orgs)
    setOrgRequests(orgReqs)
    setCoOrgRequests(coOrgReqs)
    setPlatformComplaints(complaints)
    if (wantsComparison) setComparison(comp)
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const handleCreateMunicipality = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!muniName.trim()) {
      toast.error('Zadejte název obce.')
      return
    }
    if (!muniLocation) {
      toast.error('Vyberte polohu obce na mapě.')
      return
    }
    setCreatingMuni(true)
    try {
      await createMunicipality({
        name: muniName.trim(),
        description: muniDescription.trim() || undefined,
        lat: muniLocation.lat,
        lng: muniLocation.lng,
      })
      toast.success('Obec vytvořena.')
      setMuniName('')
      setMuniDescription('')
      setMuniLocation(null)
      load()
    } catch {
      toast.error('Nepodařilo se vytvořit obec.')
    } finally {
      setCreatingMuni(false)
    }
  }

  const startEditMuni = (m: MunicipalityRow) => {
    setEditingMuniId(m.id)
    setEditMuniName(m.name)
    setEditMuniDescription(m.description ?? '')
    const point = mapPoints.find((p) => p.id === m.id)
    setEditMuniLocation(point ? { lat: point.lat, lng: point.lng, label: point.name } : null)
  }

  const cancelEditMuni = () => setEditingMuniId(null)

  const handleSaveMuni = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingMuniId || !editMuniName.trim() || !editMuniLocation) return
    setSavingMuni(true)
    try {
      await updateMunicipality(editingMuniId, {
        name: editMuniName.trim(),
        description: editMuniDescription.trim() || undefined,
        lat: editMuniLocation.lat,
        lng: editMuniLocation.lng,
      })
      toast.success('Obec upravena.')
      setEditingMuniId(null)
      load()
    } catch (error) {
      toast.error(error instanceof PayloadApiError ? error.message : 'Nepodařilo se uložit obec.')
    } finally {
      setSavingMuni(false)
    }
  }

  const handleDeleteMuni = async (id: string) => {
    await deleteMunicipality(id)
    toast.success('Obec smazána.')
    load()
  }

  const startEditUser = (u: PlatformUserRow) => {
    setEditUser(u)
    setEditFullName(u.fullName ?? '')
    setEditUserMuniId(u.homeMunicipalityId ?? '')
    setEditDob(u.dateOfBirth ?? '')
    setEditGender(u.gender)
    setEditPhone(u.phone ?? '')
    setEditInterests(u.interestIds)
  }

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editUser?.profileId) return
    if (!editFullName.trim()) {
      toast.error('Zadejte celé jméno.')
      return
    }
    if (editPhone.trim() && !isValidPhone(editPhone)) {
      toast.error(INVALID_PHONE_MESSAGE)
      return
    }
    setSavingUser(true)
    try {
      await updateUserAsSuperAdmin(editUser.profileId, {
        fullName: editFullName.trim(),
        municipalityId: editUserMuniId || null,
        dateOfBirth: editDob || null,
        gender: editGender,
        phone: editPhone.trim() || null,
        interestIds: editInterests,
      })
      toast.success('Uživatel upraven.')
      setEditUser(null)
      load()
    } catch (error) {
      toast.error(
        error instanceof PayloadApiError ? error.message : 'Nepodařilo se uložit uživatele.',
      )
    } finally {
      setSavingUser(false)
    }
  }

  const handleDeleteUser = async (id: string) => {
    await deleteUserAsSuperAdmin(id)
    toast.success('Uživatel smazán.')
    load()
  }

  const resetNewUserForm = () => {
    setNewFullName('')
    setNewEmail('')
    setNewPassword('')
    setNewUserMuniId('')
    setNewNoMunicipality(false)
    setNewDob('')
    setNewGender('neuvedeno')
    setNewPhone('')
    setNewInterests([])
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newFullName.trim() || !newEmail.trim() || !newPassword) {
      toast.error('Vyplňte jméno, e-mail a heslo.')
      return
    }
    if (newPassword.length < 8) {
      toast.error('Heslo musí mít alespoň 8 znaků.')
      return
    }
    if (!newUserMuniId && !newNoMunicipality) {
      toast.error('Vyberte obec na mapě, nebo zaškrtněte „bez obce“.')
      return
    }
    if (newPhone.trim() && !isValidPhone(newPhone)) {
      toast.error(INVALID_PHONE_MESSAGE)
      return
    }
    setCreatingUser(true)
    try {
      await createUserAsSuperAdmin({
        email: newEmail.trim(),
        password: newPassword,
        fullName: newFullName.trim(),
        municipalityId: newNoMunicipality ? null : newUserMuniId,
        dateOfBirth: newDob || null,
        gender: newGender,
        phone: newPhone.trim() || null,
        interestIds: newInterests,
      })
      toast.success(
        newDob && newPhone.trim()
          ? 'Uživatel vytvořen.'
          : 'Uživatel vytvořen. Chybějící údaje (datum narození, telefon) doplní při prvním přihlášení.',
      )
      resetNewUserForm()
      load()
    } catch (error) {
      // E.g. the phone number already belongs to another account — the server says which.
      toast.error(
        error instanceof PayloadApiError && error.status < 500
          ? error.message
          : 'Nepodařilo se vytvořit uživatele — e-mail už možná existuje.',
      )
    } finally {
      setCreatingUser(false)
    }
  }

  // Same call shape as /vytvorit's handleSubmit — the only difference is organizer + obec come
  // from the pickers above instead of the logged-in user's own roles.
  const handleCreateEvent = async (values: EventFormValues) => {
    try {
      const created = await createEvent({
        title: values.title,
        description: values.description,
        dateTimeIso: values.dateTimeIso,
        endDateTimeIso: values.endDateTimeIso ?? undefined,
        locationText: values.location.label,
        lat: values.location.lat,
        lng: values.location.lng,
        accessibilityTags: values.accessibilityTags,
        capacity: values.capacity,
        registrationApprovalMode: values.registrationApprovalMode,
        organizerUserId: evOrganizerId,
        municipalityId: evMuniId,
        categoryIds: values.categoryIds,
        imageId: values.imageId ?? undefined,
        imagePositionX: values.imagePosition.x,
        imagePositionY: values.imagePosition.y,
        isVolunteering: values.isVolunteering,
        isPaid: values.isPaid,
        priceCents: values.priceCents ?? undefined,
      })
      // Spolupořadatelé join only once they accept — even an event the superadmin creates.
      const sent = await sendFollowUpRequests(created.id, values.inviteOrganizationIds)
      toast.success(sent ? `Akce vytvořena, ${sent}.` : 'Akce vytvořena.')
      setEventFormKey((k) => k + 1)
      await load()
    } catch (error) {
      toast.error(
        error instanceof PayloadApiError && error.status === 400
          ? error.message
          : 'Nepodařilo se vytvořit akci.',
      )
    }
  }

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!grantUserId || !grantMuniId) {
      toast.error('Vyberte uživatele a obec.')
      return
    }
    setGranting(true)
    try {
      await grantCommunityRole(grantUserId, grantMuniId, 'municipality_admin')
      toast.success('Role přidána.')
      setGrantUserId('')
      setGrantMuniId('')
      load()
    } catch {
      toast.error('Nepodařilo se přidat roli — uživatel ji už možná má.')
    } finally {
      setGranting(false)
    }
  }

  const [volunteerAccessBusyId, setVolunteerAccessBusyId] = useState<string | null>(null)
  const handleVolunteerAccess = async (userRoleId: string, volunteerAccess: boolean) => {
    setVolunteerAccessBusyId(userRoleId)
    try {
      await setVolunteerAccessAsSuperAdmin(userRoleId, volunteerAccess)
      toast.success(volunteerAccess ? 'Přístup k dobrovolníkům povolen.' : 'Přístup k dobrovolníkům odebrán.')
      await load()
    } catch (error) {
      toast.error(
        error instanceof PayloadApiError && error.status < 500 ? error.message : 'Nepodařilo se změnit přístup.',
      )
    } finally {
      setVolunteerAccessBusyId(null)
    }
  }

  const handleRevoke = async (userRoleId: string) => {
    try {
      await revokeCommunityRole(userRoleId)
      toast.success('Role odebrána.')
      load()
    } catch (error) {
      // E.g. the obec's only admin — the server says what to do about it.
      toast.error(
        error instanceof PayloadApiError && error.status < 500
          ? error.message
          : 'Nepodařilo se odebrat roli.',
      )
    }
  }

  /** "Odebrat i tak" — past every guard (running events, the obec's last admin) and without the
   * notification: the superadmin's force delete (api/superadmin/force-delete). */
  const handleForceRevoke = async (userRoleId: string) => {
    try {
      await post('/superadmin/force-delete', { collection: 'user-roles', id: userRoleId })
      toast.success('Role odebrána.')
      load()
    } catch (error) {
      toast.error(
        error instanceof PayloadApiError && error.status < 500 ? error.message : 'Nepodařilo se odebrat roli.',
      )
    }
  }

  /** Taking away someone's only remaining obec role leaves an account that belongs nowhere, so
   * it goes with the role. Deleting the account is enough on its own — the anonymization takes
   * every role with it in the same transaction, so there's no window where the role is gone but
   * the account isn't. */
  const handleDeleteWithLastRole = async () => {
    if (!lastRoleRevoke) return
    setDeletingLastRole(true)
    try {
      await deleteUserAsSuperAdmin(lastRoleRevoke.id)
      toast.success('Poslední role odebrána — účet smazán.')
      setLastRoleRevoke(null)
      load()
    } catch (error) {
      toast.error(
        error instanceof PayloadApiError ? error.message : 'Uživatele se nepodařilo smazat.',
      )
    } finally {
      setDeletingLastRole(false)
    }
  }

  const handleShowComparison = async () => {
    setMuniView('comparison')
    // Always refetch — load() only refreshes this while the view is already open (see load()'s
    // comment), so switching into it needs its own fetch too. No caching: this is a superadmin
    // ops panel, not a hot path, and stale numbers here are exactly the bug being fixed.
    setLoadingComparison(true)
    try {
      setComparison(await getMunicipalityComparison())
    } catch {
      toast.error('Nepodařilo se načíst porovnání obcí.')
    } finally {
      setLoadingComparison(false)
    }
  }

  const handleOrganizerRequestDecision = async (request: SuperAdminOrganizerRequestRow, decision: OrganizerDecision) => {
    setRequestBusyId(request.id)
    try {
      await decideOrganizerRequest(request.id, decision !== 'reject', decision === 'approve-all')
      toast.success(organizerDecisionToast(request, decision))
      await load()
    } catch (error) {
      toast.error(error instanceof PayloadApiError && error.status < 500 ? error.message : 'Nepodařilo se vyřídit žádost.')
    } finally {
      setRequestBusyId(null)
    }
  }

  const handleCoOrganizingRequestDecision = async (id: string, approve: boolean) => {
    setRequestBusyId(id)
    try {
      await decideCoOrganizingRequest(id, approve)
      toast.success(approve ? 'Obec teď akci spolupořádá.' : 'Žádost zamítnuta.')
    } catch (error) {
      toast.error(
        error instanceof PayloadApiError && error.status < 500
          ? error.message
          : 'Nepodařilo se vyřídit žádost.',
      )
    } finally {
      setRequestBusyId(null)
      await load()
    }
  }

  const pendingRequestCount = orgRequests.length + coOrgRequests.length + platformComplaints.length
  // Nobody there decides complaints, escalated deletions or invitations to the obec — the platform does.
  const obceWithoutAdmin = municipalities.filter((m) => m.has_admin === false)

  const logoutAction = (
    <SignOutButton>
      <Button variant="ghost" size="sm" className="gap-2">
        <LogOut className="h-4 w-4" />
        Odhlásit
      </Button>
    </SignOutButton>
  )

  if (loading)
    return (
      <>
        <PageHeader title="Superadmin" right={logoutAction} />
        <Loading />
      </>
    )

  const newUserMuniName = mapPoints.find((m) => m.id === newUserMuniId)?.name
  const evMuniPoint = mapPoints.find((m) => m.id === evMuniId)
  const evMuniCenter: [number, number] = evMuniPoint
    ? [evMuniPoint.lat, evMuniPoint.lng]
    : CZECHIA_CENTER
  // Only people who already organize in the chosen obec. A superadmin used to be able to file
  // an obec's event under any účastník at all; now the role comes first (Events' own
  // `requireOrganizerRole` hook enforces the same thing server-side).
  const evOrganizerOptions = evMuniId
    ? users.filter((u) =>
        u.communityRoles.some(
          (r) =>
            r.municipalityId === evMuniId &&
            ORGANIZER_ROLES.includes(r.role as (typeof ORGANIZER_ROLES)[number]),
        ),
      )
    : []
  // The obec's admin founds the event as the obec itself — then it can't co-organize it too.
  const evRunsAsObec = Boolean(
    users
      .find((u) => u.id === evOrganizerId)
      ?.communityRoles.some(
        (r) => r.role === 'municipality_admin' && r.municipalityId === evMuniId,
      ),
  )

  return (
    <div className="animate-fade-in">
      <PageHeader title="Superadmin" right={logoutAction} />
      {/* Wider on large screens so the municipality/location maps in these forms get room too. */}
      <div className="px-4 py-5 max-w-2xl lg:max-w-4xl xl:max-w-5xl mx-auto space-y-4">
        <Tabs value={tab} onValueChange={setTab}>
          {/* Two rows of four below sm — eight in one row don't fit a phone. */}
          <TabsList className="w-full h-auto grid grid-cols-4 gap-1 rounded-3xl sm:grid-cols-8 sm:rounded-full">
            <TabsTrigger value="municipalities" className="flex-col gap-0.5 px-1 text-2xs">
              <Building2 className="h-4 w-4" /> Obce
            </TabsTrigger>
            <TabsTrigger value="microregions" className="flex-col gap-0.5 px-1 text-2xs">
              <MapIcon className="h-4 w-4" /> Regiony
            </TabsTrigger>
            <TabsTrigger value="users" className="flex-col gap-0.5 px-1 text-2xs">
              <UsersIcon className="h-4 w-4" /> Uživatelé
            </TabsTrigger>
            <TabsTrigger value="events" className="flex-col gap-0.5 px-1 text-2xs">
              <CalendarPlus className="h-4 w-4" /> Akce
            </TabsTrigger>
            <TabsTrigger value="roles" className="flex-col gap-0.5 px-1 text-2xs">
              <Shield className="h-4 w-4" /> Role
            </TabsTrigger>
            <TabsTrigger value="organizations" className="flex-col gap-0.5 px-1 text-2xs">
              <Store className="h-4 w-4" /> Organizace
            </TabsTrigger>
            <TabsTrigger value="import" className="flex-col gap-0.5 px-1 text-2xs">
              <Download className="h-4 w-4" /> Import
            </TabsTrigger>
            <TabsTrigger value="requests" className="relative flex-col gap-0.5 px-1 text-2xs">
              <ClipboardList className="h-4 w-4" /> Žádosti
              {pendingRequestCount > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 min-w-4 px-1 text-3xs absolute top-0 right-1"
                >
                  {pendingRequestCount}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {/* --- Obce ------------------------------------------------------------------ */}
          <TabsContent value="municipalities" className="pt-4 space-y-4">
            <Link
              href="/superadmin/fakturace"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'w-full h-auto min-h-11 justify-start gap-2 whitespace-normal py-2 text-left',
              )}
            >
              <Wallet className="h-4 w-4" /> Balíčky a fakturace — ceník, přehled obcí, CSV
            </Link>
            <Link
              href="/superadmin/compliance"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'w-full h-auto min-h-11 justify-start gap-2 whitespace-normal py-2 text-left',
              )}
            >
              <Wallet className="h-4 w-4" /> Compliance — audit log, registr předpisů, lhůty uchování
            </Link>
            <Link
              href="/superadmin/zdroje"
              className={cn(
                buttonVariants({ variant: 'outline' }),
                'w-full h-auto min-h-11 justify-start gap-2 whitespace-normal py-2 text-left',
              )}
            >
              <Download className="h-4 w-4" /> Zdroje akcí — co se nedaří načíst a proč
            </Link>
            <Card>
              <CardContent className="p-4 space-y-3">
                <div className="eyebrow">
                  <Building2 className="h-3 w-3" /> Nová obec
                </div>
                <form onSubmit={handleCreateMunicipality} className="space-y-3">
                  <div>
                    <Label htmlFor="muni-name">Název obce *</Label>
                    <Input
                      id="muni-name"
                      value={muniName}
                      onChange={(e) => setMuniName(e.target.value)}
                      className="h-11 mt-1.5"
                    />
                  </div>
                  <div>
                    <Label htmlFor="muni-desc">Popis</Label>
                    <Textarea
                      id="muni-desc"
                      value={muniDescription}
                      onChange={(e) => setMuniDescription(e.target.value)}
                      className="mt-1.5"
                    />
                  </div>
                  <div>
                    <Label>Poloha na mapě *</Label>
                    <p className="text-xs text-muted-foreground mt-1">
                      Šedé tečky jsou už založené obce — vyberte místo mimo ně.
                    </p>
                    <div className="mt-1.5">
                      <LocationPicker
                        value={muniLocation}
                        onChange={setMuniLocation}
                        initialCenter={CZECHIA_CENTER}
                        existingPoints={mapPoints}
                      />
                    </div>
                  </div>
                  <Button type="submit" disabled={creatingMuni} className="w-full h-11">
                    Vytvořit obec
                  </Button>
                </form>
              </CardContent>
            </Card>

            <div className="flex gap-1 bg-muted rounded-lg p-1 max-w-xs">
              <button
                onClick={() => setMuniView('list')}
                className={`flex-1 h-9 rounded-md text-sm font-semibold transition-colors ${
                  muniView === 'list'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Seznam
              </button>
              <button
                onClick={handleShowComparison}
                className={`flex-1 h-9 rounded-md text-sm font-semibold transition-colors ${
                  muniView === 'comparison'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Porovnání
              </button>
            </div>

            {muniView === 'comparison' ? (
              loadingComparison || comparison === null ? (
                <p className="text-center text-muted-foreground py-8">Načítám…</p>
              ) : comparison.length === 0 ? (
                <p className="text-center text-muted-foreground py-8">Žádné obce k porovnání.</p>
              ) : (
                <Card>
                  <CardContent className="p-0 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 text-left">
                        <tr>
                          <th className="p-3 font-semibold sticky left-0 bg-muted/50">Obec</th>
                          <th className="p-3 font-semibold text-right">Akcí (90 dní)</th>
                          <th className="p-3 font-semibold text-right">Účastníků</th>
                          <th className="p-3 font-semibold text-right">Naplněnost</th>
                          <th className="p-3 font-semibold text-right">Organizátorů</th>
                          <th className="p-3 font-semibold text-right">Datavita</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparison
                          .slice()
                          // Datavita first; without it (too little data, typical early on) the busier obec
                          // still goes first rather than wherever the list happened to put it.
                          .sort(
                            (a, b) =>
                              (b.metrics.datavita.current ?? -1) -
                                (a.metrics.datavita.current ?? -1) ||
                              b.metrics.current.eventsCount - a.metrics.current.eventsCount ||
                              b.metrics.current.participantsUnique -
                                a.metrics.current.participantsUnique,
                          )
                          .map((c) => (
                            <tr key={c.municipality_id} className="border-t border-border">
                              <td className="p-3 font-medium whitespace-nowrap sticky left-0 bg-background">
                                {c.municipality_name}
                              </td>
                              <td className="p-3 text-right tabular-nums">
                                {c.metrics.current.eventsCount}
                              </td>
                              <td className="p-3 text-right tabular-nums">
                                {c.metrics.current.participantsUnique}
                              </td>
                              <td className="p-3 text-right tabular-nums">
                                {pct(c.metrics.current.avgFillRate)}
                              </td>
                              <td className="p-3 text-right tabular-nums">
                                {c.metrics.current.activeOrganizers}
                              </td>
                              <td className="p-3 text-right tabular-nums font-bold">
                                {c.metrics.datavita.current ?? '—'}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </CardContent>
                </Card>
              )
            ) : (
              <div className="space-y-2">
                {municipalities.map((m) =>
                  editingMuniId === m.id ? (
                    <Card key={m.id}>
                      <CardContent className="p-4">
                        <form onSubmit={handleSaveMuni} className="space-y-3">
                          <div>
                            <Label htmlFor="edit-muni-name">Název obce *</Label>
                            <Input
                              id="edit-muni-name"
                              value={editMuniName}
                              onChange={(e) => setEditMuniName(e.target.value)}
                              className="h-11 mt-1.5"
                            />
                          </div>
                          <div>
                            <Label htmlFor="edit-muni-desc">Popis</Label>
                            <Textarea
                              id="edit-muni-desc"
                              value={editMuniDescription}
                              onChange={(e) => setEditMuniDescription(e.target.value)}
                              className="mt-1.5"
                            />
                          </div>
                          <div>
                            <Label>Poloha na mapě *</Label>
                            <div className="mt-1.5">
                              <LocationPicker
                                value={editMuniLocation}
                                onChange={setEditMuniLocation}
                                initialCenter={CZECHIA_CENTER}
                                existingPoints={mapPoints.filter((p) => p.id !== m.id)}
                              />
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <Button type="submit" disabled={savingMuni} className="flex-1 h-11">
                              Uložit
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={cancelEditMuni}
                              className="flex-1 h-11"
                            >
                              Zrušit
                            </Button>
                          </div>
                        </form>
                      </CardContent>
                    </Card>
                  ) : (
                    <Card key={m.id}>
                      <CardContent className="p-4 flex flex-wrap items-center gap-2.5">
                        <div className="min-w-0 flex-1 basis-full sm:basis-0">
                          <p className="font-bold truncate">{m.name}</p>
                          {m.description && (
                            <p className="text-sm text-muted-foreground mt-0.5 truncate">
                              {m.description}
                            </p>
                          )}
                        </div>
                        <div className="ml-auto flex items-center gap-1">
                          <Link
                            href={`/superadmin/obce/${m.id}`}
                            className={buttonVariants({
                              variant: 'ghost',
                              size: 'icon',
                              className: 'h-8 w-8 shrink-0',
                            })}
                            aria-label="Služby a ceny"
                            title="Služby a ceny"
                          >
                            <Wallet className="h-4 w-4" />
                          </Link>
                          <Link
                            href={`/superadmin/obce/${m.id}#mapa-akci`}
                            className={buttonVariants({
                              variant: 'ghost',
                              size: 'icon',
                              className: 'h-8 w-8 shrink-0',
                            })}
                            aria-label="Mapa akcí"
                            title="Mapa akcí"
                          >
                            <MapPinned className="h-4 w-4" />
                          </Link>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            onClick={() => startEditMuni(m)}
                            aria-label="Upravit"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <ConfirmDeleteButton
                            title={`Smazat obec „${m.name}“?`}
                            description="Smažou se i všechna data obce — proběhlé akce s přihláškami a hodnoceními, role, organizace a žádosti. Obyvatelé si ponechají účty, jen bez obce. Nejde to vrátit zpět; dokud má obec nadcházející akce, smazat nepůjde."
                            onConfirm={() => handleDeleteMuni(m.id)}
                            errorMessage="Obec se nepodařilo smazat."
                          />
                          <ForceDeleteButton
                            collection="municipalities"
                            id={m.id}
                            name={m.name}
                            consequence="Smaže se obec se vším, co k ní patří — i s nadcházejícími akcemi a jejich přihláškami."
                            onDeleted={load}
                          />
                        </div>
                      </CardContent>
                    </Card>
                  ),
                )}
              </div>
            )}
          </TabsContent>

          {/* --- Uživatelé -------------------------------------------------------------- */}
          <TabsContent value="users" className="pt-4 space-y-4">
            <Card>
              <CardContent className="p-4 space-y-3">
                <div className="eyebrow">
                  <UserPlus className="h-3 w-3" /> Nový uživatel
                </div>
                <form onSubmit={handleCreateUser} className="space-y-4">
                  <div>
                    <Label htmlFor="u-name">Celé jméno *</Label>
                    <Input
                      id="u-name"
                      value={newFullName}
                      onChange={(e) => setNewFullName(e.target.value)}
                      className="h-11 mt-1.5"
                    />
                  </div>
                  <div>
                    <Label htmlFor="u-email">E-mail *</Label>
                    <Input
                      id="u-email"
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      className="h-11 mt-1.5"
                    />
                  </div>
                  <div>
                    <Label htmlFor="u-pass">Heslo *</Label>
                    <Input
                      id="u-pass"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="h-11 mt-1.5"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Obec *</Label>
                    {!newNoMunicipality && (
                      <>
                        <MunicipalitiesMap
                          points={mapPoints}
                          selectedId={newUserMuniId || null}
                          onSelect={setNewUserMuniId}
                        />
                        {newUserMuniName && (
                          <div className="flex items-center gap-1.5 text-sm font-semibold justify-center">
                            <MapPin className="h-4 w-4 text-primary" />
                            {newUserMuniName}
                          </div>
                        )}
                      </>
                    )}
                    <label className="flex items-start gap-2.5 text-sm cursor-pointer">
                      <Checkbox
                        checked={newNoMunicipality}
                        onCheckedChange={(v) => {
                          const on = v === true
                          setNewNoMunicipality(on)
                          if (on) setNewUserMuniId('')
                        }}
                        className="mt-0.5"
                      />
                      <span>Bez obce — uživatel uvidí akce ze všech obcí.</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="u-dob">Datum narození</Label>
                      <Input
                        id="u-dob"
                        type="date"
                        min="1920-01-01"
                        max={toDateInputValue()}
                        value={newDob}
                        onChange={(e) => setNewDob(e.target.value)}
                        className="h-11 mt-1.5"
                      />
                    </div>
                    <div>
                      <Label htmlFor="u-phone">Telefon</Label>
                      <Input
                        id="u-phone"
                        type="tel"
                        placeholder="+420 601 234 567"
                        value={newPhone}
                        onChange={(e) => setNewPhone(e.target.value)}
                        className="h-11 mt-1.5"
                      />
                    </div>
                  </div>

                  <div>
                    <Label>Pohlaví</Label>
                    <div className="flex flex-wrap gap-2 mt-1.5">
                      {GENDER_OPTIONS.map((g) => (
                        <button
                          key={g.value}
                          type="button"
                          onClick={() => setNewGender(g.value)}
                          className={chipClass(newGender === g.value)}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <Label>Zájmy</Label>
                    <div className="flex flex-wrap gap-2 mt-1.5">
                      {categories.map((c) => {
                        const active = newInterests.includes(c.id)
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setNewInterests((prev) =>
                                active ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                              )
                            }
                            className={chipClass(active)}
                          >
                            {c.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground">
                    Když datum narození nebo telefon nevyplníte, uživatel je doplní v onboardingu
                    při prvním přihlášení.
                  </p>

                  <Button type="submit" disabled={creatingUser} className="w-full h-11">
                    Vytvořit uživatele
                  </Button>
                </form>
              </CardContent>
            </Card>

            <div className="space-y-2">
              {users.map((u) => (
                <Card key={u.id}>
                  <CardContent className="p-4 flex flex-wrap items-center gap-2.5">
                    <div className="flex min-w-0 flex-1 basis-full items-center gap-2.5 sm:basis-0">
                      <Avatar className="h-9 w-9 shrink-0">
                        <AvatarFallback className="bg-primary text-primary-foreground text-sm">
                          {(u.fullName ?? u.email).slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold truncate">{u.fullName ?? 'Bez profilu'}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {u.email}
                          {u.homeMunicipalityName
                            ? ` · ${u.homeMunicipalityName}`
                            : u.fullName
                              ? ' · bez obce'
                              : ''}
                        </p>
                      </div>
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                      {u.platformRole === 'admin' && (
                        <Badge variant="secondary" className="shrink-0">
                          Superadmin
                        </Badge>
                      )}
                      {/* Platform role is deliberately not editable from here — a superadmin can't
                          hand that role to anyone (Users.role is locked server-side too). The pencil
                          edits the account's profile data instead. */}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground"
                        onClick={() => startEditUser(u)}
                        disabled={!u.profileId}
                        aria-label="Upravit uživatele"
                        title={u.profileId ? 'Upravit uživatele' : 'Účet zatím nemá profil'}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <ConfirmDeleteButton
                        title={`Smazat uživatele „${u.fullName ?? u.email}“?`}
                        description="Smazání účtu nejde vrátit zpět. Jméno, kontakty a role se smažou, z budoucích akcí se odhlásí. Účast na proběhlých akcích a hodnocení zůstanou obci jako anonymní statistika."
                        onConfirm={() => handleDeleteUser(u.id)}
                        errorMessage="Uživatele se nepodařilo smazat."
                      />
                      <ForceDeleteButton
                        collection="users"
                        id={u.id}
                        name={u.email}
                        consequence="Účet se smaže úplně, ne anonymizuje — s profilem, rolemi, přihláškami, organizacemi a všemi akcemi, které pořádá."
                        onDeleted={load}
                      />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Dialog
              open={editUser !== null}
              onOpenChange={(open) => !open && !savingUser && setEditUser(null)}
            >
              <DialogContent className="max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Upravit uživatele</DialogTitle>
                  <DialogDescription>
                    {editUser?.email} — e-mail ani platformní roli odsud měnit nelze. E-mailem se
                    účet páruje s přihlášením, role obce se přiřazují v záložce „Role“.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleSaveUser} className="space-y-4">
                  <div>
                    <Label htmlFor="eu-name">Celé jméno *</Label>
                    <Input
                      id="eu-name"
                      value={editFullName}
                      onChange={(e) => setEditFullName(e.target.value)}
                      className="h-11 mt-1.5"
                    />
                  </div>
                  <div>
                    <Label>Obec</Label>
                    <Select
                      value={editUserMuniId || NO_MUNICIPALITY}
                      onValueChange={(v) => setEditUserMuniId(v === NO_MUNICIPALITY ? '' : v)}
                    >
                      <SelectTrigger className="h-11 mt-1.5">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_MUNICIPALITY}>
                          Bez obce — vidí akce ze všech obcí
                        </SelectItem>
                        {municipalities.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="eu-dob">Datum narození</Label>
                      <Input
                        id="eu-dob"
                        type="date"
                        min="1920-01-01"
                        max={toDateInputValue()}
                        value={editDob}
                        onChange={(e) => setEditDob(e.target.value)}
                        className="h-11 mt-1.5"
                      />
                    </div>
                    <div>
                      <Label htmlFor="eu-phone">Telefon</Label>
                      <Input
                        id="eu-phone"
                        type="tel"
                        placeholder="+420 601 234 567"
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        className="h-11 mt-1.5"
                      />
                    </div>
                  </div>
                  <div>
                    <Label>Pohlaví</Label>
                    <div className="flex flex-wrap gap-2 mt-1.5">
                      {GENDER_OPTIONS.map((g) => (
                        <button
                          key={g.value}
                          type="button"
                          onClick={() => setEditGender(g.value)}
                          className={chipClass(editGender === g.value)}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <Label>Zájmy</Label>
                    <div className="flex flex-wrap gap-2 mt-1.5">
                      {categories.map((c) => {
                        const active = editInterests.includes(c.id)
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setEditInterests((prev) =>
                                active ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                              )
                            }
                            className={chipClass(active)}
                          >
                            {c.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <DialogFooter className="gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditUser(null)}
                      disabled={savingUser}
                    >
                      Zrušit
                    </Button>
                    <Button type="submit" disabled={savingUser}>
                      {savingUser ? 'Ukládám…' : 'Uložit'}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </TabsContent>

          {/* --- Akce -------------------------------------------------------------------- */}
          <TabsContent value="events" className="pt-4 space-y-4">
            <Card>
              <CardContent className="p-4 space-y-3">
                <div className="eyebrow">
                  <CalendarPlus className="h-3 w-3" /> Nová akce
                </div>
                <p className="text-xs text-muted-foreground">
                  Obec a pořadatel se vybírají tady — organizátor a admin obce mají tyhle dvě věci
                  dané vlastní rolí, superadmin je vybírá ručně. Zbytek je přesně ten samý formulář
                  jako na „Vytvořit akci“.
                </p>
                <div>
                  <Label>Obec *</Label>
                  <Select
                    value={evMuniId}
                    onValueChange={(v) => {
                      setEvMuniId(v)
                      // The eligible pořadatelé differ per obec — a pick from the previous one
                      // would silently stay selected (and be rejected on submit).
                      setEvOrganizerId('')
                    }}
                  >
                    <SelectTrigger className="h-11 mt-1.5">
                      <SelectValue placeholder="Vyberte obec" />
                    </SelectTrigger>
                    <SelectContent>
                      {municipalities.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Pořadatel *</Label>
                  <Select
                    value={evOrganizerId}
                    onValueChange={setEvOrganizerId}
                    disabled={!evMuniId}
                  >
                    <SelectTrigger className="h-11 mt-1.5">
                      <SelectValue
                        placeholder={evMuniId ? 'Vyberte pořadatele' : 'Nejdřív vyberte obec'}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {evOrganizerOptions.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.fullName ?? u.email}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground mt-1.5">
                    {evMuniId && evOrganizerOptions.length === 0
                      ? 'V téhle obci zatím nikdo nemá roli „Admin obce“ ani „Organizátor“. Přiřaďte ji v záložce „Role“, potom půjde akci vytvořit.'
                      : 'Nabízí se jen lidé s rolí „Admin obce“ nebo „Organizátor“ ve vybrané obci.'}
                  </p>
                </div>
              </CardContent>
            </Card>

            {evMuniId && evOrganizerId ? (
              <Card>
                <CardContent className="p-0">
                  <EventForm
                    sidePreview={false}
                    key={eventFormKey}
                    userId={evOrganizerId}
                    municipalityId={evMuniId}
                    municipalityCenter={evMuniCenter}
                    isObecAdmin
                    volunteering="set"
                    runsAsObec={evRunsAsObec}
                    submitLabel="Vytvořit akci"
                    onSubmit={handleCreateEvent}
                  />
                </CardContent>
              </Card>
            ) : (
              <p className="text-center text-sm text-muted-foreground py-6">
                Nejdřív vyberte obec a pořadatele.
              </p>
            )}

            <div className="space-y-2">
              {events.map((ev) => (
                <Card key={ev.id}>
                  <CardContent className="p-4 flex flex-wrap items-center gap-2.5">
                    <div className="min-w-0 flex-1 basis-full sm:basis-0">
                      <p className="font-bold truncate">{ev.title}</p>
                      <p className="text-xs text-muted-foreground truncate">
                        {formatEventDateTime(ev.dateTimeIso)} · {ev.municipalityName}
                      </p>
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                      {!ev.hasEnded && (
                        <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" asChild>
                          <Link href={`/upravit/${ev.id}`} aria-label="Upravit akci">
                            <Pencil className="h-4 w-4" />
                          </Link>
                        </Button>
                      )}
                      <CancelEventButton
                        eventId={ev.id}
                        title={ev.title}
                        dateTime={ev.dateTimeIso}
                        municipalityId={ev.municipalityId}
                        capacity={ev.capacity}
                        variant="icon"
                        onCancelled={load}
                      />
                      <ForceDeleteButton
                        collection="events"
                        id={ev.id}
                        name={ev.title}
                        consequence="Akce se smaže i s přihláškami, fotkami, pozvánkami a hodnoceními — i když začíná za méně než 3 hodiny."
                        onDeleted={load}
                      />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          {/* --- Role -------------------------------------------------------------------- */}
          <TabsContent value="roles" className="pt-4 space-y-4">
            <Card>
              <CardContent className="p-4 space-y-3">
                <div className="eyebrow">
                  <Shield className="h-3 w-3" /> Přiřadit roli „Admin obce“
                </div>
                <form onSubmit={handleGrant} className="space-y-3">
                  <Select value={grantUserId} onValueChange={setGrantUserId}>
                    <SelectTrigger className="h-11">
                      <SelectValue placeholder="Vyberte uživatele" />
                    </SelectTrigger>
                    <SelectContent>
                      {users.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.fullName ?? u.email} ({u.email})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={grantMuniId} onValueChange={setGrantMuniId}>
                    <SelectTrigger className="h-11">
                      <SelectValue placeholder="Vyberte obec" />
                    </SelectTrigger>
                    <SelectContent>
                      {municipalities.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button type="submit" disabled={granting} className="w-full h-11">
                    Přidat roli
                  </Button>
                </form>
              </CardContent>
            </Card>

            <div className="space-y-2">
              {users.map((u) => (
                <Card key={u.id}>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar className="h-9 w-9 shrink-0">
                        <AvatarFallback className="bg-primary text-primary-foreground text-sm">
                          {(u.fullName ?? u.email).slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="font-bold truncate">{u.fullName ?? 'Bez profilu'}</p>
                        <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                      </div>
                    </div>
                    {u.communityRoles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {u.communityRoles.map((r) => (
                          <Badge key={r.userRoleId} variant="secondary" className="gap-1 pr-1">
                            {ROLE_LABEL[r.role] ?? r.role} · {r.municipalityName}
                            {r.role === 'organizer' && (
                              <button
                                type="button"
                                disabled={volunteerAccessBusyId === r.userRoleId}
                                onClick={() => handleVolunteerAccess(r.userRoleId, !r.volunteerAccess)}
                                className={cn(
                                  'ml-0.5 inline-flex items-center rounded-full p-0.5 hover:bg-foreground/10 disabled:opacity-50',
                                  r.volunteerAccess ? 'text-primary' : 'text-muted-foreground/50',
                                )}
                                aria-pressed={r.volunteerAccess}
                                aria-label={
                                  r.volunteerAccess
                                    ? 'Má přístup k dobrovolníkům — odebrat'
                                    : 'Nemá přístup k dobrovolníkům — povolit'
                                }
                                title={
                                  r.volunteerAccess
                                    ? 'Přístup k dobrovolníkům: ano (kliknutím odebrat)'
                                    : 'Přístup k dobrovolníkům: ne (kliknutím povolit)'
                                }
                              >
                                <HandHeart className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                u.communityRoles.length === 1
                                  ? setLastRoleRevoke(u)
                                  : setRoleRevoke({
                                      userRoleId: r.userRoleId,
                                      who: u.fullName ?? u.email,
                                      what: `${ROLE_LABEL[r.role] ?? r.role} · ${r.municipalityName}`,
                                    })
                              }
                              className="ml-0.5 hover:text-destructive"
                              aria-label="Odebrat roli"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>

            <AlertDialog
              open={roleRevoke !== null}
              onOpenChange={(open) => !open && setRoleRevoke(null)}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Odebrat roli „{roleRevoke?.what}“?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {roleRevoke?.who} o roli přijde hned a dozví se to oznámením.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <p className="text-xs text-muted-foreground">
                  Když odebrání odmítne (rozjeté akce, poslední admin obce), „Odebrat i tak“ roli vezme bez
                  hlídání a bez oznámení.
                </p>
                <AlertDialogFooter>
                  <AlertDialogCancel>Zpět</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => roleRevoke && handleForceRevoke(roleRevoke.userRoleId)}
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    Odebrat i tak
                  </AlertDialogAction>
                  <AlertDialogAction
                    onClick={() => roleRevoke && handleRevoke(roleRevoke.userRoleId)}
                    className={buttonVariants({ variant: 'destructive' })}
                  >
                    Odebrat roli
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog
              open={lastRoleRevoke !== null}
              onOpenChange={(open) => !open && !deletingLastRole && setLastRoleRevoke(null)}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    Odebrat poslední roli „{lastRoleRevoke?.fullName ?? lastRoleRevoke?.email}“?
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    Tohle je jediná role, kterou uživatel má. Bez role by účet nepatřil do žádné
                    obce, takže se spolu s rolí smaže i on — jméno a kontakty zmizí, z budoucích
                    akcí se odhlásí a účast na proběhlých akcích zůstane obci jen jako anonymní
                    statistika. Nejde to vrátit zpět.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deletingLastRole}>Zrušit</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={(e) => {
                      e.preventDefault()
                      handleDeleteWithLastRole()
                    }}
                    disabled={deletingLastRole}
                    className={buttonVariants({ variant: 'destructive' })}
                  >
                    {deletingLastRole ? 'Mažu…' : 'Odebrat a smazat účet'}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </TabsContent>

          {/* --- Organizace ------------------------------------------------------------- */}
          <TabsContent value="organizations" className="pt-4 space-y-4">
            <OrganizationsTab
              organizations={organizations}
              municipalities={municipalities}
              users={users}
              onChanged={load}
            />
          </TabsContent>

          {/* --- Mikroregiony ----------------------------------------------------------- */}
          <TabsContent value="microregions" className="pt-4 space-y-4">
            <MicroregionsTab municipalities={municipalities} />
          </TabsContent>

          {/* --- Import akcí (zdroje, náklady na AI, vypínač) ------------------------------ */}
          <TabsContent value="import" className="pt-4 space-y-4">
            <ImportAdminTab />
          </TabsContent>

          {/* --- Žádosti (napříč obcemi) ------------------------------------------------ */}
          <TabsContent value="requests" className="pt-4 space-y-5">
            {obceWithoutAdmin.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <ShieldAlert className="h-4 w-4 text-warning" />
                  <p className="font-bold text-sm">Obce bez admina</p>
                </div>
                <p className="px-1 text-sm text-muted-foreground">
                  Nikdo tu nevyřizuje stížnosti, žádosti o odebrání pořadatele ani pozvánky obci —
                  dokud obci admina neurčíte (záložka Role), rozhodujete za ni vy.
                </p>
                {obceWithoutAdmin.map((m) => (
                  <details key={m.id} className="rounded-xl border border-border">
                    <summary className="cursor-pointer px-4 py-3 font-semibold">{m.name}</summary>
                    <div className="px-3 pb-3">
                      <RequestsTable municipalityId={m.id} />
                    </div>
                  </details>
                ))}
              </div>
            )}
            {pendingRequestCount === 0 ? (
              <p className="text-center text-muted-foreground py-8">Žádné čekající žádosti.</p>
            ) : (
              <>
                {orgRequests.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 px-1">
                      <UserPlus className="h-4 w-4 text-primary" />
                      <p className="font-bold text-sm">Žádosti organizátorů</p>
                    </div>
                    {orgRequests.map((r) => (
                      <Card key={r.id}>
                        <CardContent className="p-3 space-y-2">
                          <div className="flex items-center gap-3">
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-sm truncate">{r.full_name}</p>
                              <p className="text-xs text-muted-foreground">
                                {r.municipality_name} ·{' '}
                                {new Date(r.created_at).toLocaleDateString('cs-CZ', { timeZone: APP_TIME_ZONE })}
                              </p>
                            </div>
                          </div>
                          <OrganizerRequestReason
                            reason={r.reason}
                            organizationName={r.organization_name}
                            organizationType={r.organization_type}
                            kind={r.kind}
                            volunteerAccessRequested={r.volunteer_access_requested}
                          />
                          <OrganizerRequestDecisionButtons
                            request={r}
                            busy={requestBusyId === r.id}
                            place={` v obci ${r.municipality_name}`}
                            onDecide={(decision) => handleOrganizerRequestDecision(r, decision)}
                          />
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}

                {platformComplaints.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 px-1">
                      <Flag className="h-4 w-4 text-primary" />
                      <p className="font-bold text-sm">Stížnosti na recenze, kde je stranou obec</p>
                    </div>
                    <p className="px-1 text-sm text-muted-foreground">
                      Recenze akce, kterou obec pořádá, nebo stížnost od admina obce — obec o
                      vlastní věci nerozhoduje, rozhodujete vy.
                    </p>
                    {platformComplaints.map((c) => (
                      <div key={c.id} className="space-y-1">
                        <p className="px-1 text-xs text-muted-foreground">
                          {municipalities.find((m) => m.id === c.municipality_id)?.name ??
                            'Neznámá obec'}
                        </p>
                        <ReviewComplaintCard complaint={c} onDecided={load} />
                      </div>
                    ))}
                  </div>
                )}

                {coOrgRequests.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 px-1">
                      <Handshake className="h-4 w-4 text-primary" />
                      <p className="font-bold text-sm">Pozvánky obci ke spolupořádání</p>
                    </div>
                    {coOrgRequests.map((r) => (
                      <CoOrganizingRequestCard
                        key={r.id}
                        request={r}
                        busy={requestBusyId === r.id}
                        subtitle={
                          municipalities.find((m) => m.id === r.municipality_id)?.name ??
                          'Neznámá obec'
                        }
                        onDecide={(approve) => handleCoOrganizingRequestDecision(r.id, approve)}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

export default function SuperAdminPage() {
  return (
    <RequireAuth>
      <RequireRole role="superadmin">
        <Suspense fallback={<Loading />}>
          <SuperAdminContent />
        </Suspense>
      </RequireRole>
    </RequireAuth>
  )
}
