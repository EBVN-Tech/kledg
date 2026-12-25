'use client'

import * as React from 'react'
import Link from 'next/link'
import { Globe, Info } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, PageHeader } from '@/components/shared'
import { AccessNotice, useCompanyAccess } from '@/components/features/companies/company-access'
import { useJson } from '@/components/features/year-end/shared'
import type { ForeignResourcesOverview } from '@/lib/foreign-resources/list-foreign-resources.service'
import { ResourcesTable } from './resources-table'
import { useResourceActions } from './use-resource-actions'

const LOAD_FALLBACK = 'Réessayez dans un instant.'
const DESCRIPTION = "L'argent et les avantages en nature reçus de l'étranger pendant l'exercice, regroupés par État. L'annexe des comptes doit les présenter à part."
const CLOSED_YEAR = 'Cet exercice est clôturé. Vous pouvez encore compléter cette liste\u00a0: les comptes ne changent pas.'
const ADD = 'Ajouter un avantage en nature'
const HOW_TO_ADD =
  "Pour une somme d'argent, ouvrez son écriture puis «\u00a0Ajouter\u00a0» dans la carte «\u00a0Ressource de l'étranger\u00a0». Un avantage en nature s'ajoute ici."

function ResourcesSkeleton() {
  return (
    <div aria-busy="true" className="space-y-2 rounded-lg border p-3" data-testid="resources-skeleton">
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  )
}

function DraftBanner({ count }: { count: number }) {
  return (
    <Alert>
      <Info aria-hidden />
      <AlertDescription>
        {count === 1
          ? "1 ressource ne compte pas dans les totaux\u00a0: son écriture est en brouillon. Validez l'écriture pour qu'elle compte."
          : `${count} ressources ne comptent pas dans les totaux\u00a0: leurs écritures sont en brouillon. Validez-les pour qu'elles comptent.`}
      </AlertDescription>
    </Alert>
  )
}

/**
 * "Ressources étrangères" (UX spec of KL-245): the resources received from
 * abroad in a year by State, as GET /api/foreign-resources gives them. A
 * closed year stays open to records: they do not change the books.
 */
export function ForeignResourcesPage({ companyId }: { companyId: string }) {
  const { can, denied } = useCompanyAccess()
  const canRead = can({ entries: ['read'] })
  const canCreate = can({ entries: ['create'] })
  const [fiscalYearId, setFiscalYearId] = React.useState<string | null>(null)

  const query = new URLSearchParams({ companyId })
  if (fiscalYearId) query.set('fiscalYearId', fiscalYearId)
  const { data, error, loading, reload } = useJson<ForeignResourcesOverview>(canRead ? `/api/foreign-resources?${query}` : null, LOAD_FALLBACK)

  const loadedReport = data?.report ?? null
  // While another year loads, the one on screen is not the one chosen: nothing may be added to it
  const changingYear = fiscalYearId !== null && fiscalYearId !== loadedReport?.fiscalYear.id
  const report = changingYear ? null : loadedReport
  const addButton = React.useRef<HTMLButtonElement>(null)
  const actions = useResourceActions({ companyId, fiscalYear: report?.fiscalYear ?? null, entryLeftCents: null, reload, loaded: data, addButton })
  /** From the page, without an entry: an advantage in kind. */
  const add = (event: React.MouseEvent<HTMLButtonElement>) =>
    actions.add({ record: null, entry: null, prefill: { date: '', amountCents: null }, maxCents: null }, event.currentTarget)

  function body() {
    if (!canRead) return null
    // The table stays while the same year reloads after a change: the focus is not lost
    if ((!data && !error) || (loading && (changingYear || !data))) return <ResourcesSkeleton />
    if (error || !data) {
      return (
        <EmptyState
          bordered
          title="Les ressources de l'étranger ne se sont pas chargées"
          description={error ?? LOAD_FALLBACK}
          action={
            <Button size="sm" onClick={reload}>
              Réessayer
            </Button>
          }
        />
      )
    }
    if (data.unsupportedReason) {
      return <EmptyState bordered icon={Globe} title="Ressources de l'étranger non applicables" description={data.unsupportedReason} />
    }
    if (!report) {
      return (
        <EmptyState
          bordered
          icon={Globe}
          title="Aucun exercice pour cette association"
          description="Créez un exercice pour enregistrer des ressources de l'étranger."
          action={
            <Button size="sm" asChild>
              <Link href={`/${companyId}/fiscal-years`}>Exercices</Link>
            </Button>
          }
        />
      )
    }
    if (report.resources.length === 0) {
      return (
        <EmptyState
          bordered
          icon={Globe}
          title={`Aucune ressource de l'étranger pour l'exercice ${report.fiscalYear.year}`}
          description={canCreate ? HOW_TO_ADD : "Aucune ressource n'est enregistrée pour cet exercice."}
          action={
            canCreate ? (
              <Button size="sm" onClick={add}>
                {ADD}
              </Button>
            ) : undefined
          }
          secondaryAction={
            <Button size="sm" variant="outline" asChild>
              <Link href={`/${companyId}/entries`}>Voir les écritures</Link>
            </Button>
          }
        />
      )
    }
    const drafts = report.resources.filter((r) => r.countedReason === 'draft').length
    return (
      <div className="space-y-4">
        {drafts > 0 ? <DraftBanner count={drafts} /> : null}
        <ResourcesTable
          groups={report.groups}
          totalCents={report.totalCents}
          caption={`Ressources de l'étranger, exercice ${report.fiscalYear.year}`}
          busy={loading}
          entryHref={(entryId) => `/${companyId}/entries/${entryId}`}
          actions={canCreate ? actions.rows : undefined}
        />
      </div>
    )
  }

  const years = data?.fiscalYears ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ressources de l'étranger"
        description={DESCRIPTION}
        actions={
          report && canCreate ? (
            <Button ref={addButton} onClick={add}>
              {ADD}
            </Button>
          ) : null
        }
      />
      {years.length > 0 ? (
        <div className="w-48 space-y-2">
          <Label htmlFor="foreign-resources-year" className="block">
            Exercice
          </Label>
          <Select value={fiscalYearId ?? report?.fiscalYear.id} onValueChange={setFiscalYearId}>
            <SelectTrigger id="foreign-resources-year" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map((year) => (
                <SelectItem key={year.id} value={year.id}>
                  {year.year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {report?.fiscalYear.closed ? <p className="text-muted-foreground max-w-prose text-sm">{CLOSED_YEAR}</p> : null}
      {!canRead ? <AccessNotice>{denied("consulter les ressources de l'étranger")}</AccessNotice> : null}
      {report && !canCreate ? <AccessNotice>{denied("ajouter une ressource de l'étranger")}</AccessNotice> : null}
      {body()}
      {actions.element}
    </div>
  )
}
