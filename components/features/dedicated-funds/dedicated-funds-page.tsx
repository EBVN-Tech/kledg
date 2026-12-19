'use client'

import * as React from 'react'
import Link from 'next/link'
import { HandHeart, Info } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, PageHeader } from '@/components/shared'
import { AccessNotice, useCompanyAccess } from '@/components/features/companies/company-access'
import { sendJson, useJson } from '@/components/features/year-end/shared'
import type { DedicatedFundsOverview } from '@/lib/dedicated-funds/get-dedicated-funds-overview.service'
import { DedicatedFundsTable } from './dedicated-funds-table'

const LOAD_FALLBACK = 'Réessayez dans un instant.'
const CREATE_FALLBACK = "L'axe Fonds dédiés n'a pas été créé. Réessayez dans un instant."
const DESCRIPTION = "La part des subventions et des dons affectés à un projet qui n'est pas encore utilisée, suivie projet par projet."

function FundsSkeleton() {
  return (
    <div aria-busy="true" className="space-y-2" data-testid="funds-skeleton">
      <Skeleton className="h-9 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-lg" />
    </div>
  )
}

/**
 * Fonds dédiés (ANC 2018-06 art. 132-1): the balance of each fund by project,
 * read from the tags of the funds axis, and the one-click creation of that
 * axis. States, in the order they are tested: loading, error, not an
 * association, no fiscal year, no axis, axis without tag, table.
 */
export function DedicatedFundsPage({ companyId }: { companyId: string }) {
  const { can, denied } = useCompanyAccess()
  const canManage = can({ ledger: ['manage'] })
  const canCreate = can({ entries: ['create'] })
  const [fiscalYearId, setFiscalYearId] = React.useState<string | null>(null)
  const [creating, setCreating] = React.useState(false)
  const [focusPending, setFocusPending] = React.useState(false)
  const focusTag = React.useRef<string | null>(null)
  const manageLink = React.useRef<HTMLAnchorElement>(null)

  const query = new URLSearchParams({ companyId })
  if (fiscalYearId) query.set('fiscalYearId', fiscalYearId)
  const { data, error, loading, reload } = useJson<DedicatedFundsOverview>(`/api/dedicated-funds?${query}`, LOAD_FALLBACK)

  const report = data?.report ?? null
  const hasRows = report !== null && (report.funds.length > 0 || report.untagged.length > 0)
  const axisWithoutTag = report?.axis != null && !hasRows

  // After the creation the focus goes to the next step, not to the body
  React.useEffect(() => {
    if (focusPending && !loading && axisWithoutTag && manageLink.current) {
      manageLink.current.focus()
      setFocusPending(false)
    }
  }, [focusPending, loading, axisWithoutTag])

  // After a draft is prepared the focus goes to the link of its entry, never to the body
  React.useEffect(() => {
    if (!focusTag.current || loading) return
    const link = document.querySelector<HTMLElement>(`[data-closure-link="${CSS.escape(focusTag.current)}"]`)
    if (link) {
      link.focus()
      focusTag.current = null
    }
  }, [loading, data])

  function prepared(tagId: string) {
    focusTag.current = tagId
    reload()
  }

  async function createAxis() {
    setCreating(true)
    try {
      await sendJson('/api/dedicated-funds/axis', 'POST', { companyId }, CREATE_FALLBACK)
      setFocusPending(true)
      reload()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : CREATE_FALLBACK)
    } finally {
      setCreating(false)
    }
  }

  const axesHref = `/${companyId}/analytique/axes`

  function body() {
    if (loading || (!data && !error)) return <FundsSkeleton />
    if (error || !data) {
      return <EmptyState bordered title="Les fonds dédiés ne se sont pas chargés" description={error ?? LOAD_FALLBACK} action={<Button size="sm" onClick={reload}>Réessayer</Button>} />
    }
    if (data.unsupportedReason) return <EmptyState bordered icon={HandHeart} title="Fonds dédiés non applicables" description={data.unsupportedReason} />
    if (!report) {
      return (
        <EmptyState
          bordered
          icon={HandHeart}
          title="Aucun exercice pour cette association"
          description="Créez un exercice pour suivre les fonds dédiés."
          action={
            <Button size="sm" asChild>
              <Link href={`/${companyId}/fiscal-years`}>Exercices</Link>
            </Button>
          }
        />
      )
    }
    if (!report.axis) {
      return (
        <div className="space-y-4">
          {!canManage ? <AccessNotice>{denied("créer l'axe Fonds dédiés")}</AccessNotice> : null}
          <EmptyState
            bordered
            icon={HandHeart}
            title="Aucun axe Fonds dédiés"
            description={"Une subvention ou un don affecté à un projet se suit avec l'axe Fonds dédiés\u00a0: chaque projet ou financement y a une étiquette, et son solde se lit ici à tout moment."}
            action={
              <Button size="sm" onClick={() => void createAxis()} disabled={!canManage} loading={creating}>
                Créer l&apos;axe Fonds dédiés
              </Button>
            }
          />
        </div>
      )
    }
    if (!hasRows) {
      return (
        <EmptyState
          bordered
          icon={HandHeart}
          title="Aucun projet suivi"
          description="Créez une étiquette par projet ou financement, par exemple « Camp d'été 2027 ». Donnez-lui ensuite la subvention ou le don affecté, les charges du projet et les écritures de report et d'utilisation."
          action={
            <Button size="sm" asChild>
              <Link ref={manageLink} href={axesHref}>
                Gérer les étiquettes
              </Link>
            </Button>
          }
        />
      )
    }
    return (
      <div className="space-y-4">
        {report.axis.archived ? (
          <Alert>
            <Info aria-hidden />
            <AlertDescription>
              L&apos;axe Fonds dédiés est archivé&nbsp;: il ne reçoit plus de nouvelle ligne. Rétablissez-le dans Axes analytiques pour étiqueter de nouvelles écritures.
            </AlertDescription>
          </Alert>
        ) : null}
        {!canCreate && report.funds.some((f) => f.closure.proposal && f.closure.proposal.kind !== 'none') ? (
          <AccessNotice>{denied('préparer une écriture de fonds dédiés')}</AccessNotice>
        ) : null}
        <DedicatedFundsTable report={report} companyId={companyId} canCreate={canCreate} onPrepared={prepared} />
      </div>
    )
  }

  // The selector stays while the table reloads or fails, and on a year without any row (every tag
  // archived and at zero): it is how the user leaves that year
  const showSelector = report?.axis != null && data !== null && data.fiscalYears.length > 0

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fonds dédiés"
        description={DESCRIPTION}
        actions={
          hasRows ? (
            <Button variant="outline" asChild>
              <Link href={axesHref}>Gérer les étiquettes</Link>
            </Button>
          ) : null
        }
      />
      {showSelector && data ? (
        <div className="w-48">
          <Label htmlFor="funds-fiscal-year" className="mb-2 block">
            Exercice
          </Label>
          <Select value={fiscalYearId ?? report?.fiscalYear.id} onValueChange={setFiscalYearId}>
            <SelectTrigger id="funds-fiscal-year" className="w-full">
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
      {body()}
    </div>
  )
}
