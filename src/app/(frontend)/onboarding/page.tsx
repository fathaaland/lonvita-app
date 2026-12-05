"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  acceptPlatformTerms,
  declareAge15Plus,
  getEmailVerificationState,
  getEventCategories,
  hasAgeDeclaration,
  hasPlatformTermsConsent,
  type EmailVerificationState,
  listMunicipalities,
  MunicipalityRow,
  needsOnboardingMunicipality,
  setOnboardingMunicipality,
  updateProfile,
} from "@/integrations/payload/queries";
import { useAuth } from "@/contexts/AuthContext";
import { RequireAuth } from "@/components/RequireAuth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { LonvitaLogo } from "@/components/LonvitaLogo";
import { toast } from "sonner";
import { Loading } from "@/components/Loading";
import { MunicipalityPicker } from "@/components/map/MunicipalityPicker";
import { getCategoryIcon } from "@/lib/icons";
import { ArrowRight, ArrowLeft, Check, LogOut, Phone } from "lucide-react";
import { SignOutButton } from "@/components/SignOutButton";
import { INVALID_PHONE_MESSAGE, isValidPhone } from "@/lib/phone";
import { getSafeRedirectPath } from "@/lib/auth/redirect";
import { latestBirthDateInputValue } from "@/lib/date";
import { PayloadApiError } from "@/integrations/payload/client";
import { useMunicipalityFeatures } from "@/hooks/useMunicipalityFeatures";
import { EmailVerificationStep } from "@/components/onboarding/EmailVerificationStep";

/** The obec is picked on the map during registration — except for a Google sign-up, which
 * skips that form, so onboarding asks for it first (see /api/auth/onboarding-municipality). */
const STEPS = ["dob", "gender", "interests", "phone"] as const;
type StepKey = "municipality" | (typeof STEPS)[number];

type Gender = "zena" | "muz" | "jine" | "neuvedeno";
type Category = { id: string; name: string; icon: string | null; color: string | null };

function OnboardingContent() {
  const router = useRouter();
  // Where they were headed before onboarding stepped in (onboardingPath) — never back to onboarding.
  const requested = getSafeRedirectPath(useSearchParams().get("redirect"), "/");
  const afterOnboarding = requested.startsWith("/onboarding") || requested.startsWith("/auth") ? "/" : requested;
  const { user, profile, refreshProfile, loading: authLoading } = useAuth();
  const [step, setStep] = useState(0);
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState<Gender | null>(null);
  const [interests, setInterests] = useState<string[]>([]);
  const [phone, setPhone] = useState("");
  const [cats, setCats] = useState<Category[]>([]);
  // null until we know whether this account still has to pick its obec.
  const [needsMunicipality, setNeedsMunicipality] = useState<boolean | null>(null);
  const [municipalities, setMunicipalities] = useState<Pick<MunicipalityRow, "id" | "name" | "lat" | "lng">[]>([]);
  const [municipality, setMunicipality] = useState("");
  // The SMS on a cancel is promised only where the home obec pays for them.
  const homeFeatures = useMunicipalityFeatures(municipality || null);
  const [noMunicipality, setNoMunicipality] = useState(false);
  const [saving, setSaving] = useState(false);
  // A Google sign-up never saw the registration form's terms checkbox — asked on the last step.
  // null until known; true = no platform_terms consent on record yet.
  const [needsTerms, setNeedsTerms] = useState<boolean | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  // Same for the "15+" declaration (Consents age_15_plus). null until known; true = none on record.
  const [needsAge, setNeedsAge] = useState<boolean | null>(null);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  // A password sign-up proves its address with the e-mailed code before anything else.
  // null until known; "error" = couldn't tell — asked again, never guessed, since finishing
  // onboarding is refused without it and the code screen would be out of reach.
  const [emailVerification, setEmailVerification] = useState<EmailVerificationState | "error" | null>(null);

  const loadEmailVerification = () =>
    getEmailVerificationState()
      .then(setEmailVerification)
      .catch(() => setEmailVerification("error"));

  useEffect(() => {
    getEventCategories().then(setCats);
  }, []);

  useEffect(() => {
    if (!user) return;
    loadEmailVerification();
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    needsOnboardingMunicipality()
      .catch(() => false)
      .then((needed) => {
        setNeedsMunicipality(needed);
        if (needed) listMunicipalities().then(setMunicipalities);
      });
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    hasPlatformTermsConsent(String(user.id))
      .then((has) => setNeedsTerms(!has))
      // Can't tell — ask; a second consent row is harmless, a missing one isn't.
      .catch(() => setNeedsTerms(true));
    hasAgeDeclaration(String(user.id))
      .then((has) => setNeedsAge(!has))
      .catch(() => setNeedsAge(true));
  }, [user?.id]);

  // Prefill from the profile — an account created by a superadmin may already carry some of this.
  useEffect(() => {
    if (!profile) return;
    if (profile.date_of_birth) setDob(profile.date_of_birth.slice(0, 10));
    if (profile.gender) setGender(profile.gender as Gender);
    if (profile.interests?.length) setInterests(profile.interests);
    if (profile.phone) setPhone(profile.phone);
  }, [profile?.id]);

  // Redirect if already onboarded
  useEffect(() => {
    if (!authLoading && profile?.onboarding_completed) {
      router.replace(afterOnboarding);
    }
  }, [authLoading, profile, router, afterOnboarding]);

  const steps: readonly StepKey[] = needsMunicipality ? ["municipality", ...STEPS] : STEPS;

  const toggleInterest = (id: string) => {
    setInterests((prev) => prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]);
  };

  const finish = async () => {
    if (!user || !profile) return;
    setSaving(true);
    try {
      if (needsTerms) {
        await acceptPlatformTerms(String(user.id), { marketing: marketingConsent });
        setNeedsTerms(false);
      }
      if (needsAge) {
        await declareAge15Plus(String(user.id));
        setNeedsAge(false);
      }
      if (needsMunicipality && municipality && !noMunicipality) {
        await setOnboardingMunicipality(municipality);
      }
      await updateProfile(profile.id, {
        dateOfBirth: dob || null,
        gender: gender ?? "neuvedeno",
        interests: interests.map(Number),
        phone: phone.trim(),
        onboardingCompleted: true,
      });
      toast.success("Vítejte v Lonvitě!");
      await refreshProfile();
      router.replace(afterOnboarding);
    } catch (error) {
      // E.g. the phone number already belongs to another account — the server says so.
      toast.error(error instanceof PayloadApiError && error.status < 500 ? error.message : "Nepodařilo se uložit profil.");
      // Refused for an unproven e-mail? Then this brings the code screen back.
      if (error instanceof PayloadApiError && error.status === 400) loadEmailVerification();
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || needsMunicipality === null || needsTerms === null || needsAge === null || emailVerification === null)
    return <Loading />;

  if (emailVerification === "error") {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-muted-foreground">Nepodařilo se načíst stav ověření e-mailu.</p>
        <Button
          onClick={() => {
            setEmailVerification(null);
            loadEmailVerification();
          }}
        >
          Zkusit znovu
        </Button>
      </div>
    );
  }

  if (emailVerification.needed) {
    return (
      <EmailVerificationStep
        email={emailVerification.email}
        codeSentAt={emailVerification.codeSentAt}
        onVerified={() => setEmailVerification({ ...emailVerification, needed: false })}
      />
    );
  }

  const current: StepKey = steps[step];
  const maxDob = latestBirthDateInputValue();
  const dobTooRecent = !!dob && dob > maxDob;
  const canNext =
    (current === "municipality" && (noMunicipality || !!municipality)) ||
    (current === "dob" && !!dob && !dobTooRecent) ||
    // "Raději neuvedu" is a valid answer too — only an untouched step blocks.
    (current === "gender" && gender !== null) ||
    current === "interests" ||
    // Required: a cancelled event is announced by SMS too. It has to be a number an SMS can reach.
    (current === "phone" && isValidPhone(phone));

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* pr-16: the fixed accessibility button (AppShell) sits in the top-right corner. */}
      <div className="pl-6 pr-16 pt-8 pb-4 flex items-center gap-3">
        <LonvitaLogo size="md" wordmark={false} />
        <div>
          <p className="text-xs text-muted-foreground">Pár krátkých otázek</p>
          <p className="font-extrabold">Krok {step + 1} ze {steps.length}</p>
        </div>
        {/* Every other page leaves through the nav, which onboarding hides — and RequireAuth sends a
            signed-in account without a finished onboarding back here from anywhere. */}
        <SignOutButton>
          <Button variant="ghost" size="sm" className="ml-auto h-10">
            <LogOut className="h-4 w-4" /> Odhlásit se
          </Button>
        </SignOutButton>
      </div>

      <div className="px-2 pb-2">
        <div className="h-1.5 bg-muted rounded-full overflow-hidden mx-4">
          <div
            className="h-full bg-primary transition-all"
            style={{ width: `${((step + 1) / steps.length) * 100}%` }}
          />
        </div>
      </div>

      <div className="flex-1 px-4 py-4">
        <Card>
          <CardContent className="p-5 space-y-4">
            {current === "municipality" && (
              <>
                <div>
                  <h2 className="text-xl font-extrabold">Ve které obci bydlíte?</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    Určuje, čí akce uvidíte. Změnit ji jde kdykoliv později v profilu.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="municipality">Vaše obec</Label>
                  <MunicipalityPicker
                    id="municipality"
                    points={municipalities}
                    value={{ id: municipality, noMunicipality }}
                    onChange={({ id, noMunicipality: none }) => {
                      setMunicipality(id);
                      setNoMunicipality(none);
                    }}
                  />
                  {noMunicipality && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Uvidíte akce ze všech obcí. Svoji obec si můžete vybrat později v profilu.
                    </p>
                  )}
                </div>
              </>
            )}

            {current === "dob" && (
              <>
                <div>
                  <h2 className="text-xl font-extrabold">Kdy jste se narodil/a?</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    Pomůže nám nabízet aktivity vhodné pro váš věk.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="dob">Datum narození</Label>
                  <Input
                    id="dob"
                    type="date"
                    value={dob}
                    max={maxDob}
                    min="1900-01-01"
                    onChange={(e) => setDob(e.target.value)}
                    className="h-12 text-base"
                  />
                  {dobTooRecent && (
                    <p className="text-xs text-destructive">Účet může mít osoba, které je alespoň 15 let.</p>
                  )}
                </div>
              </>
            )}

            {current === "gender" && (
              <>
                <div>
                  <h2 className="text-xl font-extrabold">Jak vás máme oslovovat?</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    Vyberte, co je vám nejbližší.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { v: "zena", label: "Žena" },
                    { v: "muz", label: "Muž" },
                    { v: "jine", label: "Jiné" },
                    { v: "neuvedeno", label: "Raději neuvedu" },
                  ].map((g) => (
                    <Button
                      key={g.v}
                      variant={gender === g.v ? "default" : "outline"}
                      // Wraps rather than widening the page at 320 px ("Raději neuvedu").
                      className="h-auto min-h-14 min-w-0 whitespace-normal px-2 text-base leading-tight"
                      onClick={() => setGender(g.v as Gender)}
                    >
                      {g.label}
                    </Button>
                  ))}
                </div>
              </>
            )}

            {current === "interests" && (
              <>
                <div>
                  <h2 className="text-xl font-extrabold">Co vás baví?</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    Vyberte oblasti, které vás zajímají. Nabídneme vám je jako první.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {cats.map((c) => {
                    const Icon = getCategoryIcon(c.icon);
                    const active = interests.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleInterest(c.id)}
                        className={`rounded-xl border p-3 flex items-center gap-2 h-14 transition ${
                          active ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted"
                        }`}
                      >
                        <Icon className="h-5 w-5" />
                        <span className="font-semibold">{c.name}</span>
                        {active && <Check className="h-4 w-4 ml-auto" />}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground text-center">
                  Vybráno: {interests.length}
                </p>
              </>
            )}

            {current === "phone" && (
              <>
                <div>
                  <h2 className="text-xl font-extrabold">Vaše telefonní číslo</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    {homeFeatures.sms
                      ? "SMS o zrušení akce si můžete zapnout později v profilu (Notifikace)."
                      : "Pořadatel akce, na kterou se přihlásíte, vás na něm může zastihnout."}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="phone">Telefon</Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+420 601 234 567"
                      className="h-12 text-base pl-9"
                    />
                  </div>
                  {phone.trim().length > 0 && !isValidPhone(phone) && (
                    <p className="text-xs text-destructive">{INVALID_PHONE_MESSAGE}</p>
                  )}
                </div>
                {needsAge && (
                  <label className="flex items-start gap-2.5 text-sm cursor-pointer pt-2">
                    <Checkbox
                      checked={ageConfirmed}
                      onCheckedChange={(v) => setAgeConfirmed(v === true)}
                      className="mt-0.5"
                    />
                    <span>Prohlašuji, že je mi alespoň 15 let.</span>
                  </label>
                )}
                {needsTerms && (
                  <div className="space-y-2.5 pt-2">
                    <label className="flex items-start gap-2.5 text-sm cursor-pointer">
                      <Checkbox
                        checked={termsAccepted}
                        onCheckedChange={(v) => setTermsAccepted(v === true)}
                        className="mt-0.5"
                      />
                      <span>
                  Souhlasím s{" "}
                  <a href="/podminky" target="_blank" rel="noopener" className="underline underline-offset-2">podmínkami používání</a>{" "}
                  Lonvity a beru na vědomí{" "}
                  <a href="/zasady-ochrany-osobnich-udaju" target="_blank" rel="noopener" className="underline underline-offset-2">zásady ochrany osobních údajů</a>.
                </span>
                    </label>
                    <label className="flex items-start gap-2.5 text-sm cursor-pointer">
                      <Checkbox
                        checked={marketingConsent}
                        onCheckedChange={(v) => setMarketingConsent(v === true)}
                        className="mt-0.5"
                      />
                      <span>Chci dostávat novinky a tipy na akce e-mailem (nepovinné).</span>
                    </label>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="p-4 grid grid-cols-2 gap-2 sticky bottom-0 bg-background/95 backdrop-blur border-t">
        <Button
          variant="outline"
          className="h-12"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
        >
          <ArrowLeft className="h-4 w-4" /> Zpět
        </Button>
        {step < steps.length - 1 ? (
          <Button className="h-12" onClick={() => setStep((s) => s + 1)} disabled={!canNext}>
            Pokračovat <ArrowRight className="h-4 w-4" />
          </Button>
        ) : (
          <Button className="h-12" onClick={finish} disabled={!canNext || saving || (needsTerms === true && !termsAccepted) || (needsAge === true && !ageConfirmed)}>
            {saving ? "Ukládám…" : "Dokončit"} <Check className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <RequireAuth>
      <Suspense fallback={<Loading />}>
        <OnboardingContent />
      </Suspense>
    </RequireAuth>
  );
}
