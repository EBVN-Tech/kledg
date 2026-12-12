'use client'

/**
 * "Affecter le résultat": allocation of the previous year's result voted by
 * the shareholders (legal reserve, dividends, other reserves, report à
 * nouveau), or by the general assembly of an association (reserves for the
 * entity project, 1068, and report à nouveau; never dividends), booked in the
 * open year. The plan comes from the server (lib/accounting/result-allocation),
 * recomputed as the amounts change; the dialog only renders it.
 */

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { AmountInput } from '@/components/ui/amount-input'
import { DateInput } from '@/components/ui/date-input'
import { allocatesAsAssociation } from '@/lib/accounting/result-allocation/compute'
import { termsOf } from '@/lib/companies/vocabulary'

interface Plan {
  result: number
  legalReserveRequired: boolean
  legalReserve: number
  distributable: number
  dividends: number
  otherReserves: number
  priorLossesCleared: number
  retainedEarnings: number
  lines: Array<{ code: string; debit: number; credit: number }>
  errors: string[]
}

interface Props {
  companyId: string
  /** The company's legal type: undefined while the company is not loaded (no form, no request until it is), null when not filled in. */
  legalType: string | null | undefined
  fiscalYear: { id: string; year: number; startDate: string; endDate: string } | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
}

const euros = (amount: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(amount)

const PLAN_FAILURE = "Impossible de calculer l'affectation. Vérifiez votre connexion puis réessayez."

/** One "label  amount" row of the summary: the label wraps, the amount never does. */
function SummaryRow({ label, amount, ruled }: { label: string; amount: number; ruled?: boolean }) {
  return (
    <div className={ruled ? 'flex justify-between gap-3 font-medium border-t pt-1' : 'flex justify-between gap-3'}>
      <span>{label}</span>
      <span className="font-mono whitespace-nowrap shrink-0">{euros(amount)}</span>
    </div>
  )
}

export function ResultAllocationDialog({ companyId, legalType, fiscalYear, open, onOpenChange, onDone }: Props) {
  const [date, setDate] = useState('')
  const [dividends, setDividends] = useState<number | null>(0)
  const [otherReserves, setOtherReserves] = useState<number | null>(0)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loading, setLoading] = useState(false)
  const [planFailed, setPlanFailed] = useState(false)
  // Bumped by "Réessayer" to ask for the plan again with the same amounts
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  // The words come from lib/: the dialog only renders them
  const association = allocatesAsAssociation(legalType)
  const terms = termsOf(legalType)
  const formEnabled = legalType !== undefined

  useEffect(() => {
    if (open && fiscalYear && formEnabled) setDate(`${fiscalYear.startDate.slice(0, 4)}-06-30`)
  }, [open, fiscalYear, formEnabled])

  useEffect(() => {
    if (!open || !fiscalYear || !formEnabled) return
    const controller = new AbortController()
    const params = new URLSearchParams()
    if (!association) params.set('dividends', String((dividends ?? 0) / 100))
    params.set('otherReserves', String((otherReserves ?? 0) / 100))
    setLoading(true)
    setPlanFailed(false)
    fetch(`/api/companies/${companyId}/fiscal-years/${fiscalYear.id}/result-allocation?${params}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok || !data.plan) throw new Error('plan')
        setPlan(data.plan)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        // No stale plan left to book: the user retries or changes an amount
        setPlan(null)
        setPlanFailed(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [open, fiscalYear, formEnabled, association, companyId, dividends, otherReserves, attempt])

  const deficit = association && plan !== null && plan.result < 0
  // A déficit is carried to 119, never put in reserve: the field is disabled at zero
  useEffect(() => {
    if (deficit && otherReserves !== 0) setOtherReserves(0)
  }, [deficit, otherReserves])

  const submit = async () => {
    if (!fiscalYear) return
    setSaving(true)
    try {
      const response = await fetch(`/api/companies/${companyId}/fiscal-years/${fiscalYear.id}/result-allocation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          association
            ? { date, otherReserves: (otherReserves ?? 0) / 100 }
            : { date, dividends: (dividends ?? 0) / 100, otherReserves: (otherReserves ?? 0) / 100 }
        ),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        toast.error(data.error || "Impossible d'affecter le résultat")
        return
      }
      toast.success(`Résultat affecté\u00a0: écriture n° ${data.entryNumber}`)
      onOpenChange(false)
      onDone()
    } finally {
      setSaving(false)
    }
  }

  const previousYear = fiscalYear ? Number(fiscalYear.startDate.slice(0, 4)) - 1 : null
  const nothing = plan !== null && plan.result === 0

  if (!formEnabled) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Affecter le résultat {previousYear ?? ''}</DialogTitle>
            <DialogDescription>Cette action enregistre l&apos;affectation du résultat de l&apos;exercice précédent.</DialogDescription>
          </DialogHeader>
          <div aria-busy="true" className="space-y-2">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} autoFocus>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  const reservesLabel = association ? "Réserves pour projet de l'entité (1068)" : 'Autres réserves'
  const reservesHint = deficit
    ? 'Un déficit est reporté à nouveau (compte 119)\u00a0: il ne se met pas en réserve.'
    : "Part de l'excédent que l'assemblée met en réserve pour un projet. Le reste va en report à nouveau."

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Affecter le résultat {previousYear ?? ''}</DialogTitle>
          {association ? (
            <DialogDescription>
              Enregistre la décision de l&apos;assemblée générale sur l&apos;excédent ou le déficit de l&apos;exercice
              précédent&nbsp;: réserves pour projet de l&apos;entité (compte 1068, règlement ANC 2018-06, art. 331-3) et
              report à nouveau. Une association ne distribue pas de résultat (loi du 1er juillet 1901, art. 1).
              L&apos;écriture est validée au journal OD et ne peut plus être modifiée.
            </DialogDescription>
          ) : (
            <DialogDescription>
              Enregistre la décision des associés sur le résultat de l&apos;exercice précédent&nbsp;: réserve légale (5 % du
              bénéfice jusqu&apos;à 10 % du capital pour les SARL, EURL, SA et SAS, Code de commerce art. L. 232-10),
              dividendes (dans la limite du bénéfice distribuable, art. L. 232-11), autres réserves et report à nouveau.
              L&apos;écriture est validée au journal OD et ne peut plus être modifiée.
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="space-y-4">
          <div className={association ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : 'grid grid-cols-1 sm:grid-cols-3 gap-3'}>
            <div className="space-y-1">
              <Label htmlFor="allocation-date">{association ? "Date de l'assemblée générale" : "Date de l'assemblée"}</Label>
              <DateInput id="allocation-date" value={date} onValueChange={setDate} autoFocus />
            </div>
            {!association && (
              <div className="space-y-1">
                <Label htmlFor="allocation-dividends">Dividendes</Label>
                <AmountInput id="allocation-dividends" value={dividends} onValueChange={setDividends} />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="allocation-reserves">{reservesLabel}</Label>
              <AmountInput
                id="allocation-reserves"
                value={otherReserves}
                onValueChange={setOtherReserves}
                disabled={deficit}
                aria-describedby={association ? 'allocation-reserves-hint' : undefined}
              />
              {association && (
                <p id="allocation-reserves-hint" className="text-xs text-muted-foreground">
                  {reservesHint}
                </p>
              )}
            </div>
          </div>

          {loading && !plan && !planFailed && <Skeleton className="h-24 w-full" aria-hidden />}

          <div role="status">
            {plan && !nothing && (
              <div className="rounded-md bg-muted p-3 text-sm space-y-1">
                <SummaryRow
                  label={plan.result >= 0 ? `${terms.profit} à affecter (120)` : `${terms.loss} à reporter (129)`}
                  amount={plan.result}
                />
                {plan.result > 0 && (
                  <>
                    {!association && (
                      <>
                        <SummaryRow
                          label={`Réserve légale (1061)${plan.legalReserveRequired ? '' : '\u00a0: non obligatoire pour cette forme'}`}
                          amount={plan.legalReserve}
                        />
                        <SummaryRow label="Dividendes (457)" amount={plan.dividends} />
                      </>
                    )}
                    <SummaryRow label={association ? "Réserves pour projet de l'entité (1068)" : 'Autres réserves (1068)'} amount={plan.otherReserves} />
                    {plan.priorLossesCleared > 0 && (
                      <SummaryRow label="Apurement du report à nouveau débiteur (119)" amount={plan.priorLossesCleared} />
                    )}
                  </>
                )}
                <SummaryRow label={`Report à nouveau (${plan.retainedEarnings >= 0 ? '110' : '119'})`} amount={plan.retainedEarnings} ruled />
                {plan.result > 0 && !association && (
                  <p className="text-xs text-muted-foreground">Bénéfice distribuable&nbsp;: {euros(plan.distributable)}</p>
                )}
              </div>
            )}
          </div>

          {plan && plan.errors.length > 0 && (
            <Alert variant={nothing ? 'default' : 'destructive'}>
              <AlertDescription>{plan.errors.join(' ')}</AlertDescription>
            </Alert>
          )}

          {planFailed && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{PLAN_FAILURE}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  Réessayer
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Annuler
          </Button>
          <Button
            onClick={submit}
            disabled={
              saving || loading || planFailed || !plan || plan.errors.length > 0 || !date || dividends === null || otherReserves === null
            }
          >
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Affecter le résultat
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
