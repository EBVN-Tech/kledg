'use client'

import * as React from 'react'

import { AmountInput } from '@/components/ui/amount-input'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Amount, Field, formatAmount } from '@/components/shared'
import { sendJson } from '@/components/features/year-end/shared'
import { fundEntryDescription, fundEntryLines } from '@/lib/dedicated-funds/fund-entry'
import { AMOUNT_REQUIRED_MESSAGE, checkClosureAmount, type ClosureKind, type ClosureProposal } from '@/lib/dedicated-funds/proposal'
import { formatIsoDateFr } from '@/lib/utils/date'

export type OpenProposal = Extract<ClosureProposal, { kind: ClosureKind }>

export interface FundEntryTarget {
  companyId: string
  fiscalYearId: string
  /** Last day of the fiscal year, the date of the entry. */
  endDate: string
  tagId: string
  name: string
  proposal: OpenProposal
}

const FALLBACK = "L'écriture n'a pas été préparée. Réessayez dans un instant."
const euros = (cents: number) => cents / 100

const COPY = {
  report: {
    title: 'Préparer le report en fonds dédiés',
    field: 'Montant à reporter',
    hint: (proposal: number, max: number) =>
      `Proposition de Kledg\u00a0: ${formatAmount(euros(proposal))}, soit le résultat de l'exercice du projet. Maximum\u00a0: ${formatAmount(euros(max))} (ressources étiquetées de l'exercice). Corrigez-le si la convention du financeur répartit la subvention sur plusieurs exercices.`,
  },
  utilisation: {
    title: "Préparer l'utilisation de fonds dédiés",
    field: 'Montant à utiliser',
    hint: (proposal: number, max: number) =>
      `Proposition de Kledg\u00a0: ${formatAmount(euros(proposal))}, soit les charges non couvertes par les ressources du projet. Maximum\u00a0: ${formatAmount(euros(max))} (fonds disponible à l'ouverture).`,
  },
} as const

function Recap({ target, amountCents }: { target: FundEntryTarget; amountCents: number }) {
  const { kind, nature } = target.proposal
  const lines = fundEntryLines(kind, nature, amountCents)
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Projet</dt>
        <dd className="break-words">{target.name}</dd>
        <dt className="text-muted-foreground">Journal</dt>
        <dd>Opérations diverses (OD)</dd>
        <dt className="text-muted-foreground">Date</dt>
        <dd>{formatIsoDateFr(target.endDate)}</dd>
        <dt className="text-muted-foreground">Libellé</dt>
        <dd className="break-words">{fundEntryDescription(kind, target.name)}</dd>
      </dl>
      <Table>
        <TableCaption className="sr-only">Lignes de l&apos;écriture</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Compte</TableHead>
            <TableHead scope="col" numeric>
              Débit
            </TableHead>
            <TableHead scope="col" numeric>
              Crédit
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line) => (
            <TableRow key={line.code}>
              <TableCell className="whitespace-normal">
                <span className="font-mono text-xs">{line.code}</span> {line.label}{' '}
                {line.tagged ? <span className="text-muted-foreground block text-xs break-words">étiquetée {target.name}</span> : null}
              </TableCell>
              <TableCell numeric className="whitespace-nowrap">
                {line.debitCents > 0 ? <Amount value={euros(line.debitCents)} /> : null}
              </TableCell>
              <TableCell numeric className="whitespace-nowrap">
                {line.creditCents > 0 ? <Amount value={euros(line.creditCents)} /> : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function DialogBody({ target, onClose, onPrepared }: { target: FundEntryTarget; onClose: () => void; onPrepared: (tagId: string) => void }) {
  const { proposal } = target
  const copy = COPY[proposal.kind]
  const [amountCents, setAmountCents] = React.useState<number | null>(proposal.amountCents)
  const [fieldError, setFieldError] = React.useState<string | null>(null)
  const [apiError, setApiError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const field = React.useRef<HTMLInputElement>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (saving) return
    const refused = amountCents === null ? AMOUNT_REQUIRED_MESSAGE : checkClosureAmount(proposal.kind, amountCents, proposal.maxCents)
    if (refused || amountCents === null) {
      setFieldError(refused)
      field.current?.focus()
      return
    }
    setFieldError(null)
    setApiError(null)
    setSaving(true)
    try {
      await sendJson('/api/dedicated-funds/entries', 'POST', { companyId: target.companyId, fiscalYearId: target.fiscalYearId, tagId: target.tagId, kind: proposal.kind, amountCents }, FALLBACK)
      onPrepared(target.tagId)
      onClose()
    } catch (e) {
      setApiError(e instanceof Error ? e.message : FALLBACK)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>Kledg prépare une écriture en brouillon, que vous vérifiez puis validez. Rien n&apos;est comptabilisé avant la validation.</DialogDescription>
      </DialogHeader>
      <form id="fund-entry-form" onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <Field label={copy.field} htmlFor="fund-entry-amount" required error={fieldError ?? undefined} hint={copy.hint(proposal.amountCents, proposal.maxCents)}>
          <AmountInput ref={field} id="fund-entry-amount" value={amountCents} onValueChange={setAmountCents} disabled={saving} />
        </Field>
        <Recap target={target} amountCents={amountCents ?? 0} />
        {apiError ? (
          <p className="text-destructive text-sm" role="alert">
            {apiError}
          </p>
        ) : null}
      </form>
      <DialogFooter className="max-sm:bg-background max-sm:sticky max-sm:-bottom-6 max-sm:z-10 max-sm:-mx-6 max-sm:border-t max-sm:px-6 max-sm:py-3">
        <Button variant="outline" onClick={onClose} disabled={saving}>
          Annuler
        </Button>
        <Button type="submit" form="fund-entry-form" loading={saving}>
          Préparer l&apos;écriture
        </Button>
      </DialogFooter>
    </>
  )
}

/** Amount and recap of the draft entry of a report or a utilisation of a fund (UX spec of KL-130). */
export function FundEntryDialog({
  target,
  onClose,
  onPrepared,
  onCloseAutoFocus,
}: {
  target: FundEntryTarget | null
  onClose: () => void
  onPrepared: (tagId: string) => void
  /** The dialog has no trigger element: the caller gives the focus back to the button that opened it. */
  onCloseAutoFocus: (event: Event) => void
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl" onCloseAutoFocus={onCloseAutoFocus}>{target ? <DialogBody target={target} onClose={onClose} onPrepared={onPrepared} /> : null}</DialogContent>
    </Dialog>
  )
}
