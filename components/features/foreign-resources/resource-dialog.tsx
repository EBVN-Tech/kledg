'use client'

import * as React from 'react'
import Link from 'next/link'
import { Info } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { AmountInput } from '@/components/ui/amount-input'
import { Autocomplete, AutocompleteItem } from '@/components/ui/autocomplete'
import { Button } from '@/components/ui/button'
import { CommandEmpty } from '@/components/ui/command'
import { DateInput } from '@/components/ui/date-input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog, Field, HelpTip } from '@/components/shared'
import { sendJson } from '@/components/features/year-end/shared'
import { countryName } from '@/lib/foreign-resources/countries'
import {
  CHANNELS,
  CHANNEL_LABELS,
  CONTRIBUTOR_KINDS,
  CONTRIBUTOR_KIND_LABELS,
  NATURE_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  isCashNature,
  isKindNature,
  refusedCountryMessage,
  type Channel,
  type Nature,
} from '@/lib/foreign-resources/kinds'
import type { StatementResource } from '@/lib/foreign-resources/statement'
import { AMOUNT_ERRORS, amountTooLargeMessage, formatCentsFr } from '@/lib/utils/money'
import {
  asksPaymentMethod,
  asksPeriodEnd,
  initialValues,
  mentionsOf,
  offeredCountries,
  offeredNatures,
  validateResource,
  type ResourceField,
  type ResourceValues,
  type TypedErrors,
  type YearBounds,
} from './resource-form'

const SAVE_FALLBACK = "La ressource n'a pas été enregistrée. Réessayez dans un instant."
const NOTE =
  "Une somme d'argent ou un apport en fonds propres s'enregistre depuis son écriture\u00a0: ouvrez l'écriture, puis «\u00a0Ajouter\u00a0» dans la carte «\u00a0Ressource de l'étranger\u00a0»."
const CHANNEL_HELP: Record<Channel, string> = {
  direct: "Le contributeur étranger l'a versée ou fournie lui-même à l'association.",
  indirect: "Elle est passée par un intermédiaire, et l'association ne pouvait pas ignorer sa véritable origine.",
}
/** The groups of the nature list. */
const NATURE_GROUPS: ReadonlyArray<{ label: string; includes: (nature: Nature) => boolean }> = [
  { label: "Somme d'argent", includes: isCashNature },
  { label: 'Avantage en nature', includes: isKindNature },
  { label: 'Fonds propres', includes: (nature) => nature === 'equity' },
]
/** The payment method of own funds is optional: the item that leaves it out. */
const UNSPECIFIED = 'none'
/** Long labels wrap in the closed list instead of being cut. */
const WRAPPING_TRIGGER = 'h-auto min-h-9 w-full text-left whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none'

export interface DialogRequest {
  /** The record being changed; null to add one. */
  record: StatementResource | null
  entry: { id: string; number: string; status: 'draft' | 'validated' } | null
  /** What a new record starts with. */
  prefill?: { date: string; amountCents: number | null }
  /** What the entry can take, this record included; null when it is not known or there is no entry. */
  maxCents: number | null
}

interface ResourceDialogProps {
  companyId: string
  fiscalYear: YearBounds & { id: string }
  request: DialogRequest
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called once the record is written, to reload the list. */
  onSaved: () => void
  /** Gives the focus back to what opened the dialog. */
  returnFocus: () => void
}

/** AmountInput followed by the euro sign. Field wires its id and aria attributes on this component, which hands them to the input. */
const EuroInput = React.forwardRef<HTMLInputElement, React.ComponentProps<typeof AmountInput>>(function EuroInput(props, ref) {
  return (
    <div className="flex items-center gap-2">
      <AmountInput ref={ref} {...props} />
      <span aria-hidden>€</span>
    </div>
  )
})

function Choices<T extends string>({
  field,
  label,
  help,
  options,
  value,
  onChange,
  error,
}: {
  field: ResourceField
  label: string
  help?: React.ReactNode
  options: ReadonlyArray<{ value: T; label: string; help?: string }>
  value: T | null
  onChange: (value: T) => void
  error?: string
}) {
  const id = `foreign-resource-${field}`
  return (
    <div data-field={field} className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Label id={`${id}-label`}>{label}</Label>
        {help}
      </div>
      <RadioGroup
        aria-labelledby={`${id}-label`}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-invalid={error ? true : undefined}
        value={value ?? ''}
        onValueChange={(picked) => options.filter((o) => o.value === picked).forEach((o) => onChange(o.value))}
        className="gap-2"
      >
        {options.map((option) => (
          <div key={option.value} className="flex items-start gap-2">
            <RadioGroupItem value={option.value} id={`${id}-${option.value}`} aria-describedby={option.help ? `${id}-${option.value}-help` : undefined} className="mt-0.5" />
            <div className="space-y-0.5">
              <Label htmlFor={`${id}-${option.value}`}>{option.label}</Label>
              {option.help ? (
                <p id={`${id}-${option.value}-help`} className="text-muted-foreground text-xs">
                  {option.help}
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </RadioGroup>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** The State of the contributor. Autocomplete takes no description: a group around it carries the hint and the error. */
function StateField({
  value,
  contributorKind,
  onChange,
  disabled,
  error,
}: {
  value: string
  contributorKind: ResourceValues['contributorKind']
  onChange: (code: string) => void
  disabled: boolean
  error?: string
}) {
  const countries = React.useMemo(() => offeredCountries(contributorKind), [contributorKind])
  const id = 'foreign-resource-country'
  return (
    <div data-field="country" className="space-y-2">
      <Label id={`${id}-label`} htmlFor={id}>
        État du contributeur
      </Label>
      <div role="group" aria-labelledby={`${id}-label`} aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}>
        <Autocomplete id={id} label="État du contributeur" placeholder="ex. Suisse" selectedLabel={value ? countryName(value) : undefined} disabled={disabled}>
          <CommandEmpty>Aucun État trouvé.</CommandEmpty>
          {countries.map((country) => (
            <AutocompleteItem key={country.code} value={country.code} keywords={[country.name, country.search]} onSelect={() => onChange(country.code)}>
              {country.name}
            </AutocompleteItem>
          ))}
        </Autocomplete>
      </div>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        L&apos;État étranger lui-même, celui du siège de la personne morale, ou celui de la résidence fiscale de la personne physique.
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Adds or changes a resource received from abroad (UX spec of KL-245). Mount
 * it anew for each opening (a `key`): it starts from its request. Nothing typed
 * is lost on an error; leaving a changed form asks first.
 */
export function ResourceDialog({ companyId, fiscalYear, request, open, onOpenChange, onSaved, returnFocus }: ResourceDialogProps) {
  const { record, entry, maxCents } = request
  const [start] = React.useState(() => initialValues(record, request.prefill))
  const [values, setValues] = React.useState<ResourceValues>(start)
  const [typed, setTyped] = React.useState<TypedErrors>({})
  const [submitted, setSubmitted] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [serverError, setServerError] = React.useState<string | null>(null)
  const [confirmLeave, setConfirmLeave] = React.useState(false)
  const sending = React.useRef(false)
  const form = React.useRef<HTMLFormElement>(null)
  const errorAlert = React.useRef<HTMLDivElement>(null)

  // The focused control is disabled while saving: after a refusal the focus goes to the message
  React.useEffect(() => {
    if (serverError) errorAlert.current?.focus()
  }, [serverError])

  const check = validateResource(values, { year: fiscalYear, entryId: entry?.id ?? null, maxCents, typed })
  const refusedState = values.country ? refusedCountryMessage(values.country, values.contributorKind) : null
  // Errors appear after a first submit, then follow the typing. An unreadable text and a refused State show at once
  const errors: typeof check.errors = submitted ? check.errors : { ...typed, ...(refusedState ? { country: refusedState } : {}) }
  const set = (patch: Partial<ResourceValues>) => setValues((current) => ({ ...current, ...patch }))
  const setTypedError = (field: keyof TypedErrors) => (message: string | null) =>
    setTyped((current) => ({ ...current, [field]: (message === AMOUNT_ERRORS.tooLarge ? amountTooLargeMessage() : message) ?? undefined }))

  const nature = values.nature
  const kind = asksPeriodEnd(nature)
  const equity = nature === 'equity'
  const natures = offeredNatures(entry !== null, record?.nature ?? null)

  function requestClose(next: boolean) {
    if (next || sending.current) return
    const changed = JSON.stringify(values) !== JSON.stringify(start) || Object.values(typed).some(Boolean)
    if (changed) setConfirmLeave(true)
    else onOpenChange(false)
  }

  const focusField = (field: ResourceField) => {
    const scope = `[data-field="${field}"]`
    form.current?.querySelector<HTMLElement>(`${scope} input, ${scope} [role="radio"], ${scope} [role="combobox"]`)?.focus()
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (sending.current) return
    setSubmitted(true)
    setServerError(null)
    if (check.firstInvalid) {
      focusField(check.firstInvalid)
      return
    }
    sending.current = true
    setSaving(true)
    try {
      if (record) {
        await sendJson(`/api/foreign-resources/${record.id}`, 'PATCH', mentionsOf(values), SAVE_FALLBACK)
      } else {
        const body = { companyId, fiscalYearId: fiscalYear.id, entryId: entry?.id ?? null, ...mentionsOf(values) }
        await sendJson('/api/foreign-resources', 'POST', body, SAVE_FALLBACK)
      }
      toast.success(record ? "Ressource de l'étranger modifiée" : "Ressource de l'étranger enregistrée")
      onOpenChange(false)
      onSaved()
    } catch (e) {
      setServerError(e instanceof Error ? e.message : SAVE_FALLBACK)
    } finally {
      sending.current = false
      setSaving(false)
    }
  }

  const title = record ? "Modifier la ressource de l'étranger" : entry ? "Ajouter une ressource de l'étranger" : 'Ajouter un avantage en nature'
  const amountHint = [kind ? "La valeur estimée de l'avantage." : null, maxCents !== null ? `${formatCentsFr(maxCents)} au maximum sur cette écriture.` : null]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      <Dialog open={open} onOpenChange={requestClose}>
        <DialogContent
          className="max-w-xl"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            const first = '[data-field="contributorKind"] [role="radio"]'
            ;(form.current?.querySelector<HTMLElement>(`${first}[aria-checked="true"]`) ?? form.current?.querySelector<HTMLElement>(first))?.focus()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            returnFocus()
          }}
        >
          <form ref={form} onSubmit={submit} noValidate className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>Kledg n&apos;enregistre pas le nom du contributeur.</DialogDescription>
              {entry ? (
                <p className="text-muted-foreground text-sm">
                  {entry.status === 'validated' ? `Écriture n° ${entry.number}.` : "Écriture en brouillon\u00a0: la ressource comptera une fois l'écriture validée."}
                </p>
              ) : null}
            </DialogHeader>

            {entry ? null : (
              <Alert>
                <Info aria-hidden />
                <AlertDescription>
                  <p>{NOTE}</p>
                  <Link href={`/${companyId}/entries`} className="text-link underline underline-offset-4">
                    Voir les écritures
                  </Link>
                </AlertDescription>
              </Alert>
            )}

            <fieldset disabled={saving} className="grid min-w-0 gap-4">
              <Choices
                field="contributorKind"
                label="Personnalité juridique"
                help={
                  <HelpTip term="Personnalité juridique">
                    Ce qu&apos;est le contributeur, celui qui a donné, prêté ou fourni la ressource. Une association, une église ou une entreprise est une personne morale.
                  </HelpTip>
                }
                options={CONTRIBUTOR_KINDS.map((value) => ({ value, label: CONTRIBUTOR_KIND_LABELS[value] }))}
                value={values.contributorKind}
                onChange={(contributorKind) => set({ contributorKind })}
                error={errors.contributorKind}
              />

              <div className="grid items-start gap-4 sm:grid-cols-2">
                <StateField value={values.country} contributorKind={values.contributorKind} onChange={(country) => set({ country })} disabled={saving} error={errors.country} />
                <div data-field="nature">
                  <Field label="Nature" htmlFor="foreign-resource-nature" error={errors.nature}>
                    <Select value={nature ?? ''} onValueChange={(picked) => set({ nature: natures.find((n) => n === picked) ?? null })} disabled={saving}>
                      <SelectTrigger
                        id="foreign-resource-nature"
                        aria-describedby={errors.nature ? 'foreign-resource-nature-error' : undefined}
                        aria-invalid={errors.nature ? true : undefined}
                        className={WRAPPING_TRIGGER}
                      >
                        <SelectValue placeholder="Choisir une nature" />
                      </SelectTrigger>
                      <SelectContent>
                        {NATURE_GROUPS.filter((group) => natures.some(group.includes)).map((group) => (
                          <SelectGroup key={group.label}>
                            <SelectLabel>{group.label}</SelectLabel>
                            {natures.filter(group.includes).map((value) => (
                              <SelectItem key={value} value={value}>
                                {NATURE_LABELS[value]}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </div>

              <Choices
                field="channel"
                label="Direct ou indirect"
                options={CHANNELS.map((value) => ({ value, label: CHANNEL_LABELS[value], help: CHANNEL_HELP[value] }))}
                value={values.channel}
                onChange={(channel) => set({ channel })}
                error={errors.channel}
              />

              {asksPaymentMethod(nature) ? (
                <div data-field="paymentMethod">
                  <Field label="Mode de paiement" htmlFor="foreign-resource-payment" optional={equity} error={errors.paymentMethod}>
                    <Select
                      value={values.paymentMethod ?? ''}
                      onValueChange={(picked) => set({ paymentMethod: PAYMENT_METHODS.find((m) => m === picked) ?? null })}
                      disabled={saving}
                    >
                      <SelectTrigger
                        id="foreign-resource-payment"
                        aria-describedby={errors.paymentMethod ? 'foreign-resource-payment-error' : undefined}
                        aria-invalid={errors.paymentMethod ? true : undefined}
                        className="w-full"
                      >
                        <SelectValue placeholder="Choisir un mode de paiement" />
                      </SelectTrigger>
                      <SelectContent>
                        {equity ? <SelectItem value={UNSPECIFIED}>Non précisé</SelectItem> : null}
                        {PAYMENT_METHODS.map((value) => (
                          <SelectItem key={value} value={value}>
                            {PAYMENT_METHOD_LABELS[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              ) : null}

              <div className="grid items-start gap-4 sm:grid-cols-2">
                <div data-field="date">
                  <Field label="Date" error={errors.date} hint={kind ? 'Pour une mise à disposition, le premier jour de la période.' : undefined}>
                    <DateInput value={values.date} onValueChange={(date) => set({ date })} onErrorChange={setTypedError('date')} disabled={saving} />
                  </Field>
                </div>
                {kind ? (
                  <div data-field="periodEnd">
                    <Field label="Fin de la période" optional error={errors.periodEnd} hint="Seulement si l'avantage dure plusieurs jours, par exemple un local prêté.">
                      <DateInput value={values.periodEnd} onValueChange={(periodEnd) => set({ periodEnd })} onErrorChange={setTypedError('periodEnd')} disabled={saving} />
                    </Field>
                  </div>
                ) : null}
                <div data-field="amount">
                  <Field label={kind ? 'Valeur' : 'Montant'} error={errors.amount} hint={amountHint || undefined}>
                    <EuroInput value={values.amountCents} onValueChange={(amountCents) => set({ amountCents })} onErrorChange={setTypedError('amount')} disabled={saving} />
                  </Field>
                </div>
              </div>
            </fieldset>

            {serverError ? (
              <Alert ref={errorAlert} tabIndex={-1} variant="destructive">
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            ) : null}

            <DialogFooter className="max-sm:sticky max-sm:-bottom-6 max-sm:bg-background max-sm:py-2">
              <Button type="button" variant="outline" onClick={() => requestClose(false)} disabled={saving}>
                Annuler
              </Button>
              <Button type="submit" loading={saving}>
                Enregistrer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title={'Abandonner cette saisie\u00a0?'}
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
