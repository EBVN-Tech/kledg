'use client'

import Link from 'next/link'
import { ArrowRight, Pencil, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Amount, StatusBadge, type StatusTone } from '@/components/shared'
import { CHANNEL_LABELS, CONTRIBUTOR_KIND_LABELS, NATURE_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/foreign-resources/kinds'
import type { CountedReason, CountedResource, CountryGroup } from '@/lib/foreign-resources/statement'
import { cn } from '@/lib/utils'
import { dateText, resourceName } from './resource-labels'
import { RESOURCES } from './resources-layout'

const OUT_OF_TOTALS: Record<Exclude<CountedReason, null>, { tone: StatusTone; label: string }> = {
  draft: { tone: 'warning', label: 'Non comptée\u00a0: écriture en brouillon' },
  reversed: { tone: 'neutral', label: 'Non comptée\u00a0: écriture contre-passée' },
}

export interface ResourceRowActions {
  edit: (resource: CountedResource, trigger: HTMLElement) => void
  remove: (resource: CountedResource, trigger: HTMLElement) => void
}

interface RowProps {
  resource: CountedResource
  /** Where "Voir l'écriture" leads; absent on the entry itself. */
  entryHref?: (entryId: string) => string
  actions?: ResourceRowActions
}

function RowActions({ resource, entryHref, actions }: RowProps) {
  const name = resourceName(resource)
  const see = `Voir l'écriture\u00a0: ${name}`
  const edit = `Modifier\u00a0: ${name}`
  const remove = `Supprimer\u00a0: ${name}`
  return (
    <TableCell className={cn(RESOURCES.cell, 'text-right @max-[40rem]/resources:ml-auto')}>
      {entryHref && resource.entry ? (
        <Button variant="ghost" size="icon-sm" asChild>
          <Link href={entryHref(resource.entry.id)} aria-label={see} title={see}>
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      ) : null}
      {actions ? (
        <>
          <Button variant="ghost" size="icon-sm" aria-label={edit} title={edit} data-edit-resource={resource.id} onClick={(e) => actions.edit(resource, e.currentTarget)}>
            <Pencil aria-hidden />
          </Button>
          <Button variant="ghost" size="icon-sm" className="hover:text-destructive" aria-label={remove} title={remove} onClick={(e) => actions.remove(resource, e.currentTarget)}>
            <Trash2 aria-hidden />
          </Button>
        </>
      ) : null}
    </TableCell>
  )
}

function ResourceRow({ resource, entryHref, actions }: RowProps) {
  const out = resource.countedReason ? OUT_OF_TOTALS[resource.countedReason] : null
  return (
    <TableRow className={RESOURCES.row}>
      <TableCell data-label="Date" className={cn(RESOURCES.cell, 'whitespace-nowrap')}>
        {dateText(resource)}
      </TableCell>
      <TableCell data-label="Personnalité juridique" className={cn(RESOURCES.cell, 'whitespace-normal')}>
        {CONTRIBUTOR_KIND_LABELS[resource.contributorKind]}
      </TableCell>
      <TableCell className={cn(RESOURCES.nature, 'max-w-72 break-words whitespace-normal')}>
        {NATURE_LABELS[resource.nature]}
        {out ? (
          <div className="mt-1">
            <StatusBadge tone={out.tone} className="h-auto min-h-5 whitespace-normal">
              {out.label}
            </StatusBadge>
          </div>
        ) : null}
      </TableCell>
      <TableCell data-label="Direct ou indirect" className={RESOURCES.cell}>
        {CHANNEL_LABELS[resource.channel]}
      </TableCell>
      <TableCell data-label="Mode de paiement" className={cn(RESOURCES.cell, 'whitespace-normal')}>
        {resource.paymentMethod ? (
          PAYMENT_METHOD_LABELS[resource.paymentMethod]
        ) : (
          <>
            <span aria-hidden className="text-muted-foreground">
              -
            </span>
            <span className="sr-only">Sans mode de paiement</span>
          </>
        )}
      </TableCell>
      <TableCell numeric data-label="Montant" className={cn(RESOURCES.cell, 'whitespace-nowrap')}>
        <Amount value={resource.amountCents / 100} />
      </TableCell>
      {entryHref || actions ? <RowActions resource={resource} entryHref={entryHref} actions={actions} /> : null}
    </TableRow>
  )
}

function TotalRow({ label, cents, withActions }: { label: string; cents: number; withActions: boolean }) {
  return (
    <TableRow className={RESOURCES.row}>
      <th scope="row" colSpan={5} className={cn(RESOURCES.heading, 'px-3 py-2 text-left font-medium break-words')}>
        {label}
      </th>
      <TableCell numeric className="font-medium whitespace-nowrap @max-[40rem]/resources:p-0">
        <Amount value={cents / 100} />
      </TableCell>
      {withActions ? <TableCell className="@max-[40rem]/resources:hidden" /> : null}
    </TableRow>
  )
}

interface ResourcesTableProps extends Omit<RowProps, 'resource'> {
  /** By State, in the order of the statement (lib/foreign-resources/statement.ts): nothing is sorted or summed here. */
  groups: CountryGroup[]
  /** With it, the total of each State and the overall one. */
  totalCents?: number
  caption: string
  busy?: boolean
}

/** The resources received from abroad by State (ANC 2018-06 art. 434-3), for the page and the card of an entry. */
export function ResourcesTable({ groups, totalCents, caption, busy, entryHref, actions }: ResourcesTableProps) {
  const withActions = Boolean(entryHref || actions)
  const withTotals = totalCents !== undefined
  return (
    <div className={cn(RESOURCES.container, 'rounded-lg border')} aria-busy={busy || undefined}>
      <Table className={RESOURCES.table} stickyHeader containerClassName="max-h-[70vh] @max-[40rem]/resources:max-h-none">
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader className={RESOURCES.header}>
          <TableRow>
            <TableHead scope="col">Date</TableHead>
            <TableHead scope="col">Personnalité juridique</TableHead>
            <TableHead scope="col">Nature</TableHead>
            <TableHead scope="col">Direct ou indirect</TableHead>
            <TableHead scope="col">Mode de paiement</TableHead>
            <TableHead scope="col" numeric>
              Montant
            </TableHead>
            {withActions ? (
              <TableHead scope="col">
                <span className="sr-only">Actions</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        {groups.map((group) => (
          <TableBody key={group.country}>
            <TableRow className={cn(RESOURCES.row, 'bg-muted/50')}>
              <th scope="rowgroup" colSpan={withActions ? 7 : 6} className={cn(RESOURCES.heading, 'px-3 py-2 text-left font-semibold break-words')}>
                {group.countryName}
              </th>
            </TableRow>
            {group.resources.map((resource) => (
              <ResourceRow key={resource.id} resource={resource} entryHref={entryHref} actions={actions} />
            ))}
            {withTotals ? <TotalRow label={`Total ${group.countryName}`} cents={group.totalCents} withActions={withActions} /> : null}
          </TableBody>
        ))}
        {withTotals ? (
          <TableFooter>
            <TotalRow label="Total général" cents={totalCents} withActions={withActions} />
          </TableFooter>
        ) : null}
      </Table>
    </div>
  )
}
