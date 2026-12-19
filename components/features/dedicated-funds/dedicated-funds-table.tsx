'use client'

import * as React from 'react'
import Link from 'next/link'

import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Amount, HelpTip, StatusBadge } from '@/components/shared'
import { cn } from '@/lib/utils'
import type { FundAmounts, NatureAmounts } from '@/lib/dedicated-funds/compute'
import { natureInfo, type FundNature } from '@/lib/dedicated-funds/natures'
import type { DedicatedFundRow, DedicatedFundsReport } from '@/lib/dedicated-funds/get-dedicated-funds.service'
import { ClosureCell } from './closure-cell'
import { FundEntryDialog, type FundEntryTarget, type OpenProposal } from './fund-entry-dialog'
import { FUNDS } from './funds-layout'

const euros = (cents: number) => cents / 100

function NatureLabel({ nature }: { nature: FundNature }) {
  return (
    <>
      {natureInfo(nature).label} <span className="font-mono text-xs">{nature}</span>
    </>
  )
}

/** The four amounts of a row, each named for the card layout. */
function AmountCells({ amounts, muted = false }: { amounts: FundAmounts; muted?: boolean }) {
  const cell = cn(FUNDS.amount, 'whitespace-nowrap', muted && 'text-muted-foreground')
  const closing = amounts.closingCents
  return (
    <>
      <TableCell numeric data-label="À l'ouverture" className={cell}>
        <Amount value={euros(amounts.openingCents)} />
      </TableCell>
      <TableCell numeric data-label="Reports" className={cell}>
        <Amount value={euros(amounts.reportsCents)} />
      </TableCell>
      <TableCell numeric data-label="Utilisations" className={cell}>
        <Amount value={euros(amounts.utilisationsCents)} />
      </TableCell>
      <TableCell numeric data-label="À la clôture" className={cell}>
        <span className="inline-flex flex-wrap items-center justify-end gap-2">
          {closing < 0 ? (
            <>
              <StatusBadge tone="warning">Solde négatif</StatusBadge>
              <HelpTip term="Solde négatif">Les utilisations dépassent les fonds dédiés du projet. Vérifiez les écritures 789x et leurs étiquettes.</HelpTip>
            </>
          ) : null}
          <Amount value={euros(closing)} tone={closing < 0 ? 'signed' : 'none'} />
        </span>
      </TableCell>
    </>
  )
}

const NoResult = ({ className }: { className?: string }) => (
  <TableCell numeric data-label="Résultat" className={cn(FUNDS.amount, className)}>
    -
  </TableCell>
)

function FundRows({ fund, closure }: { fund: DedicatedFundRow; closure: React.ReactNode }) {
  const mixed = fund.nature === 'mixed'
  return (
    <>
      <TableRow className={cn(FUNDS.row, mixed && 'border-b-0')}>
        <TableCell className={cn(FUNDS.name, 'max-w-72 whitespace-normal font-medium')}>
          <span className="break-words">{fund.name}</span>
          {fund.archived ? (
            <>
              {' '}
              <StatusBadge tone="neutral">Archivée</StatusBadge>
            </>
          ) : null}
        </TableCell>
        <TableCell className={FUNDS.nature}>
          {fund.nature === null ? (
            <span className="text-muted-foreground">Non déterminée</span>
          ) : fund.nature === 'mixed' ? (
            'Plusieurs natures'
          ) : (
            <NatureLabel nature={fund.nature} />
          )}
        </TableCell>
        <AmountCells amounts={fund.amounts} />
        <TableCell numeric data-label="Résultat" className={cn(FUNDS.amount, 'whitespace-nowrap')}>
          <Amount value={euros(fund.resultCents)} tone="signed" />
        </TableCell>
        <TableCell className={FUNDS.closure}>{closure}</TableCell>
      </TableRow>
      {mixed
        ? fund.byNature.map((n) => (
            <DetailRow key={n.nature} nature={n} />
          ))
        : null}
    </>
  )
}

function DetailRow({ nature }: { nature: NatureAmounts }) {
  return (
    <TableRow className={cn(FUNDS.row, FUNDS.detailRow, 'text-muted-foreground')}>
      <TableCell className={cn(FUNDS.name, 'max-w-72 whitespace-normal pl-6 font-normal')}>
        dont <NatureLabel nature={nature.nature} />
      </TableCell>
      <TableCell className={FUNDS.nature} />
      <AmountCells amounts={nature} muted />
      <TableCell className={FUNDS.amount} />
      <TableCell className={FUNDS.closure} />
    </TableRow>
  )
}

function UntaggedRow({ row, companyId }: { row: NatureAmounts; companyId: string }) {
  return (
    <TableRow className={FUNDS.row}>
      <TableCell className={cn(FUNDS.name, 'whitespace-normal')}>
        <span className="inline-flex flex-wrap items-center gap-2">
          Sans étiquette
          <HelpTip term="Sans étiquette">
            Une part des fonds dédiés n&apos;est rattachée à aucun projet&nbsp;: écriture de report sans étiquette, ou solde repris à l&apos;ouverture. Étiquetez les lignes 689x et 789x concernées pour les rattacher à un projet.
          </HelpTip>
          <Link href={`/${companyId}/analytique/lignes`} className="text-link text-sm font-normal underline-offset-4 hover:underline">
            Lignes à étiqueter
          </Link>
        </span>
      </TableCell>
      <TableCell className={FUNDS.nature}>
        <NatureLabel nature={row.nature} />
      </TableCell>
      <AmountCells amounts={row} />
      <NoResult className="whitespace-nowrap" />
      <TableCell className={FUNDS.closure} />
    </TableRow>
  )
}

/** The funds by project of a fiscal year, with the "Sans étiquette" rows and the total (UX spec of KL-129). */
export function DedicatedFundsTable({
  report,
  companyId,
  canCreate,
  onPrepared,
}: {
  report: DedicatedFundsReport
  companyId: string
  /** Whether the user may create entries (entries:create). */
  canCreate: boolean
  /** An entry was prepared for this tag: the page reloads and puts the focus on its link. */
  onPrepared: (tagId: string) => void
}) {
  const [target, setTarget] = React.useState<FundEntryTarget | null>(null)
  const opener = React.useRef<HTMLElement | null>(null)
  const prepare = (fund: DedicatedFundRow, proposal: OpenProposal) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setTarget({ companyId, fiscalYearId: report.fiscalYear.id, endDate: report.fiscalYear.endDate, tagId: fund.tagId, name: fund.name, proposal })
  }
  return (
    <div className="space-y-2">
      <div className={cn(FUNDS.container, 'rounded-lg border')}>
        <Table className={FUNDS.table} stickyHeader containerClassName="max-h-[70vh] @max-[64rem]/funds:max-h-none">
          <TableCaption className="sr-only">Fonds dédiés par projet, exercice {report.fiscalYear.year}</TableCaption>
          <TableHeader className={FUNDS.header}>
            <TableRow>
              <TableHead scope="col">Projet</TableHead>
              <TableHead scope="col">
                <span className="inline-flex items-center gap-1">
                  Nature
                  <HelpTip term="Nature">
                    Fonds dédiés sur subventions d&apos;exploitation (194), sur contributions financières d&apos;autres organismes (195) ou sur ressources liées à la générosité du public (196). Elle se lit sur les écritures de report et d&apos;utilisation du projet.
                  </HelpTip>
                </span>
              </TableHead>
              <TableHead scope="col" numeric>
                À l&apos;ouverture
              </TableHead>
              <TableHead scope="col" numeric>
                Reports
              </TableHead>
              <TableHead scope="col" numeric>
                Utilisations
              </TableHead>
              <TableHead scope="col" numeric>
                <span className="inline-flex items-center gap-1">
                  À la clôture
                  <HelpTip term="À la clôture">À l&apos;ouverture, plus les reports, moins les utilisations. Le total correspond à la ligne « Fonds dédiés » du bilan.</HelpTip>
                </span>
              </TableHead>
              <TableHead scope="col" numeric>
                <span className="inline-flex items-center gap-1">
                  Résultat de l&apos;exercice
                  <HelpTip term="Résultat de l'exercice">
                    Produits étiquetés moins charges étiquetées de l&apos;exercice, reports et utilisations déjà passés compris. Un résultat positif est une part de ressources qui n&apos;a pas encore été reportée.
                  </HelpTip>
                </span>
              </TableHead>
              <TableHead scope="col">
                <span className="inline-flex items-center gap-1">
                  Écriture de clôture
                  <HelpTip term="Écriture de clôture">
                    À la clôture, Kledg propose de reporter en fonds dédiés la part non utilisée d&apos;un projet, ou d&apos;utiliser le fonds quand les charges du projet dépassent ses ressources. Vous corrigez le montant, Kledg prépare l&apos;écriture en brouillon, vous la vérifiez et la validez.
                  </HelpTip>
                </span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.funds.map((fund) => (
              <FundRows
                key={fund.tagId}
                fund={fund}
                closure={<ClosureCell fund={fund} report={report} companyId={companyId} canCreate={canCreate} onPrepare={prepare} />}
              />
            ))}
            {report.untagged.map((row) => (
              <UntaggedRow key={row.nature} row={row} companyId={companyId} />
            ))}
          </TableBody>
          <TableFooter>
            <TableRow className={cn(FUNDS.row, 'font-medium')}>
              <TableCell colSpan={2} className={FUNDS.totalLabel}>
                Total des fonds dédiés
              </TableCell>
              <AmountCells amounts={report.totals} />
              <NoResult className="whitespace-nowrap" />
              <TableCell className={FUNDS.closure} />
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <FundEntryDialog
        target={target}
        onClose={() => setTarget(null)}
        onPrepared={(tagId) => {
          // The page puts the focus on the link of the new entry, not back on the button
          opener.current = null
          onPrepared(tagId)
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener.current?.focus()
        }}
      />
      <p className="text-muted-foreground text-xs">La nature d&apos;un fonds apparaît avec sa première écriture de report ou d&apos;utilisation (comptes 689x et 789x).</p>
    </div>
  )
}
