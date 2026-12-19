'use client'

import * as React from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Field, HelpTip, useConfirm } from '@/components/shared'
import { responseError } from '@/hooks/use-cursor-list'
import {
  RATE_MESSAGES,
  VOLUNTEER_VEHICLE_CLASSES,
  VOLUNTEER_VEHICLE_LABELS,
  formatRate,
  parseRateText,
  sourceError,
  yearError,
  type VolunteerVehicleClass,
} from '@/lib/expense-reports/volunteer-mileage-rate-rules'

/**
 * « Barème des bénévoles »: the rate per km of each class of vehicle that an
 * association reimburses its volunteers, year by year, with its source
 * (UX spec of KL-135). Kledg proposes no value: every field but the year
 * starts empty. The rules and messages are shared with the API
 * (lib/expense-reports/volunteer-mileage-rate-rules.ts, client safe).
 */

const URL_RATES = '/api/expense-reports/volunteer-mileage-rates'
const KM = '\u00a0€\u00a0/\u00a0km'
const NO_RIGHT = 'Votre rôle ne permet pas de gérer le barème des bénévoles.'
const NOTHING_FILLED = 'Saisissez le taux et la source d’au moins un type de véhicule.'
const RATE_MISSING = 'Indiquez le taux au km.'
const FALLBACK = 'L’enregistrement n’a pas abouti. Réessayez.'
/** The partial save message: « Le barème Voiture de 2026 est enregistré, mais pas celui des deux-roues ». */
const SAVED_LABEL: Record<VolunteerVehicleClass, string> = { CAR: 'Voiture', TWO_WHEELER: 'des deux-roues' }
const FAILED_LABEL: Record<VolunteerVehicleClass, string> = { CAR: 'celui de la voiture', TWO_WHEELER: 'celui des deux-roues' }

interface StoredRate {
  year: number
  vehicleClass: VolunteerVehicleClass
  rateMilli: number
  source: string
}
interface YearRates {
  year: number
  rates: StoredRate[]
}

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; years: YearRates[] }

interface Draft {
  rate: string
  source: string
}
type Drafts = Record<VolunteerVehicleClass, Draft>
type FieldKey = 'year' | `${VolunteerVehicleClass}.rate` | `${VolunteerVehicleClass}.source`
type Errors = Partial<Record<FieldKey, string>>

const EMPTY: Drafts = { CAR: { rate: '', source: '' }, TWO_WHEELER: { rate: '', source: '' } }
const FIELD_ORDER: FieldKey[] = ['year', 'CAR.rate', 'CAR.source', 'TWO_WHEELER.rate', 'TWO_WHEELER.source']

const currentYear = () => String(new Date().getFullYear())

const fieldId = (key: FieldKey) => (key === 'year' ? 'volunteer-rate-year' : key.endsWith('.rate') ? `volunteer-rate-${key.split('.')[0]}` : `volunteer-source-${key.split('.')[0]}`)
const focusField = (key: FieldKey) => document.getElementById(fieldId(key))?.focus()

/** What the form refuses, field by field (the API checks the same rules again). */
function validate(year: string, drafts: Drafts): Errors {
  const errors: Errors = {}
  const yearProblem = /^\d{4}$/.test(year.trim()) ? yearError(Number(year.trim())) : RATE_MESSAGES.year
  if (yearProblem) errors.year = yearProblem
  const filled = VOLUNTEER_VEHICLE_CLASSES.filter((cls) => drafts[cls].rate.trim() !== '' || drafts[cls].source.trim() !== '')
  if (filled.length === 0) errors['CAR.rate'] = NOTHING_FILLED
  for (const cls of filled) {
    const { rate, source } = drafts[cls]
    if (rate.trim() === '') errors[`${cls}.rate`] = RATE_MISSING
    else {
      const parsed = parseRateText(rate)
      if (!parsed.ok) errors[`${cls}.rate`] = parsed.error
    }
    const sourceProblem = sourceError(source)
    if (sourceProblem) errors[`${cls}.source`] = sourceProblem
  }
  return errors
}

/** The input and its unit, for `Field` to wire its id and aria attributes onto the input itself. */
function RateInput(props: React.ComponentProps<typeof Input>) {
  return (
    <div className="flex items-center gap-2">
      <Input {...props} />
      <span aria-hidden className="text-muted-foreground shrink-0 text-sm whitespace-nowrap">
        € / km
      </span>
    </div>
  )
}

async function putRate(companyId: string, year: number, vehicleClass: VolunteerVehicleClass, rateMilli: number, source: string) {
  const response = await fetch(URL_RATES, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ companyId, year, vehicleClass, rate: rateMilli / 1000, source }),
  })
  if (response.status === 403) throw new Error(NO_RIGHT)
  if (!response.ok) throw new Error(await responseError(response, FALLBACK))
}

export function VolunteerRatesSection({ companyId }: { companyId: string }) {
  const { confirm, dialog } = useConfirm()
  const [load, setLoad] = React.useState<Load>({ status: 'loading' })
  const [version, setVersion] = React.useState(0)
  const [year, setYear] = React.useState(currentYear)
  const [editing, setEditing] = React.useState<number | null>(null)
  const [drafts, setDrafts] = React.useState<Drafts>(EMPTY)
  const [errors, setErrors] = React.useState<Errors>({})
  const [busy, setBusy] = React.useState(false)
  const busyRef = React.useRef(false)
  const focusYearNext = React.useRef(false)
  const [editNonce, setEditNonce] = React.useState(0)

  React.useEffect(() => {
    let cancelled = false
    fetch(`${URL_RATES}?${new URLSearchParams({ companyId }).toString()}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ years: YearRates[] }>) : Promise.reject(new Error(`rates ${r.status}`))))
      .then(({ years }) => {
        if (!cancelled) setLoad({ status: 'ready', years })
      })
      .catch(() => {
        if (!cancelled) setLoad({ status: 'failed' })
      })
    return () => {
      cancelled = true
    }
  }, [companyId, version])

  const years = load.status === 'ready' ? load.years : []
  const ready = load.status === 'ready'

  // Focus goes back to Année once the list is loaded and no save is running (after a save or a retry)
  React.useEffect(() => {
    if (!ready || busy || !focusYearNext.current) return
    focusYearNext.current = false
    focusField('year')
  }, [ready, busy, version])

  React.useEffect(() => {
    if (editNonce > 0) focusField('CAR.rate')
  }, [editNonce])

  const retry = () => {
    focusYearNext.current = true
    setLoad({ status: 'loading' })
    setVersion((v) => v + 1)
  }
  const reload = () => setVersion((v) => v + 1)

  const setDraft = (cls: VolunteerVehicleClass, patch: Partial<Draft>) => setDrafts((current) => ({ ...current, [cls]: { ...current[cls], ...patch } }))

  const startEdit = (row: YearRates) => {
    const next: Drafts = { CAR: { rate: '', source: '' }, TWO_WHEELER: { rate: '', source: '' } }
    for (const stored of row.rates) next[stored.vehicleClass] = { rate: formatRate(stored.rateMilli), source: stored.source }
    setErrors({})
    setDrafts(next)
    setYear(String(row.year))
    setEditing(row.year)
    setEditNonce((n) => n + 1)
  }
  const stopEdit = () => {
    setEditing(null)
    setErrors({})
    setDrafts(EMPTY)
    setYear(currentYear())
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busyRef.current || !ready) return
    const found = validate(year, drafts)
    setErrors(found)
    const firstInvalid = FIELD_ORDER.find((key) => found[key])
    if (firstInvalid) {
      focusField(firstInvalid)
      return
    }
    const target = Number(year.trim())
    if (editing === null && years.some((row) => row.year === target)) {
      const replace = await confirm({
        title: `Remplacer le barème ${target}\u00a0?`,
        description: `Les taux et les sources de ${target} sont remplacés par ceux que vous venez de saisir.`,
        confirmLabel: 'Remplacer',
      })
      if (!replace) return
    }
    busyRef.current = true
    setBusy(true)
    const saved: VolunteerVehicleClass[] = []
    try {
      for (const cls of VOLUNTEER_VEHICLE_CLASSES) {
        const { rate, source } = drafts[cls]
        if (rate.trim() === '' && source.trim() === '') continue
        const parsed = parseRateText(rate)
        if (!parsed.ok) continue
        try {
          await putRate(companyId, target, cls, parsed.rateMilli, source)
        } catch (error) {
          const message = (error as Error).message
          const [done] = saved
          toast.error(done ? `Le barème ${SAVED_LABEL[done]} de ${target} est enregistré, mais pas ${FAILED_LABEL[cls]}\u00a0: ${message}` : message)
          if (saved.length > 0) reload()
          return
        }
        saved.push(cls)
      }
      toast.success(`Barème ${target} enregistré`)
      stopEdit()
      focusYearNext.current = true
      reload()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const typedYear = /^\d{4}$/.test(year.trim()) ? Number(year.trim()) : null
  const collision = editing === null && typedYear !== null && years.some((row) => row.year === typedYear)
  const yearHint =
    editing !== null
      ? 'L’année ne change pas\u00a0: ajoutez un autre barème pour une autre année.'
      : collision
        ? `Un barème existe déjà pour ${typedYear}\u00a0: l’enregistrer le remplace.`
        : undefined
  const title = editing === null ? 'Ajouter un barème' : `Modifier le barème ${editing}`
  const saveLabel = editing === null ? 'Enregistrer le barème' : `Enregistrer le barème ${editing}`

  return (
    <Card>
      {dialog}
      <CardHeader>
        <div className="flex items-center gap-1.5">
          <CardTitle role="heading" aria-level={2}>
            Barème des bénévoles
          </CardTitle>
          <HelpTip term="Barème des bénévoles">
            Aucun barème officiel des bénévoles n’est publié depuis 2022&nbsp;: Kledg n’en connaît aucun et ne propose aucun taux. C’est votre association qui fixe le sien et indique d’où il vient. Le
            barème des salariés ne s’applique pas aux bénévoles.
          </HelpTip>
        </div>
        <CardDescription>Le taux au km que votre association rembourse à ses bénévoles pour un trajet avec leur véhicule personnel, année par année.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {load.status === 'loading' ? (
          <div aria-busy="true">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : load.status === 'failed' ? (
          <div className="text-destructive flex flex-wrap items-center gap-3 text-sm">
            <p role="alert">Le barème des bénévoles n’a pas pu être chargé. Réessayez.</p>
            <Button type="button" size="sm" variant="outline" onClick={retry}>
              Réessayer
            </Button>
          </div>
        ) : (
          <>
            {years.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Aucun barème saisi. Kledg ne propose aucun taux&nbsp;: sans barème pour l’année d’un trajet, ce trajet est refusé sur la note d’un bénévole. Saisissez celui de votre association ci-dessous.
              </p>
            ) : (
              <ul className="divide-y rounded-md border">
                {years.map((row) => (
                  <li key={row.year} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-semibold">{row.year}</p>
                      {VOLUNTEER_VEHICLE_CLASSES.map((cls) => {
                        const stored = row.rates.find((r) => r.vehicleClass === cls)
                        return (
                          <p key={cls} className="text-muted-foreground text-xs break-words">
                            {VOLUNTEER_VEHICLE_LABELS[cls]}
                            {stored ? `\u00a0: ${formatRate(stored.rateMilli)}${KM}, source\u00a0: ${stored.source}` : '\u00a0: non renseigné'}
                          </p>
                        )
                      })}
                    </div>
                    <Button type="button" size="xs" variant="outline" aria-label={`Modifier le barème ${row.year}`} onClick={() => startEdit(row)} disabled={busy}>
                      Modifier
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={submit} noValidate className="space-y-4">
              <h3 className="text-sm font-medium">{title}</h3>
              <div className="max-w-40">
                <Field label="Année" htmlFor={fieldId('year')} error={errors.year} hint={yearHint}>
                  <Input
                    id={fieldId('year')}
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    inputMode="numeric"
                    autoComplete="off"
                    readOnly={editing !== null}
                    disabled={busy}
                  />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {VOLUNTEER_VEHICLE_CLASSES.map((cls) => (
                  <fieldset key={cls} className="min-w-0 space-y-3 rounded-md border p-3">
                    <legend className="px-1 text-sm font-medium">{VOLUNTEER_VEHICLE_LABELS[cls]}</legend>
                    <Field label="Taux au km" htmlFor={fieldId(`${cls}.rate`)} error={errors[`${cls}.rate`]} hint="En euros, jusqu’à 3 décimales.">
                      <RateInput
                        id={fieldId(`${cls}.rate`)}
                        value={drafts[cls].rate}
                        onChange={(e) => setDraft(cls, { rate: e.target.value })}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="ex. 0,335"
                        disabled={busy}
                      />
                    </Field>
                    <Field label="Source" htmlFor={fieldId(`${cls}.source`)} error={errors[`${cls}.source`]} hint="Qui a fixé ce taux, et quand. Elle reste affichée avec le taux.">
                      <Input
                        id={fieldId(`${cls}.source`)}
                        value={drafts[cls].source}
                        onChange={(e) => setDraft(cls, { source: e.target.value })}
                        autoComplete="off"
                        placeholder="ex. décision du bureau du 12/01/2026"
                        disabled={busy}
                      />
                    </Field>
                  </fieldset>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">Laissez un type de véhicule vide si vos bénévoles ne l’utilisent pas&nbsp;: un trajet de ce type sera refusé.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" loading={busy}>
                  {saveLabel}
                </Button>
                {editing !== null ? (
                  <Button type="button" size="sm" variant="outline" onClick={stopEdit} disabled={busy}>
                    Annuler
                  </Button>
                ) : null}
              </div>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  )
}
