'use client'

import { ReportsEmptyHint } from '@/components/features/onboarding/reports-empty-hint'
import { useState, useEffect } from 'react'
import { useParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { logger } from '@/lib/logger'
import { NoCompanySelected } from '@/components/features/companies/no-company-selected'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { docsUrl } from '@/lib/docs-links'
import { Label } from '@/components/ui/label'
import { PageHeader } from '@/components/shared'
import { AlertTriangle, Download, Settings } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Separator } from '@/components/ui/separator'
import Link from 'next/link'
import type { IncomeStatementData, IncomeStatementLine } from '@/lib/reports/income-statement/types'
import { LayoutNotice } from '@/components/features/reports/layout-notice'
import { HideZeroLinesToggle } from '@/components/features/reports/hide-zero-lines-toggle'
import { StatementTable, formatStatementAmount, type StatementColumn } from '@/components/features/reports/statement-table'
import { flattenStatementLines, isZeroAmount } from '@/components/features/reports/statement-rows'
import { LegalTypeAlert } from '@/components/features/reports/legal-type-alert'
import { PreviousYearAlert } from '@/components/features/reports/previous-year-alert'
import {
  indexLines,
  isAssociationTotalLabel,
  periodsSentence,
  previousFiscalYear,
  resultWord,
} from '@/components/features/reports/statement-comparison'
import { useCompanyLegalType } from '@/hooks/use-company-legal-type'
import { useHideZeroLines } from '@/hooks/use-hide-zero-lines'
import { IncludeDraftsToggle, ProvisionalBanner, includeDraftsParams, useIncludeDrafts } from '@/components/features/reports/draft-preview'
import { usePreviousStatement } from '@/hooks/use-previous-statement'
import { statementModelOf } from '@/lib/reports/statements/statement-model'
import {
  compareVolunteerContributions,
  type VolunteerContributionComparison,
  type VolunteerContributionComparisonRow,
} from '@/lib/reports/statements/volunteer-contributions'
import { fromCents } from '@/lib/utils/money'
import type { StatementRow } from '@/components/features/reports/statement-rows'

const AMOUNT_COLUMNS: StatementColumn[] = [{ key: 'montant', label: 'Montant' }]
// An association's income statement shows N and N-1 (ANC 2018-06 art. 422-1)
const ASSOCIATION_COLUMNS: StatementColumn[] = [
  { key: 'montant', label: 'Exercice N' },
  { key: 'previous', label: 'Exercice N-1', previous: true },
]

interface FiscalYear {
  id: string
  year: number
  startDate: string
  endDate: string
}

export default function IncomeStatementPage() {
  const params = useParams()
  const companyId = params?.companyId as string
  const [incomeStatement, setIncomeStatement] = useState<IncomeStatementData | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // The request the income statement in state answers: loading is "no answer to the current request yet"
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [yearsLoaded, setYearsLoaded] = useState(false)
  const [selectedFiscalYearId, setSelectedFiscalYearId] = useState<string>('')
  const [fiscalYears, setFiscalYears] = useState<FiscalYear[]>([])
  const [variant, setVariant] = useState<'complete' | 'simplified'>('complete')
  const [hideZeroLines, setHideZeroLines] = useHideZeroLines()
  const [includeDrafts, setIncludeDrafts] = useIncludeDrafts()
  const { settled: legalTypeSettled, failed: legalTypeFailed, legalType, retry: retryLegalType } = useCompanyLegalType(companyId)
  const isAssociation = statementModelOf(legalType) === 'anc-2018-06'

  useEffect(() => {
    async function loadFiscalYears() {
      if (!companyId) return

      try {
        const response = await fetch(`/api/companies/${companyId}/fiscal-years`)
        if (response.ok) {
          const years: FiscalYear[] = await response.json()
          setFiscalYears(years.sort((a, b) => b.year - a.year))
          
          if (years.length > 0) {
            setSelectedFiscalYearId(years[0].id)
          }
        }
      } catch (error) {
        logger.error('Error loading fiscal years:', error)
      } finally {
        setYearsLoaded(true)
      }
    }

    if (companyId) {
      loadFiscalYears()
    }
  }, [companyId])

  const requestKey = `${selectedFiscalYearId}|${variant}|${reloadKey}|${includeDrafts}`

  useEffect(() => {
    let cancelled = false
    async function loadIncomeStatement() {
      if (!companyId || !selectedFiscalYearId) return

      try {
        const params = new URLSearchParams({
          fiscalYearId: selectedFiscalYearId,
          variant,
          ...includeDraftsParams(includeDrafts),
        })
        const response = await fetch(`/api/companies/${companyId}/income-statement?${params}`)
        
        if (response.ok) {
          const data: IncomeStatementData = await response.json()
          if (!cancelled) setIncomeStatement(data)
        }
      } catch (error) {
        logger.error('Error loading income statement:', error)
      } finally {
        if (!cancelled) setLoadedKey(requestKey)
      }
    }

    loadIncomeStatement()
    return () => {
      cancelled = true
    }
  }, [companyId, selectedFiscalYearId, variant, reloadKey, includeDrafts, requestKey])

  // N-1 of an association: the same statement for the fiscal year just before the one shown
  const previousYear = isAssociation ? previousFiscalYear(fiscalYears, selectedFiscalYearId) : null
  const previousUrl = previousYear
    ? `/api/companies/${companyId}/income-statement?${new URLSearchParams({ fiscalYearId: previousYear.id, variant, ...includeDraftsParams(includeDrafts) })}`
    : null
  const previous = usePreviousStatement<IncomeStatementData>(previousUrl, reloadKey)
  const selectedYearRecord = fiscalYears.find((fy) => fy.id === selectedFiscalYearId)
  const loading =
    !legalTypeSettled ||
    !yearsLoaded ||
    (selectedFiscalYearId !== '' && loadedKey !== requestKey) ||
    previous.status === 'loading'

  const handleExport = async (format: 'pdf' | 'excel') => {
    if (!companyId || !selectedFiscalYearId) return

    try {
      const qs = new URLSearchParams({
        fiscalYearId: selectedFiscalYearId,
        variant,
        ...includeDraftsParams(includeDrafts),
      })

      const endpoint =
        format === 'pdf' ? 'export-pdf' : 'export-excel'
      const response = await fetch(
        `/api/companies/${companyId}/income-statement/${endpoint}?${qs}`
      )

      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        logger.error(`Error exporting ${format}:`, error)
        return
      }

      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const ext = format === 'pdf' ? 'pdf' : 'xlsx'
      a.download = `Compte_de_resultat_${selectedFiscalYearId}${includeDrafts ? '_provisoire' : ''}.${ext}`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
    } catch (error) {
      logger.error(`Error exporting ${format}:`, error)
    }
  }

  // N-1 of an association, line by line (same layout, same ids): empty while there is no N-1 year or it failed
  const previousIndex = (section: 'produits' | 'charges') =>
    previous.status === 'ready' ? indexLines(previous.data[section].lines) : null

  const flatten = (lines: IncomeStatementLine[], previousLines: Map<string, IncomeStatementLine> | null) =>
    flattenStatementLines(lines, {
      hideZeroLines,
      // A line at zero in N and not in N-1 stays: the hidden count is lines at zero in both years
      isZero: (line) => isZeroAmount(line.value) && isZeroAmount(previousLines?.get(line.id)?.value),
      toRow: (line, level) => ({
        id: line.id,
        level,
        label: line.lineLabel,
        hideLabel: line.hideLabel,
        // Form codes are not printed for an association
        formCode: isAssociation ? undefined : line.formCode,
        // Totals and the intermediate results of the model (résultat d'exploitation...)
        kind:
          (isAssociation ? isAssociationTotalLabel(line.lineLabel) : /RÉSULTAT|BÉNÉFICE/.test(line.lineLabel) || line.lineLabel.toLowerCase().includes('total'))
            ? 'total'
            : line.children && line.children.length > 0
              ? 'section'
              : 'line',
        // A line that exists now but not in N-1 shows "-"; without N-1 the cell stays empty
        values:
          isAssociation && previousLines
            ? { montant: line.value, previous: previousLines.get(line.id)?.value ?? null }
            : { montant: line.value },
        ...(line.hasDrafts && { draft: true }),
      }),
    })
  const produits = incomeStatement ? flatten(incomeStatement.produits.lines, previousIndex('produits')) : null
  const charges = incomeStatement ? flatten(incomeStatement.charges.lines, previousIndex('charges')) : null
  const columns = isAssociation ? ASSOCIATION_COLUMNS : AMOUNT_COLUMNS
  const previousTotal = (total: number | undefined): Record<string, number> =>
    isAssociation && previous.status === 'ready' && total !== undefined ? { previous: total } : {}
  // « Contributions volontaires en nature » (art. 211-3), outside the editable layout: N, and N-1 when it loaded
  const volunteer =
    incomeStatement && isAssociation
      ? compareVolunteerContributions(
          incomeStatement.volunteerContributions ?? null,
          previous.status === 'ready' ? (previous.data.volunteerContributions ?? null) : undefined,
        )
      : null
  const volunteerCategory = volunteer ? volunteerRows('categorie', volunteer.byCategory, hideZeroLines) : null
  const volunteerDestination = volunteer ? volunteerRows('destination', volunteer.byDestination, hideZeroLines) : null
  const hiddenCount =
    (produits?.hiddenCount ?? 0) +
    (charges?.hiddenCount ?? 0) +
    (volunteerCategory?.hiddenCount ?? 0) +
    (volunteerDestination?.hiddenCount ?? 0)

  if (!companyId) {
    return (
      <NoCompanySelected 
        description="Veuillez sélectionner une société pour voir le compte de résultat"
      />
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Compte de résultat"
        description={
          legalTypeSettled
            ? isAssociation
              ? "Les produits et les charges de l'exercice, et l'excédent ou le déficit qui en découle."
              : "Les produits et les charges de l'exercice, et le résultat qui en découle."
            : undefined
        }
        docsHref={docsUrl('incomeStatement')}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href={`/${companyId}/reports/income-statement/config`}>
                <Settings aria-hidden />
                Configuration
              </Link>
            </Button>
            <Button
              variant="outline"
              onClick={() => handleExport('excel')}
              disabled={!incomeStatement}
            >
              <Download aria-hidden />
              Exporter Excel
            </Button>
            <Button onClick={() => handleExport('pdf')} disabled={!incomeStatement}>
              <Download aria-hidden />
              Exporter PDF
            </Button>
          </>
        }
      />
      <ReportsEmptyHint companyId={companyId} />

      <Card>
        <CardHeader>
          <CardTitle>Paramètres</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="is-fiscal-year" className="mb-2 block">Exercice</Label>
              <Select
                value={selectedFiscalYearId}
                onValueChange={setSelectedFiscalYearId}
              >
                <SelectTrigger id="is-fiscal-year">
                  <SelectValue placeholder="Sélectionner un exercice" />
                </SelectTrigger>
                <SelectContent>
                  {fiscalYears.map((fy) => (
                    <SelectItem key={fy.id} value={fy.id}>
                      {fy.year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {/* ANC 2018-06 has a single model per statement: an association has no variant to choose */}
            {legalTypeSettled && !isAssociation && (
              <div>
                <Label htmlFor="is-variant" className="mb-2 block">Variante</Label>
                <Select value={variant} onValueChange={(v) => setVariant(v as 'complete' | 'simplified')}>
                  <SelectTrigger id="is-variant">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="complete">Complète</SelectItem>
                    <SelectItem value="simplified">Simplifiée</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div className="mt-4">
            <HideZeroLinesToggle
              id="is-hide-zero-lines"
              checked={hideZeroLines}
              onCheckedChange={setHideZeroLines}
              hiddenCount={hiddenCount}
            />
          </div>
          <div className="mt-4">
            <IncludeDraftsToggle id="is-include-drafts" checked={includeDrafts} onCheckedChange={setIncludeDrafts} />
          </div>
          <Separator className="my-4" />
          {isAssociation && selectedYearRecord && (
            <p id="is-periods" className="mb-4 text-xs text-muted-foreground">
              {periodsSentence(selectedYearRecord, previousYear)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {isAssociation ? (
              <>
                Le compte de résultat est établi avant l&apos;écriture de clôture (journal CL)&nbsp;: un exercice clôturé
                présente son excédent ou son déficit réel.
              </>
            ) : (
              <>
                Le compte de résultat est établi avant l&apos;écriture de clôture (journal CL)&nbsp;: un exercice clôturé
                présente son résultat réel.
              </>
            )}
          </p>
        </CardContent>
      </Card>

      {incomeStatement?.provisional && <ProvisionalBanner />}

      <LayoutNotice
        companyId={companyId}
        kind="income-statement"
        variant={variant}
        status={incomeStatement?.layoutStatus}
        hasWarnings={(incomeStatement?.warnings?.length ?? 0) > 0}
        onReset={() => setReloadKey((k) => k + 1)}
      />

      {incomeStatement?.warnings && incomeStatement.warnings.length > 0 && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Configuration du compte de résultat à vérifier</AlertTitle>
          <AlertDescription>
            <ul className="list-disc list-inside space-y-1">
              {incomeStatement.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {previous.status === 'error' && <PreviousYearAlert retrying={previous.retrying} onRetry={previous.retry} />}

      {legalTypeFailed ? (
        <LegalTypeAlert onRetry={retryLegalType} />
      ) : loading ? (
        <Card aria-busy="true" aria-label="Chargement du compte de résultat">
          <CardContent className="pt-6">
            <Skeleton className="h-96" />
          </CardContent>
        </Card>
      ) : incomeStatement && produits && charges ? (
        // Side by side only when each half keeps a readable label next to its
        // amount column (container from 68rem, about a 1440 px window with
        // the sidebar); otherwise Produits then Charges.
        <div className="@container/statements">
          <div className="grid max-w-5xl grid-cols-1 gap-6 @min-[68rem]/statements:max-w-none @min-[68rem]/statements:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>Produits</CardTitle>
              </CardHeader>
              <CardContent>
                <StatementTable
                  label="Produits"
                  columns={columns}
                  rows={produits.rows}
                  describedBy={isAssociation ? 'is-periods' : undefined}
                  footer={{
                    label: 'Total produits',
                    values: {
                      montant: incomeStatement.totalProduits,
                      ...previousTotal(previous.status === 'ready' ? previous.data.totalProduits : undefined),
                    },
                  }}
                />
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>Charges</CardTitle>
              </CardHeader>
              <CardContent>
                <StatementTable
                  label="Charges"
                  columns={columns}
                  rows={charges.rows}
                  describedBy={isAssociation ? 'is-periods' : undefined}
                  footer={{
                    label: 'Total charges',
                    values: {
                      montant: incomeStatement.totalCharges,
                      ...previousTotal(previous.status === 'ready' ? previous.data.totalCharges : undefined),
                    },
                  }}
                />
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {!loading && incomeStatement && isAssociation ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Excédent ou déficit</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-6 sm:grid-cols-2">
              <ResultFigure
                label="Exercice N"
                amount={incomeStatement.netResult}
                word={resultWord(incomeStatement.netResult, legalType)}
              />
              {previous.status === 'ready' ? (
                <ResultFigure
                  label="Exercice N-1"
                  amount={previous.data.netResult}
                  word={resultWord(previous.data.netResult, legalType)}
                />
              ) : (
                <ResultFigure label="Exercice N-1" empty={previous.status === 'none' ? 'Aucun exercice précédent' : previous.status === 'error' ? 'Indisponible' : ''} />
              )}
            </CardContent>
          </Card>
          {volunteer && volunteerCategory && volunteerDestination && (
            <VolunteerContributionsCard
              volunteer={volunteer}
              category={volunteerCategory.rows}
              destination={volunteerDestination.rows}
            />
          )}
        </>
      ) : incomeStatement && legalTypeSettled && !isAssociation ? (
        <Card>
          <CardHeader>
            <CardTitle>Résultat net</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold num">{formatStatementAmount(incomeStatement.netResult)}</p>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}

/** One year of the result card: its amount and, under a non-zero amount, the word that carries the sign. */
function ResultFigure({ label, amount, word, empty }: { label: string; amount?: number; word?: string | null; empty?: string }) {
  return (
    <div>
      <p className="text-sm text-muted-foreground">{label}</p>
      {amount === undefined ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <>
          <p className="text-2xl font-semibold num">{formatStatementAmount(amount)}</p>
          {word && <p className="text-sm">{word}</p>}
        </>
      )}
    </div>
  )
}

/** Rows of one side of the block: a row at zero in N and in N-1 follows « Masquer les lignes à zéro »; the total is the footer. */
function volunteerRows(
  side: string,
  rows: VolunteerContributionComparisonRow[],
  hideZeroLines: boolean,
): { rows: StatementRow[]; hiddenCount: number } {
  const lines = rows.filter((row) => !row.isTotal)
  const shown = lines.filter(
    (row) => !hideZeroLines || !(isZeroAmount(fromCents(row.currentCents)) && isZeroAmount(fromCents(row.previousCents ?? 0))),
  )
  return {
    rows: shown.map((row) => ({
      id: `${side}-${row.label}`,
      level: 0,
      label: row.label,
      kind: 'line',
      values: volunteerValues(row),
    })),
    hiddenCount: lines.length - shown.length,
  }
}

function volunteerValues(row: VolunteerContributionComparisonRow): StatementRow['values'] {
  const values: StatementRow['values'] = { montant: fromCents(row.currentCents) }
  // Without N-1 (none, or failed to load) the cell stays empty
  if (row.previousCents !== null) values.previous = fromCents(row.previousCents)
  return values
}

function VolunteerContributionsCard({
  volunteer,
  category,
  destination,
}: {
  volunteer: VolunteerContributionComparison
  category: StatementRow[]
  destination: StatementRow[]
}) {
  const totalOf = (rows: VolunteerContributionComparisonRow[]) => {
    const total = rows.find((row) => row.isTotal)
    return total ? volunteerValues(total) : {}
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Contributions volontaires en nature
        </CardTitle>
        <CardDescription>
          Bénévolat, dons et prestations reçus gratuitement, valorisés hors bilan. Ces montants ne changent pas l&apos;excédent
          ou le déficit.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {volunteer.warnings.length > 0 && (
          <Alert>
            <AlertTriangle className="h-4 w-4" aria-hidden />
            <AlertTitle>Contributions volontaires en nature à vérifier</AlertTitle>
            <AlertDescription>
              <ul className="list-disc list-inside space-y-1">
                {volunteer.warnings.map((warning) => (
                  <li key={`${warning.year}-${warning.message}`} className="break-words">
                    Exercice {warning.year}&nbsp;: {warning.message}
                  </li>
                ))}
              </ul>
              <p className="mt-2">Vérifiez le compte utilisé dans vos écritures de contributions volontaires.</p>
            </AlertDescription>
          </Alert>
        )}
        <div className="@container/statements">
          <div className="grid grid-cols-1 gap-6 @min-[68rem]/statements:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold">Par catégorie</h3>
              <StatementTable
                label="Par catégorie"
                columns={ASSOCIATION_COLUMNS}
                rows={category}
                describedBy="is-periods"
                footer={{ label: 'Total', values: totalOf(volunteer.byCategory) }}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold">Par destination</h3>
              <StatementTable
                label="Par destination"
                columns={ASSOCIATION_COLUMNS}
                rows={destination}
                describedBy="is-periods"
                footer={{ label: 'Total', values: totalOf(volunteer.byDestination) }}
              />
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
