'use client'

import Link from 'next/link'
import { ArrowRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Amount, DateDisplay, StatusBadge } from '@/components/shared'
import { cn } from '@/lib/utils'
import type { VolunteerContributionRow, VolunteerContributionsReport } from '@/lib/volunteer-contributions/list-volunteer-contributions.service'
import { CONTRIBUTIONS } from './contributions-layout'

function Destination({ row }: { row: VolunteerContributionRow }) {
  if (!row.useAccount) return <span className="text-muted-foreground">-</span>
  return (
    <>
      <span className="font-mono text-xs">{row.useAccount}</span> {row.useLabel}
    </>
  )
}

function ContributionRow({ row, companyId }: { row: VolunteerContributionRow; companyId: string }) {
  return (
    <TableRow className={CONTRIBUTIONS.row}>
      <TableCell data-label="Date" className={cn(CONTRIBUTIONS.cell, 'whitespace-nowrap')}>
        <DateDisplay value={row.date} />
      </TableCell>
      <TableCell className={cn(CONTRIBUTIONS.label, 'max-w-96 break-words whitespace-normal')}>{row.label}</TableCell>
      <TableCell data-label="Destination" className={CONTRIBUTIONS.cell}>
        <Destination row={row} />
      </TableCell>
      <TableCell numeric data-label="Montant" className={cn(CONTRIBUTIONS.cell, 'whitespace-nowrap')}>
        <Amount value={row.amountCents / 100} />
      </TableCell>
      <TableCell data-label="Statut" className={CONTRIBUTIONS.cell}>
        <StatusBadge tone={row.status === 'validated' ? 'success' : 'neutral'}>{row.status === 'validated' ? 'Validée' : 'Brouillon'}</StatusBadge>
      </TableCell>
      <TableCell className={cn(CONTRIBUTIONS.cell, 'w-10 text-right')}>
        <Button variant="ghost" size="icon-sm" asChild>
          <Link href={`/${companyId}/entries/${row.entryId}`} aria-label={`Voir l'écriture ${row.label}`} title={`Voir l'écriture ${row.label}`}>
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </TableCell>
    </TableRow>
  )
}

/** The entries of the year on accounts 86 and 87, with a link to each entry (UX spec of KL-131). */
export function VolunteerContributionsTable({ report, companyId }: { report: VolunteerContributionsReport; companyId: string }) {
  return (
    <div className={cn(CONTRIBUTIONS.container, 'rounded-lg border')}>
      <Table className={CONTRIBUTIONS.table} stickyHeader containerClassName="max-h-[70vh] @max-[40rem]/contributions:max-h-none">
        <TableCaption className="sr-only">Contributions volontaires en nature, exercice {report.fiscalYear.year}</TableCaption>
        <TableHeader className={CONTRIBUTIONS.header}>
          <TableRow>
            <TableHead scope="col">Date</TableHead>
            <TableHead scope="col">Libellé</TableHead>
            <TableHead scope="col">Destination</TableHead>
            <TableHead scope="col" numeric>
              Montant
            </TableHead>
            <TableHead scope="col">Statut</TableHead>
            <TableHead scope="col">
              <span className="sr-only">Écriture</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {report.entries.map((row) => (
            <ContributionRow key={row.entryId} row={row} companyId={companyId} />
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
