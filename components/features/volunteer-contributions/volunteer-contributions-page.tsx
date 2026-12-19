'use client'

import * as React from 'react'
import Link from 'next/link'
import { Handshake, Info, TriangleAlert } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Amount, EmptyState, HelpTip, PageHeader, StatCard } from '@/components/shared'
import { AccessNotice, useCompanyAccess } from '@/components/features/companies/company-access'
import { useJson } from '@/components/features/year-end/shared'
import { formatCentsFr } from '@/lib/utils/money'
import { plural, pluralWord } from '@/lib/utils/plural'
import type { VolunteerContributionsOverview } from '@/lib/volunteer-contributions/list-volunteer-contributions.service'
import { ContributionDialog } from './contribution-dialog'
import { VolunteerContributionsTable } from './volunteer-contributions-table'

const LOAD_FALLBACK = 'Réessayez dans un instant.'
const DESCRIPTION = "Le bénévolat, les prestations et les biens reçus gratuitement, valorisés hors bilan. Ils s'affichent au pied du compte de résultat et ne changent pas le résultat."
const CLOSED_YEAR = 'Cet exercice est clôturé\u00a0: aucune contribution ne peut y être valorisée.'

function ContributionsSkeleton() {
  return (
    <div aria-busy="true" className="space-y-4" data-testid="contributions-skeleton">
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
      <Skeleton className="h-64 w-full rounded-lg" />
    </div>
  )
}

function DraftBanner({ count }: { count: number }) {
  return (
    <Alert>
      <Info aria-hidden />
      <AlertDescription>
        {plural(count, 'écriture')} en brouillon {pluralWord(count, 'ne compte', 'ne comptent')} ni dans les totaux ni dans le compte de résultat tant{' '}
        {pluralWord(count, "qu'elle n'est pas validée", "qu'elles ne sont pas validées")}.
      </AlertDescription>
    </Alert>
  )
}

function Totals({ destinationCents, categoryCents }: { destinationCents: number; categoryCents: number }) {
  const equal = destinationCents === categoryCents
  return (
    <div className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Par destination (classe 86)" value={<Amount value={destinationCents / 100} className="text-2xl whitespace-nowrap" />} />
        <StatCard
          label="Par catégorie (classe 87)"
          aside={
            <HelpTip term="Contributions volontaires en nature">
              Par catégorie&nbsp;: ce que l&apos;association a reçu (dons en nature, prestations, bénévolat). Par destination&nbsp;: à quoi cela a servi. Les deux totaux doivent être égaux (ANC 2018-06, art. 211-3).
            </HelpTip>
          }
          value={<Amount value={categoryCents / 100} className="text-2xl whitespace-nowrap" />}
        />
      </div>
      {equal ? (
        <p className="text-muted-foreground text-sm">Les deux totaux sont égaux.</p>
      ) : (
        <Alert>
          <TriangleAlert aria-hidden />
          <AlertDescription>
            Les totaux diffèrent de {formatCentsFr(Math.abs(destinationCents - categoryCents))}&nbsp;: {formatCentsFr(destinationCents)} par destination, {formatCentsFr(categoryCents)} par catégorie. La clôture le signalera (ANC 2018-06, art. 211-3).
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

/**
 * Contributions volontaires en nature (ANC 2018-06 art. 211-3): the entries
 * of the year on accounts 86 and 87, the two totals, and the dialog that
 * values a contribution as a draft entry. States, in the order they are
 * tested: loading, error, not an association, no fiscal year, empty, table.
 */
export function VolunteerContributionsPage({ companyId }: { companyId: string }) {
  const { can, denied } = useCompanyAccess()
  const canRead = can({ entries: ['read'] })
  const canCreate = can({ entries: ['create'] })
  const [fiscalYearId, setFiscalYearId] = React.useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const valoriser = React.useRef<HTMLButtonElement>(null)

  const query = new URLSearchParams({ companyId })
  if (fiscalYearId) query.set('fiscalYearId', fiscalYearId)
  const { data, error, loading, reload } = useJson<VolunteerContributionsOverview>(canRead ? `/api/volunteer-contributions?${query}` : null, LOAD_FALLBACK)

  const report = data?.report ?? null
  const closed = report?.fiscalYear.closed ?? false
  const canValue = canCreate && !closed
  const open = () => setDialogOpen(true)

  function body() {
    if (!canRead) return null
    if (loading || (!data && !error)) return <ContributionsSkeleton />
    if (error || !data) {
      return <EmptyState bordered title="Les contributions ne se sont pas chargées" description={error ?? LOAD_FALLBACK} action={<Button size="sm" onClick={reload}>Réessayer</Button>} />
    }
    if (data.unsupportedReason) return <EmptyState bordered icon={Handshake} title="Contributions en nature non applicables" description={data.unsupportedReason} />
    if (!report) {
      return (
        <EmptyState
          bordered
          icon={Handshake}
          title="Aucun exercice pour cette association"
          description="Créez un exercice pour valoriser des contributions."
          action={
            <Button size="sm" asChild>
              <Link href={`/${companyId}/fiscal-years`}>Exercices</Link>
            </Button>
          }
        />
      )
    }
    if (report.entries.length === 0) {
      return (
        <EmptyState
          bordered
          icon={Handshake}
          title="Aucune contribution valorisée"
          description="Valorisez les heures de bénévolat, les prestations et les biens reçus gratuitement. Ils apparaissent au pied du compte de résultat, sans changer le résultat."
          action={
            <Button size="sm" onClick={open} disabled={!canValue}>
              Valoriser une contribution
            </Button>
          }
        />
      )
    }
    return (
      <div className="space-y-4">
        {report.draftCount > 0 ? <DraftBanner count={report.draftCount} /> : null}
        <Totals destinationCents={report.totals.destinationCents} categoryCents={report.totals.categoryCents} />
        <VolunteerContributionsTable report={report} companyId={companyId} />
      </div>
    )
  }

  const showSelector = data !== null && data.fiscalYears.length > 0

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contributions volontaires en nature"
        description={DESCRIPTION}
        actions={
          report ? (
            <Button ref={valoriser} onClick={open} disabled={!canValue} aria-describedby={closed ? 'contributions-closed' : undefined}>
              Valoriser
            </Button>
          ) : null
        }
      />
      {showSelector && data ? (
        <div className="w-48 space-y-2">
          <Label htmlFor="contributions-fiscal-year" className="block">
            Exercice
          </Label>
          <Select value={fiscalYearId ?? report?.fiscalYear.id} onValueChange={setFiscalYearId}>
            <SelectTrigger id="contributions-fiscal-year" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {data.fiscalYears.map((year) => (
                <SelectItem key={year.id} value={year.id}>
                  {year.year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {closed ? (
        <p id="contributions-closed" className="text-muted-foreground max-w-prose text-sm">
          {CLOSED_YEAR}
        </p>
      ) : null}
      {!canRead ? <AccessNotice>{denied('consulter les contributions en nature')}</AccessNotice> : null}
      {report && !canCreate ? <AccessNotice>{denied('valoriser une contribution')}</AccessNotice> : null}
      {body()}
      {report ? <ContributionDialog companyId={companyId} fiscalYear={{ id: report.fiscalYear.id, startDate: report.fiscalYear.startDate, endDate: report.fiscalYear.endDate }} open={dialogOpen} onOpenChange={setDialogOpen} onCreated={reload} returnFocusTo={valoriser} /> : null}
    </div>
  )
}
