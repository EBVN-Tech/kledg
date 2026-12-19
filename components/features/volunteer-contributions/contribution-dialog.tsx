'use client'

import * as React from 'react'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { AmountInput } from '@/components/ui/amount-input'
import { Button } from '@/components/ui/button'
import { DateInput } from '@/components/ui/date-input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog, Field } from '@/components/shared'
import { sendJson } from '@/components/features/year-end/shared'
import { centsToDecimal, formatCentsFr } from '@/lib/utils/money'
import { MAX_DESCRIPTION_LENGTH, MAX_SOURCE_LENGTH, USE_ACCOUNTS, kindInfo, type UseAccountCode, type VolunteerKind } from '@/lib/volunteer-contributions/kinds'
import type { CreatedVolunteerContribution } from '@/lib/volunteer-contributions/create-volunteer-contribution.service'
import { emptyValues, validateContribution, type ContributionField, type ContributionValues, type YearBounds } from './contribution-form'

/** AmountInput followed by the euro sign. Field wires its id and aria attributes on this component, which hands them to the input. */
const EuroInput = React.forwardRef<HTMLInputElement, React.ComponentProps<typeof AmountInput>>(function EuroInput(props, ref) {
  return (
    <div className="flex items-center gap-2">
      <AmountInput ref={ref} {...props} />
      <span aria-hidden>€</span>
    </div>
  )
})

const SAVE_FALLBACK = "La contribution n'a pas été valorisée. Réessayez dans un instant."

const KIND_OPTIONS: ReadonlyArray<{ kind: VolunteerKind; label: string; help: string }> = [
  { kind: 'benevolat', label: 'Bénévolat', help: 'Heures données par des bénévoles (compte 875).' },
  { kind: 'prestations', label: 'Prestations reçues gratuitement', help: 'Services rendus gratuitement par un tiers (compte 871).' },
  { kind: 'dons', label: 'Biens reçus gratuitement', help: 'Biens donnés ou mis à disposition sans contrepartie (compte 870).' },
]

interface ContributionDialogProps {
  companyId: string
  fiscalYear: YearBounds & { id: string }
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called once the draft entry exists, to reload the list. */
  onCreated: () => void
  /** What gets the focus back when the dialog closes (the button that opened it). */
  returnFocusTo?: React.RefObject<HTMLElement | null>
}

/** Body of POST /api/volunteer-contributions for the values of the dialog. */
function bodyOf(companyId: string, fiscalYearId: string, values: ContributionValues, amountCents: number) {
  const common = { companyId, fiscalYearId, kind: values.kind, date: values.date }
  if (values.kind === 'benevolat') {
    return { ...common, hours: values.hours.trim(), rate: centsToDecimal(values.rateCents ?? 0), source: values.source.trim() }
  }
  return { ...common, amount: centsToDecimal(amountCents), description: values.description.trim(), useAccount: values.useAccount }
}

function isDirty(values: ContributionValues, year: YearBounds): boolean {
  const fresh = emptyValues(values.kind, year)
  return (
    values.hours !== fresh.hours ||
    values.rateCents !== fresh.rateCents ||
    values.source !== fresh.source ||
    values.amountCents !== fresh.amountCents ||
    values.description !== fresh.description ||
    values.date !== fresh.date ||
    values.useAccount !== fresh.useAccount
  )
}

/**
 * "Valoriser une contribution" (UX spec of KL-131): the three kinds, the
 * amount computed as the treasurer types, the label of the entry Kledg will
 * write, and the draft entry created by POST /api/volunteer-contributions.
 * Nothing typed is lost on an error; leaving a filled dialog asks first.
 */
export function ContributionDialog({ companyId, fiscalYear, open, onOpenChange, onCreated, returnFocusTo }: ContributionDialogProps) {
  const year: YearBounds = { startDate: fiscalYear.startDate, endDate: fiscalYear.endDate }
  const [values, setValues] = React.useState<ContributionValues>(() => emptyValues('benevolat', year))
  const [submitted, setSubmitted] = React.useState(false)
  const [typedErrors, setTypedErrors] = React.useState<Partial<Record<ContributionField, string>>>({})
  const [saving, setSaving] = React.useState(false)
  const [serverError, setServerError] = React.useState<string | null>(null)
  const [confirmLeave, setConfirmLeave] = React.useState(false)
  const errorAlert = React.useRef<HTMLDivElement>(null)
  const refs = React.useRef<Partial<Record<ContributionField, HTMLInputElement | null>>>({})
  const ref = React.useCallback(
    (field: ContributionField) => (node: HTMLInputElement | null) => {
      refs.current[field] = node
    },
    [],
  )

  // A fresh form each time the dialog opens
  const wasOpen = React.useRef(false)
  React.useEffect(() => {
    if (open && !wasOpen.current) {
      setValues(emptyValues('benevolat', { startDate: fiscalYear.startDate, endDate: fiscalYear.endDate }))
      setSubmitted(false)
      setTypedErrors({})
      setServerError(null)
    }
    wasOpen.current = open
  }, [open, fiscalYear.startDate, fiscalYear.endDate])

  // The focused control is disabled while saving: after a refusal the focus goes to the message
  React.useEffect(() => {
    if (serverError) errorAlert.current?.focus()
  }, [serverError])

  const check = validateContribution(values, year)
  // Errors appear after a first submit, then follow the typing; the typed-text errors of the inputs show at once
  const errors = { ...(submitted ? check.errors : {}), ...typedErrors }
  const set = (patch: Partial<ContributionValues>) => setValues((current) => ({ ...current, ...patch }))
  const setTyped = (field: ContributionField) => (message: string | null) =>
    setTypedErrors((current) => {
      const next = { ...current }
      if (message) next[field] = message
      else delete next[field]
      return next
    })

  function requestClose(next: boolean) {
    if (next || saving) return
    if (isDirty(values, year)) setConfirmLeave(true)
    else onOpenChange(false)
  }

  function changeKind(kind: VolunteerKind) {
    setValues((current) => ({ ...current, kind, useAccount: kindInfo(kind).defaultUseAccount }))
    setSubmitted(false)
    setTypedErrors({})
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (saving) return
    setSubmitted(true)
    setServerError(null)
    const hasTypedError = Object.keys(typedErrors).length > 0
    if (check.firstInvalid || hasTypedError || check.amountCents === null) {
      const field = check.firstInvalid ?? (Object.keys(typedErrors)[0] as ContributionField | undefined)
      const target = field === 'amount' && values.kind === 'benevolat' ? 'hours' : field
      if (target) refs.current[target]?.focus()
      return
    }
    setSaving(true)
    try {
      const created = await sendJson<CreatedVolunteerContribution>('/api/volunteer-contributions', 'POST', bodyOf(companyId, fiscalYear.id, values, check.amountCents), SAVE_FALLBACK)
      toast.success(`Contribution valorisée\u00a0: écriture en brouillon de ${formatCentsFr(created?.amountCents ?? check.amountCents)}.`)
      onOpenChange(false)
      onCreated()
    } catch (e) {
      setServerError(e instanceof Error ? e.message : SAVE_FALLBACK)
    } finally {
      setSaving(false)
    }
  }

  const info = kindInfo(values.kind)
  const useLabel = USE_ACCOUNTS.find((a) => a.code === info.defaultUseAccount)?.label
  const benevolat = values.kind === 'benevolat'
  /** The label, hint and error of a Field whose control sits inside a wrapper: wire them on the control. */
  const aria = (id: string, error: string | undefined, hasHint: boolean) => ({
    'aria-describedby': [hasHint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined,
    'aria-invalid': error ? true : undefined,
  })

  return (
    <>
      <Dialog open={open} onOpenChange={requestClose}>
        <DialogContent
          className="max-w-xl"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            refs.current.hours?.focus()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            returnFocusTo?.current?.focus()
          }}
        >
          <form onSubmit={submit} noValidate className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Valoriser une contribution</DialogTitle>
              <DialogDescription>Kledg crée une écriture en brouillon dans le journal des opérations diverses. Validez-la pour qu&apos;elle compte.</DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <Label id="contribution-kind">Nature</Label>
              <RadioGroup aria-labelledby="contribution-kind" value={values.kind} onValueChange={(v) => changeKind(v as VolunteerKind)} className="gap-2">
                {KIND_OPTIONS.map((option) => (
                  <div key={option.kind} className="flex items-start gap-2">
                    <RadioGroupItem value={option.kind} id={`kind-${option.kind}`} aria-describedby={`kind-${option.kind}-help`} className="mt-0.5" />
                    <div className="space-y-0.5">
                      <Label htmlFor={`kind-${option.kind}`}>{option.label}</Label>
                      <p id={`kind-${option.kind}-help`} className="text-muted-foreground text-xs">
                        {option.help}
                      </p>
                    </div>
                  </div>
                ))}
              </RadioGroup>
            </div>

            {benevolat ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Nombre d'heures" error={errors.hours}>
                    <Input ref={ref('hours')} value={values.hours} onChange={(e) => set({ hours: e.target.value })} inputMode="decimal" autoComplete="off" placeholder="120" disabled={saving} />
                  </Field>
                  <Field label="Taux horaire" error={errors.rate} hint="Kledg ne propose aucun taux. Choisissez une base que vous pouvez justifier et gardez la même d'une année sur l'autre.">
                    <EuroInput ref={ref('rate')} value={values.rateCents} onValueChange={(rateCents) => set({ rateCents })} onErrorChange={setTyped('rate')} placeholder="15,00" disabled={saving} />
                  </Field>
                </div>
                <Field label="Source du taux" error={errors.source}>
                  <Input ref={ref('source')} value={values.source} onChange={(e) => set({ source: e.target.value })} maxLength={MAX_SOURCE_LENGTH} autoComplete="off" placeholder="SMIC horaire brut 2026" disabled={saving} />
                </Field>
              </>
            ) : (
              <>
                <Field label="Montant" error={errors.amount} hint="La valeur que l'association aurait payée à prix du marché.">
                  <EuroInput ref={ref('amount')} value={values.amountCents} onValueChange={(amountCents) => set({ amountCents })} onErrorChange={setTyped('amount')} disabled={saving} />
                </Field>
                <Field label="Description" error={errors.description}>
                  <Input ref={ref('description')} value={values.description} onChange={(e) => set({ description: e.target.value })} maxLength={MAX_DESCRIPTION_LENGTH} autoComplete="off" placeholder="Salle prêtée par la mairie, 12 week-ends" disabled={saving} />
                </Field>
              </>
            )}

            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Field label="Date" error={errors.date} hint="Par défaut, le dernier jour de l'exercice.">
                <DateInput ref={ref('date')} value={values.date} onValueChange={(date) => set({ date })} onErrorChange={setTyped('date')} disabled={saving} />
              </Field>
              {benevolat ? (
                <p className="text-sm sm:pt-7">
                  Destination&nbsp;: <span className="font-mono text-xs">{info.defaultUseAccount}</span> {useLabel}
                </p>
              ) : (
                <Field
                  label="Destination"
                  htmlFor="contribution-use"
                  hint={"À quoi ont servi ces contributions\u00a0: elle place le montant sur une ligne du bloc « Par destination »."}
                >
                  <Select value={values.useAccount} onValueChange={(useAccount) => set({ useAccount: useAccount as UseAccountCode })} disabled={saving}>
                    <SelectTrigger id="contribution-use" {...aria('contribution-use', undefined, true)} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {USE_ACCOUNTS.map((account) => (
                        <SelectItem key={account.code} value={account.code}>
                          {account.code} {account.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </div>

            {benevolat ? (
              <div className="space-y-1">
                <p aria-live="polite" className="text-sm font-medium">
                  Montant valorisé&nbsp;: {check.amountCents === null ? 'à calculer' : formatCentsFr(check.amountCents)}
                </p>
                {errors.amount ? (
                  <p aria-live="polite" className="text-destructive text-sm">
                    {errors.amount}
                  </p>
                ) : null}
              </div>
            ) : null}
            {check.label ? (
              <p className="text-muted-foreground text-xs break-words">Libellé de l&apos;écriture&nbsp;: {check.label}</p>
            ) : null}

            {serverError ? (
              <Alert ref={errorAlert} tabIndex={-1} variant="destructive" role="alert">
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            ) : null}

            <DialogFooter className="max-sm:sticky max-sm:-bottom-6 max-sm:bg-background max-sm:py-2">
              <Button type="button" variant="outline" onClick={() => requestClose(false)} disabled={saving}>
                Annuler
              </Button>
              <Button type="submit" loading={saving}>
                Valoriser
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title={"Abandonner cette contribution\u00a0?"}
        description="Ce que vous avez saisi sera perdu."
        confirmLabel="Abandonner"
        cancelLabel="Continuer la saisie"
        onConfirm={() => {
          setConfirmLeave(false)
          onOpenChange(false)
        }}
      />
    </>
  )
}
