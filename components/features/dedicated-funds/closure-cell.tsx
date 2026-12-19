'use client'

import Link from 'next/link'

import { Button } from '@/components/ui/button'
import { Amount, StatusBadge } from '@/components/shared'
import type { ClosureEntryView, DedicatedFundRow, DedicatedFundsReport } from '@/lib/dedicated-funds/get-dedicated-funds.service'
import type { ClosureKind } from '@/lib/dedicated-funds/proposal'
import type { OpenProposal } from './fund-entry-dialog'

const euros = (cents: number) => cents / 100
const ofKind = (kind: ClosureKind) => (kind === 'report' ? 'de report' : "de l'utilisation")
const muted = 'text-muted-foreground text-xs'

function EntryLine({ entry, fund, companyId }: { entry: ClosureEntryView; fund: DedicatedFundRow; companyId: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-muted-foreground">
        {entry.kind === 'report' ? 'Report de' : 'Utilisation de'} <Amount value={euros(entry.amountCents)} />
      </span>{' '}
      <StatusBadge tone={entry.status === 'draft' ? 'warning' : 'success'}>{entry.status === 'draft' ? 'Brouillon' : 'Validée'}</StatusBadge>{' '}
      <Link
        id={`closure-link-${fund.tagId}-${entry.entryId}`}
        data-closure-link={fund.tagId}
        href={`/${companyId}/entries/${entry.entryId}`}
        aria-label={`Voir l'écriture ${ofKind(entry.kind)}, ${fund.name}`}
        className="text-link text-sm underline-offset-4 hover:underline"
      >
        Voir l&apos;écriture
      </Link>
    </span>
  )
}

/** What a project row offers at the closing, the first case that applies (UX spec of KL-130). */
export function ClosureCell({
  fund,
  report,
  companyId,
  canCreate,
  onPrepare,
}: {
  fund: DedicatedFundRow
  report: DedicatedFundsReport
  companyId: string
  canCreate: boolean
  onPrepare: (fund: DedicatedFundRow, proposal: OpenProposal) => void
}) {
  const { entries, proposal } = fund.closure
  if (entries.length > 0) {
    return (
      <div className="space-y-1">
        {entries.map((entry) => (
          <EntryLine key={entry.entryId} entry={entry} fund={fund} companyId={companyId} />
        ))}
        {entries.some((e) => e.status === 'draft') ? <p className={muted}>Le solde se met à jour à la validation.</p> : null}
      </div>
    )
  }
  if (report.fiscalYear.closed) return <span className="text-muted-foreground">Exercice clôturé</span>
  if (fund.archived || report.axis?.archived) {
    return <p className={`${muted} max-w-64`}>Projet archivé&nbsp;: rétablissez-le dans Axes analytiques pour passer l&apos;écriture.</p>
  }
  if (!proposal || (proposal.kind === 'none' && !proposal.reason)) return <span className="text-muted-foreground">-</span>
  if (proposal.kind === 'none') return <p className={`${muted} max-w-64`}>{proposal.reason}</p>
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>
        {proposal.kind === 'report' ? 'Report proposé' : 'Utilisation proposée'}&nbsp;: <Amount value={euros(proposal.amountCents)} />
      </span>
      <Button size="xs" variant="outline" disabled={!canCreate} aria-label={`Préparer l'écriture ${ofKind(proposal.kind)}, ${fund.name}`} onClick={() => onPrepare(fund, proposal)}>
        Préparer l&apos;écriture
      </Button>
    </div>
  )
}
