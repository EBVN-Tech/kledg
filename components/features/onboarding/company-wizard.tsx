'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Controller, useFieldArray, useForm, type FieldPath, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowLeft, ArrowRight, Check, ExternalLink, Plus, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AmountInput } from '@/components/ui/amount-input'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { DateInput } from '@/components/ui/date-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Amount, Field, HelpTip, formatAmount } from '@/components/shared'
import { CompanyNameWithForm } from '@/components/features/companies/legal-form-tag'
import { ASSOCIATION_FORM_HELP, RnaField, legalFormOptionLabel } from '@/components/features/companies/association-fields'
import { cn } from '@/lib/utils'
import { docsUrl } from '@/lib/docs-links'
import { formatIsoDateFr, localDateToIso } from '@/lib/utils/date'
import { formatEuros } from '@/lib/utils/law-format'
import { LEGAL_FORMS, isLegalType, legalFormName, legalFormTag, type LegalType } from '@/lib/companies/legal-forms'
import { normalizeRna } from '@/lib/companies/rna'
import { termsOf } from '@/lib/companies/vocabulary'
import { sirenChecksumValid, type SirenLookupResult } from '@/lib/companies/siren-lookup'
import {
  CreateCompanySchema,
  checkFirstFiscalYear,
  shareCapitalCents,
  suggestFirstFiscalYear,
  type CreateCompanyData,
  type CreateCompanyInput,
} from '@/lib/companies/company-wizard'
import { simplifiedVatRegimeAvailability } from '@/lib/companies/simplified-vat-regime'
import {
  ca3Periodicity,
  firstCorporateTaxPeriod,
  fiscalYearLength,
  franchiseEligibility,
  returnAttachments,
  simplifiedRegimeFiling,
  simplifiedRegimeInstalments,
  simplifiedRegimeOption,
  simplifiedVatRegimeThresholds,
  type ReturnDocument,
} from '@kledg/law'
import { plural } from '@/lib/utils/plural'
import { DisplayModeStep } from './display-mode-step'

type StepKey = 'identity' | 'fiscal' | 'capital' | 'review'

const COMPANY_STEPS: ReadonlyArray<{ key: StepKey; label: string }> = [
  { key: 'identity', label: 'Identité' },
  { key: 'fiscal', label: 'Exercice et impôts' },
  { key: 'capital', label: 'Capital et associés' },
  { key: 'review', label: 'Vérifier' },
]
/** An association has no capital in shares nor corporate tax: no capital step, and VAT replaces "impôts". */
const ASSOCIATION_STEPS: ReadonlyArray<{ key: StepKey; label: string }> = [
  { key: 'identity', label: 'Identité' },
  { key: 'fiscal', label: 'Exercice et TVA' },
  { key: 'review', label: 'Vérifier' },
]
/** Shown after the creation to a user who never chose a display mode (docs/mode-simple.md). */
const DISPLAY_MODE_STEP = 'Utilisation'

/** Message of CreateCompanySchema for an empty name, worded for a company. */
const COMPANY_NAME_REQUIRED = 'Indiquez le nom de la société.'

/** Forms taxed at the income tax of their partners by default (no corporate tax). */
const INCOME_TAX_FORMS: ReadonlySet<string> = new Set(['SCI', 'SNC', 'EI'])

const STEP_FIELDS: Record<StepKey, Array<FieldPath<CreateCompanyInput>>> = {
  identity: ['name', 'siren', 'legalType', 'rna', 'activityCode', 'foundationDate', 'email', 'phone', 'headOffice'],
  fiscal: ['firstFiscalYear', 'vatRegime', 'corporateTaxRegime', 'includeOptionalAccounts'],
  capital: ['totalShares', 'shareNominalValueCents', 'shareholders'],
  review: [],
}

type VatOption = { value: 'simplified' | 'normal' | 'franchise'; label: string; help: string }

/** Association liable to VAT or not: the question that comes before the regime (BOI-TVA-CHAMP-30-10-30-10). */
const ASSOCIATION_VAT_LIABILITY_OPTIONS = [
  {
    value: 'no',
    label: 'Non assujettie à la TVA',
    help: "Aucune déclaration de TVA, les achats sont comptabilisés toutes taxes comprises. C'est le cas habituel.",
  },
  {
    value: 'yes',
    label: 'Assujettie à la TVA',
    help: "L'association a une activité lucrative soumise à la TVA\u00a0: vous choisissez ensuite son régime de déclaration.",
  },
] as const

const VAT_LABELS: Record<VatOption['value'], string> = {
  simplified: 'Réel simplifié',
  normal: 'Réel normal',
  franchise: 'Franchise en base',
}

/**
 * The VAT regimes a new company can choose for its first fiscal year: the
 * réel simplifié only while it still exists for that exercice (loi n°
 * 2025-127, art. 38, VI, `simplifiedVatRegimeEnd`), its returns
 * (`simplifiedRegimeFiling`, CGI art. 287, 3), its acomptes, whether the
 * réel normal can be chosen instead (`simplifiedRegimeOption`, CIBS art.
 * L162-1) and the franchise text from @kledg/law on the first day of the
 * exercice.
 */
function vatOptions(input: { start: string; end: string; today: string }): { options: VatOption[]; simplifiedNote: string | null } {
  const day = input.today > input.start ? input.today : input.start
  const simplified = simplifiedVatRegimeAvailability({ start: input.start, asOf: input.today, exerciceEnd: input.end })
  const options: VatOption[] = []
  if (simplified.offered) {
    options.push({ value: 'simplified', label: VAT_LABELS.simplified, help: `${simplifiedReturnsText(day, input.end)} ${firstExerciceInstalmentsText(day, input.end)}. ${simplified.note ?? ''}`.trim() })
  }
  const ca3 = ca3PeriodicityText(day)
  const option = simplifiedRegimeOption({ asOf: input.start, conditionsMet: true })
  const onOption = option.applicable && option.renunciationPossible ? ', possible sur option' : ''
  options.push({
    value: 'normal',
    label: VAT_LABELS.normal,
    help: simplified.offered ? `${ca3} Obligatoire ${simplifiedThresholdsText(day)}${onOption}.` : ca3,
  })
  const franchise = franchiseEligibility({ asOf: day, activity: 'general', previousYear: NO_TURNOVER, currentYear: NO_TURNOVER })
  const article = franchise.applicable ? franchise.sources.map((s) => s.label).join(', ') : null
  options.push({
    value: 'franchise',
    label: VAT_LABELS.franchise,
    help: `Pas de TVA facturée ni récupérée, sous un plafond de chiffre d'affaires. ${
      article ? `Les factures portent la mention "TVA non applicable" suivie de l'article qui l'accorde (${article}).` : 'Kledg ne connaît pas la règle de la franchise à cette date.'
    }`,
  })
  return { options, simplifiedNote: simplified.offered ? null : simplified.note }
}

const NO_TURNOVER = { allCents: 0, servicesCents: 0 }

/**
 * Where the réel normal becomes compulsory: the thresholds of the réel simplifié of the year of `day`
 * (simplifiedVatRegimeThresholds, CIBS art. L162-4 and L162-5), for both kinds of activity since the
 * wizard does not ask it. Without thresholds held for that day, the sentence names them only.
 */
function simplifiedThresholdsText(day: string): string {
  const sales = simplifiedVatRegimeThresholds({ asOf: day, activity: 'sales_lodging' })
  const other = simplifiedVatRegimeThresholds({ asOf: day, activity: 'other' })
  if (!sales.applicable || !other.applicable) return 'au-delà des seuils du réel simplifié'
  const article = [...new Set([...sales.sources, ...other.sources].map((s) => s.label))].join(', ')
  return `au-delà de ${formatEuros(sales.previousYearCents)} de chiffre d'affaires l'année précédente pour la vente de biens ou l'hébergement, ${formatEuros(other.previousYearCents)} pour les autres activités (${article})`
}

/**
 * The returns of a new company under the réel simplifié (CGI art. 287, 3 to
 * 3 ter, `simplifiedRegimeFiling`), asked with no VAT for a previous year.
 */
function simplifiedReturnsText(day: string, exerciceEnd: string): string {
  const rule = simplifiedRegimeFiling({ asOf: day, previousYearVatCents: 0, transitionalExerciceEnd: exerciceEnd })
  if (!rule.applicable) return 'Des déclarations (règle non connue de Kledg à cette date)'
  if (rule.filing === 'annual') return 'Une déclaration annuelle (CA12)'
  if (rule.filing === 'monthly') return 'Une déclaration CA3 chaque mois'
  if (rule.filing === 'quarterly') return 'Une déclaration CA3 chaque trimestre'
  return 'Plus de déclaration au réel simplifié'
}

/**
 * The acomptes of the first exercice under the réel simplifié: CGI art. 287,
 * 3 bases them on the tax due for the previous exercice, which a new company
 * has not, so `simplifiedRegimeInstalments` is asked with no tax (0 cents).
 */
function firstExerciceInstalmentsText(day: string, exerciceEnd: string): string {
  const rule = simplifiedRegimeInstalments({ asOf: day, previousExerciceVatCents: 0, transitionalExerciceEnd: exerciceEnd })
  if (!rule.applicable || !rule.instalmentsProvided) return 'sans acompte'
  const source = rule.sources.map((s) => s.label).join(', ')
  if (rule.exempt) {
    const threshold = rule.exemptionThresholdCents !== null ? `, puis des acomptes les exercices suivants si la taxe de l'exercice précédent atteint ${formatEuros(rule.exemptionThresholdCents)}` : ''
    return `sans acompte le premier exercice, faute de taxe due l'exercice précédent${threshold} (${source})`
  }
  const count = rule.instalments.length
  return `et ${count === 2 ? 'deux' : count} acomptes dans l'année (${source})`
}

/** CA3 periodicity of a new company at the réel normal on `day` (CGI art. 287), from ca3Periodicity with no turnover nor VAT yet. */
function ca3PeriodicityText(day: string): string {
  const rule = ca3Periodicity({ asOf: day, previousYearCents: 0, currentYearCents: 0, annualVatCents: 0 })
  if (!rule.applicable) return 'Une déclaration CA3 par période. Kledg ne connaît pas la règle de périodicité de la CA3 à cette date.'
  const source = rule.sources.map((s) => s.label).join(', ')
  if (rule.annualVatThresholdCents !== null) return `Une déclaration CA3 chaque mois, ou chaque trimestre si la TVA de l'année est inférieure à ${formatEuros(rule.annualVatThresholdCents)} (${source}).`
  if (rule.turnoverThresholds) return `Une déclaration CA3 chaque trimestre tant que le chiffre d'affaires ne dépasse pas ${formatEuros(rule.turnoverThresholds.previousYearCents)} l'année précédente et ${formatEuros(rule.turnoverThresholds.currentYearCents)} l'année en cours, chaque mois au-delà ou sur option (${source}).`
  return `Une déclaration CA3 ${rule.periodicity === 'monthly' ? 'chaque mois' : 'chaque trimestre'} (${source}).`
}

/** End of the first IS period of a company created on `created` whose first exercice closes on `firstClosing` (CGI art. 209, I), in a sentence. */
function firstIsPeriodText(created: string | null, firstClosing: string): string {
  const fallback = "Pour une société à l'impôt sur les sociétés, la première période d'imposition (CGI, art. 209, I)"
  const isDay = (d: string | null): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)
  if (!isDay(created) || !isDay(firstClosing) || firstClosing < created) return `${fallback} dépend des dates de création et de clôture du premier exercice.`
  const rule = firstCorporateTaxPeriod({ created, firstClosing })
  if (!rule.applicable) return `${fallback}\u00a0: Kledg ne connaît pas la règle à cette date.`
  const source = rule.sources.map((s) => s.label).join(', ')
  if (!rule.ruleApplies) return `Pour une société à l'impôt sur les sociétés, la première période d'imposition est le premier exercice (${source}).`
  return rule.twoPeriods
    ? `Pour une société à l'impôt sur les sociétés, la première période d'imposition se termine le ${formatIsoDateFr(rule.firstPeriodEnd)}, avant la clôture choisie\u00a0: le premier exercice est imposé en deux périodes (${source}).`
    : `Pour une société à l'impôt sur les sociétés, la première période d'imposition se termine avec le premier exercice, au plus tard le ${formatIsoDateFr(rule.firstPeriodEnd)} (${source}).`
}

// LAW-MISSING: the DGFiP tables carrying the documents of each regime (2033-A to 2033-G under the régime simplifié,
// 2050 to 2059-G under the réel normal): DGFiP practice, not in CGI ann. III art. 38 (returnAttachments lists the documents)
const LIASSE_TABLES = { simplified: '2033', normal: '2050 à 2059' } as const

/** The statements among the documents of the return (the rest are its annexed tables). */
const STATEMENTS: ReadonlySet<ReturnDocument> = new Set(['balanceSheet', 'incomeStatement', 'simplifiedBalanceSheet', 'simplifiedIncomeStatement'])

/**
 * The corporate tax regimes, with the documents each attaches to the return
 * of results (CGI ann. III, art. 38, II and III, `returnAttachments` of
 * @kledg/law) at the closing of the first fiscal year.
 */
function isOptions(input: { closing: string; legalPerson: boolean }): Array<{ value: 'simplified' | 'normal' | 'none'; label: string; help: string }> {
  const documents = (regime: 'simplified' | 'normal') => {
    const r = returnAttachments({ asOf: input.closing, regime, legalPerson: input.legalPerson })
    if (!r.applicable) return 'documents à joindre non connus de Kledg à cette date'
    const annexes = r.documents.filter((d) => !STATEMENTS.has(d)).length
    const statements = regime === 'simplified' ? 'bilan et compte de résultat simplifiés' : 'bilan et compte de résultat'
    return `${statements} et ${plural(annexes, 'tableau annexe', 'tableaux annexes')}`
  }
  return [
    {
      value: 'simplified',
      label: "Régime simplifié d'imposition",
      help: `Liasse simplifiée (${LIASSE_TABLES.simplified})\u00a0: ${documents('simplified')}, pour les sociétés sous les seuils du réel normal. Le cas le plus courant.`,
    },
    {
      value: 'normal',
      label: 'Régime réel normal',
      help: `Liasse complète (${LIASSE_TABLES.normal})\u00a0: ${documents('normal')}, au-delà des seuils ou sur option.`,
    },
    {
      value: 'none',
      label: "Pas d'impôt sur les sociétés",
      help: "Le résultat est imposé chez les associés à l'impôt sur le revenu\u00a0: cas habituel d'une SCI, d'une SNC ou d'un entrepreneur individuel.",
    },
  ]
}

/**
 * What the schema validates: the values the chosen form does not use are left
 * out here, never lost from the form (they come back if the user comes back to
 * the form). An association has no corporate tax, no shares and no
 * shareholders, and is not liable to VAT unless the user says so; any other
 * form has no RNA.
 */
function valuesForLegalType(values: CreateCompanyInput, vatLiable: boolean): CreateCompanyInput {
  if (values.legalType !== 'ASSOCIATION') return { ...values, rna: undefined }
  return {
    ...values,
    vatRegime: vatLiable ? values.vatRegime : null,
    corporateTaxRegime: null,
    totalShares: null,
    shareNominalValueCents: null,
    shareholders: [],
  }
}

const schemaResolver = zodResolver(CreateCompanySchema)

type LookupState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'found'; company: SirenLookupResult }
  | { status: 'not_found' }
  | { status: 'unavailable'; message?: string }

/** The user's own calendar day (the browser's local date). */
function todayIso(): string {
  return localDateToIso(new Date())
}

function ChoiceCard({ value, label, help, id }: { value: string; label: string; help: string; id: string }) {
  return (
    <Label
      htmlFor={id}
      className="has-[[data-state=checked]]:border-foreground hover:bg-muted/40 flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal"
    >
      <RadioGroupItem value={value} id={id} className="mt-0.5" />
      <span className="space-y-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="text-muted-foreground block text-sm leading-snug">{help}</span>
      </span>
    </Label>
  )
}

function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-[12rem_1fr] sm:gap-4">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}

/**
 * Company creation in four steps: identity (prefilled from the public
 * company directory by SIREN), first fiscal year and tax regimes, capital
 * and shareholders, then a summary. An association has three: no capital step,
 * the RNA number in the identity, and VAT liability instead of the tax regimes
 * (docs/associations.md). One schema validates every step here
 * and again on the server (lib/companies/company-wizard.ts); nothing is
 * written before the last step. With `askDisplayMode` (a user who never
 * chose a display mode), a fifth step follows the creation: "Comment
 * voulez-vous utiliser Kledg ?" (DisplayModeStep).
 */
export function CompanyWizard({ askDisplayMode = false }: { askDisplayMode?: boolean } = {}) {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [lookup, setLookup] = useState<LookupState>({ status: 'idle' })
  const [fiscalTouched, setFiscalTouched] = useState(false)
  const [taxTouched, setTaxTouched] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  /** Slug of the company once created, while the display mode step is shown. */
  const [created, setCreated] = useState<string | null>(null)
  /** An association is liable to VAT only when it says so (BOI-TVA-CHAMP-30-10-30-10). */
  const [vatLiable, setVatLiable] = useState(false)
  const vatLiableRef = useRef(vatLiable)
  useEffect(() => {
    vatLiableRef.current = vatLiable
  }, [vatLiable])
  const today = useMemo(todayIso, [])

  const form = useForm<CreateCompanyInput, unknown, CreateCompanyData>({
    resolver: ((values, context, options) =>
      schemaResolver(valuesForLegalType(values, vatLiableRef.current), context, options)) as Resolver<
      CreateCompanyInput,
      unknown,
      CreateCompanyData
    >,
    defaultValues: {
      name: '',
      siren: '',
      legalType: null,
      rna: '',
      activityCode: '',
      foundationDate: null,
      email: '',
      phone: '',
      headOffice: { siret: '', street: '', street2: '', postalCode: '', city: '' },
      firstFiscalYear: suggestFirstFiscalYear({ today }),
      includeOptionalAccounts: false,
      totalShares: null,
      shareNominalValueCents: null,
      shareholders: [],
    },
  })
  const { register, control, watch, setValue, getValues, trigger, formState } = form
  const { errors, isDirty } = formState
  const shareholders = useFieldArray({ control, name: 'shareholders' })

  // Never lose what was typed: warn before leaving with unsaved input.
  useEffect(() => {
    if (!isDirty || submitting || created) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty, submitting, created])

  const values = watch()
  const legalType = values.legalType ?? null
  const isIndividual = legalType === 'EI'
  const isAssociation = legalType === 'ASSOCIATION'
  const terms = termsOf(legalType)
  const steps = isAssociation ? ASSOCIATION_STEPS : COMPANY_STEPS
  const stepKey: StepKey = steps[step]?.key ?? 'identity'
  const lastStep = steps.length - 1
  const stepLabels: readonly string[] = [...steps.map((s) => s.label), ...(askDisplayMode ? [DISPLAY_MODE_STEP] : [])]
  const fiscalYear = values.firstFiscalYear
  const fiscalCheck = checkFirstFiscalYear({
    startDate: fiscalYear.startDate,
    endDate: fiscalYear.endDate,
    isFirst: fiscalYear.isFirst,
    subjectToCorporateTax: !isAssociation && values.corporateTaxRegime !== null,
    foundationDate: values.foundationDate,
    legalType,
  })
  const vat = vatOptions({ start: fiscalYear.startDate || today, end: fiscalYear.endDate || fiscalYear.startDate || today, today })
  const corporateTaxOptions = isOptions({ closing: fiscalYear.endDate || fiscalYear.startDate || today, legalPerson: !isIndividual })
  const simplifiedOffered = vat.options.some((option) => option.value === 'simplified')
  // A first fiscal year moved past the end of the réel simplifié drops that choice
  useEffect(() => {
    if (!simplifiedOffered && getValues('vatRegime') === 'simplified') setValue('vatRegime', undefined as never, { shouldDirty: true })
  }, [simplifiedOffered, getValues, setValue])
  // L123-12 through @kledg/law: its article and the inventory day of an exercice longer than a year
  const lengthRule = fiscalYear.startDate ? fiscalYearLength({ start: fiscalYear.startDate, end: `${Number(fiscalYear.startDate.slice(0, 4)) + 3}${fiscalYear.startDate.slice(4)}` }) : null
  const lengthSource = lengthRule?.applicable ? lengthRule.sources.map((s) => s.label).join(', ') : null
  const inventoryDueBy = lengthRule?.applicable ? lengthRule.inventoryDueBy : null
  const capitalCents = shareCapitalCents(values.totalShares, values.shareNominalValueCents)
  const heldShares = (values.shareholders ?? []).reduce((sum, s) => sum + (Number(s.numberOfShares) || 0), 0)

  /** Proposes the first fiscal year again while the user has not chosen one. */
  const refreshFiscalSuggestion = (foundationDate: string | null | undefined) => {
    if (fiscalTouched) return
    setValue('firstFiscalYear', suggestFirstFiscalYear({ today, foundationDate }), { shouldDirty: true })
  }

  const setLegalType = (value: LegalType | null) => {
    setValue('legalType', value, { shouldDirty: true })
    // Usual tax regime of the form, until the user chooses one in step 2.
    if (!taxTouched) setValue('corporateTaxRegime', value && INCOME_TAX_FORMS.has(value) ? null : 'simplified')
  }

  const runLookup = async () => {
    const siren = getValues('siren').replace(/\s+/g, '')
    if (!/^\d{9}$/.test(siren)) {
      await trigger('siren')
      return
    }
    setLookup({ status: 'loading' })
    try {
      const response = await fetch(`/api/companies/lookup?siren=${siren}`)
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        setLookup({ status: 'unavailable', message: body.error })
        return
      }
      const outcome = (await response.json()) as
        | { status: 'found'; company: SirenLookupResult }
        | { status: 'not_found' }
        | { status: 'unavailable' }
      if (outcome.status !== 'found') {
        setLookup(outcome)
        return
      }
      const company = outcome.company
      const dirty = { shouldDirty: true }
      setValue('name', company.name, dirty)
      if (company.legalType) setLegalType(company.legalType)
      setValue('activityCode', company.activityCode ?? '', dirty)
      if (company.creationDate) {
        setValue('foundationDate', company.creationDate, dirty)
        refreshFiscalSuggestion(company.creationDate)
      }
      if (company.headOffice) {
        setValue(
          'headOffice',
          {
            siret: company.headOffice.siret ?? '',
            street: company.headOffice.street ?? '',
            street2: company.headOffice.street2 ?? '',
            postalCode: company.headOffice.postalCode ?? '',
            city: company.headOffice.city ?? '',
          },
          dirty,
        )
      }
      setLookup({ status: 'found', company })
      void trigger(['name', 'siren'])
    } catch {
      setLookup({ status: 'unavailable' })
    }
  }

  const next = async () => {
    const fields = STEP_FIELDS[stepKey]
    const ok = fields.length === 0 || (await trigger(fields, { shouldFocus: true }))
    if (!ok) return
    if (stepKey === 'fiscal' && fiscalCheck.errors.length > 0) return
    setStep((s) => Math.min(s + 1, lastStep))
    window.scrollTo({ top: 0 })
  }

  const back = () => {
    setStep((s) => Math.max(s - 1, 0))
    window.scrollTo({ top: 0 })
  }

  const submit = form.handleSubmit(
    async (data) => {
      setSubmitting(true)
      try {
        const response = await fetch('/api/companies', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(isIndividual ? { ...data, totalShares: null, shareNominalValueCents: null, shareholders: [] } : data),
        })
        const body = (await response.json().catch(() => ({}))) as { error?: string; slug?: string; name?: string }
        if (!response.ok || !body.slug) {
          toast.error(body.error || (isAssociation ? "L'association n'a pas pu être créée. Réessayez." : "La société n'a pas pu être créée. Réessayez."))
          setSubmitting(false)
          return
        }
        toast.success(`${terms.entityLabel} « ${body.name} » créée`)
        window.dispatchEvent(new Event('companies:refresh'))
        if (askDisplayMode) {
          // The company exists: the last step chooses how to use Kledg, then opens it
          setCreated(body.slug)
          setStep(steps.length)
          setSubmitting(false)
          window.scrollTo({ top: 0 })
          return
        }
        router.push(`/${body.slug}`)
        router.refresh()
      } catch {
        toast.error(
          isAssociation
            ? "L'association n'a pas pu être créée. Vérifiez votre connexion et réessayez."
            : "La société n'a pas pu être créée. Vérifiez votre connexion et réessayez.",
        )
        setSubmitting(false)
      }
    },
    () => {
      toast.error('Certaines informations sont à corriger\u00a0: revenez aux étapes signalées.')
      // Back to the first step with an error
      const failing = steps.findIndex(({ key }) => STEP_FIELDS[key].some((f) => f.split('.')[0] in errors))
      if (failing >= 0) setStep(failing)
    },
  )

  const sirenValue = (values.siren ?? '').replace(/\s+/g, '')

  const stepsNav = (
    <nav aria-label="Étapes de la création">
      <p className="text-muted-foreground mb-2 text-sm sm:hidden">
        Étape {step + 1} sur {stepLabels.length} : {stepLabels[step]}
      </p>
      <ol className="hidden gap-2 sm:flex">
        {stepLabels.map((label, index) => (
          <li
            key={label}
            aria-current={index === step ? 'step' : undefined}
            className={cn(
              'flex flex-1 items-center gap-2 border-t-2 pt-2 text-sm',
              index < step ? 'border-foreground text-foreground' : index === step ? 'border-foreground font-medium' : 'text-muted-foreground border-border',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full border text-xs num',
                index <= step ? 'border-foreground' : 'border-border',
              )}
            >
              {index < step ? <Check className="size-3" /> : index + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>
    </nav>
  )

  if (created) {
    return (
      <div className="max-w-3xl space-y-6">
        {stepsNav}
        <DisplayModeStep companySlug={created} />
      </div>
    )
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (step < lastStep) void next()
        else void submit(event)
      }}
      className="max-w-3xl space-y-6"
    >
      {stepsNav}

      {stepKey === 'identity' ? (
        <Card>
          <CardHeader>
            <CardTitle>{isAssociation ? "Identité de l'association" : 'Identité de la société'}</CardTitle>
            <CardDescription>
              Saisissez le SIREN&nbsp;: Kledg retrouve le nom, l&apos;adresse et la forme juridique dans l&apos;annuaire public
              des entreprises. Tout reste modifiable, et vous pouvez aussi tout saisir vous-même.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <Field
              label="SIREN"
              htmlFor="siren"
              required
              error={errors.siren?.message}
              hint={
                sirenValue.length === 9 && !sirenChecksumValid(sirenValue)
                  ? 'Ce numéro ne passe pas le contrôle du SIREN\u00a0: vérifiez-le.'
                  : 'Les 9 chiffres du numéro d’immatriculation, sur le Kbis ou l’avis de situation Insee.'
              }
            >
              {/* Own id: Field would otherwise give the wrapper the id of the input it labels */}
              <div id="siren-row" className="flex gap-2">
                <Input
                  id="siren"
                  inputMode="numeric"
                  autoComplete="off"
                  enterKeyHint="search"
                  spellCheck={false}
                  placeholder="ex. 912 345 675"
                  className="max-w-56"
                  // Field describes its child, here the wrapper: wire the hint and the error to the input itself
                  aria-describedby={errors.siren ? 'siren-hint siren-error' : 'siren-hint'}
                  aria-invalid={errors.siren ? true : undefined}
                  {...register('siren')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void runLookup()
                    }
                  }}
                />
                <Button type="button" variant="outline" onClick={() => void runLookup()} loading={lookup.status === 'loading'}>
                  <Search aria-hidden />
                  Rechercher
                </Button>
              </div>
            </Field>

            <div aria-live="polite">
              {lookup.status === 'found' ? (
                <Alert>
                  <Check aria-hidden />
                  <AlertTitle className="line-clamp-none">{terms.entityLabel} trouvée dans l&apos;annuaire des entreprises</AlertTitle>
                  <AlertDescription>
                    <p>
                      Les informations ci-dessous sont préremplies&nbsp;: vérifiez-les.
                      {lookup.company.natureJuridique === '5710'
                        ? " L'Insee ne distingue pas SAS et SASU\u00a0: choisissez SASU si la société a un associé unique."
                        : null}
                      {lookup.company.natureJuridique === '5499'
                        ? " L'Insee ne distingue pas SARL et EURL\u00a0: choisissez EURL si la société a un associé unique."
                        : null}
                      {isAssociation ? " Le numéro RNA ne vient pas de l'annuaire\u00a0: saisissez-le si vous l'avez." : null}
                    </p>
                    {!lookup.company.active ? (
                      <p className="text-destructive">Attention&nbsp;: cette {terms.entity} est indiquée comme cessée.</p>
                    ) : null}
                    <a
                      href={`https://annuaire-entreprises.data.gouv.fr/entreprise/${lookup.company.siren}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-link inline-flex items-center gap-1 underline-offset-4 hover:underline"
                    >
                      Voir la fiche publique
                      <ExternalLink aria-hidden className="size-3.5" />
                    </a>
                  </AlertDescription>
                </Alert>
              ) : lookup.status === 'not_found' ? (
                <p className="text-muted-foreground text-sm">
                  {isAssociation
                    ? "Aucune association publique avec ce SIREN dans l'annuaire (les associations non diffusibles n'y figurent pas). Saisissez les informations ci-dessous."
                    : "Aucune société publique avec ce SIREN dans l'annuaire (les sociétés non diffusibles n'y figurent pas). Saisissez les informations ci-dessous."}
                </p>
              ) : lookup.status === 'unavailable' ? (
                <p className="text-muted-foreground text-sm">
                  {lookup.message ??
                    "L'annuaire des entreprises ne répond pas pour l'instant. Saisissez les informations ci-dessous, la création n'en dépend pas."}
                </p>
              ) : null}
            </div>

            <Field
              label={isAssociation ? "Nom de l'association" : 'Nom de la société'}
              required
              error={isAssociation && errors.name?.message === COMPANY_NAME_REQUIRED ? "Indiquez le nom de l'association." : errors.name?.message}
              hint={
                isAssociation
                  ? "Le nom de l'association, tel qu'il figure dans ses statuts."
                  : "La dénomination sociale, telle qu'elle figure sur le Kbis."
              }
            >
              <Input id="name" placeholder="ex. Atelier Lumen" autoComplete="organization" {...register('name')} />
            </Field>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                label="Forme juridique"
                htmlFor="legalType"
                optional
                help={
                  <HelpTip term="Forme juridique">
                    Le type de société (SAS, SARL, SCI...). Il détermine notamment la réserve légale et le régime
                    d&apos;imposition habituel. {ASSOCIATION_FORM_HELP}
                  </HelpTip>
                }
              >
                <Select value={legalType ?? ''} onValueChange={(value) => setLegalType(isLegalType(value) ? value : null)}>
                  <SelectTrigger id="legalType" className="w-full">
                    <SelectValue placeholder="Choisir une forme juridique" />
                  </SelectTrigger>
                  <SelectContent>
                    {LEGAL_FORMS.map((form) => (
                      <SelectItem key={form.value} value={form.value}>
                        {legalFormOptionLabel(form)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Controller
                control={control}
                name="foundationDate"
                render={({ field }) => (
                  <Field label="Date de création" optional error={errors.foundationDate?.message} hint="Date d'immatriculation.">
                    <DateInput
                      id="foundationDate"
                      value={field.value ?? ''}
                      onValueChange={(iso) => {
                        field.onChange(iso || null)
                        refreshFiscalSuggestion(iso || null)
                      }}
                    />
                  </Field>
                )}
              />
            </div>

            {isAssociation ? (
              <RnaField
                id="rna"
                wizard
                registration={register('rna')}
                error={errors.rna?.message}
                onNormalize={(value) => setValue('rna', value, { shouldDirty: true })}
              />
            ) : null}

            <Field
              label="Code NAF (APE)"
              optional
              error={errors.activityCode?.message}
              hint="L'activité principale selon l'Insee, ex. 62.01Z."
            >
              <Input id="activityCode" className="max-w-40 font-mono" placeholder="ex. 62.01Z" {...register('activityCode')} />
            </Field>

            <fieldset className="space-y-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">Siège social</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="SIRET du siège" optional error={errors.headOffice?.siret?.message} hint="14 chiffres&nbsp;: le SIREN suivi de 5 chiffres.">
                  <Input id="headOffice.siret" inputMode="numeric" autoComplete="off" className="font-mono" {...register('headOffice.siret')} />
                </Field>
              </div>
              <Field label="Adresse" optional>
                <Input id="headOffice.street" placeholder="ex. 12 rue des Artisans" autoComplete="address-line1" {...register('headOffice.street')} />
              </Field>
              <Field label="Complément d'adresse" optional>
                <Input id="headOffice.street2" autoComplete="address-line2" {...register('headOffice.street2')} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
                <Field label="Code postal" optional>
                  <Input id="headOffice.postalCode" inputMode="numeric" autoComplete="postal-code" {...register('headOffice.postalCode')} />
                </Field>
                <Field label="Ville" optional>
                  <Input id="headOffice.city" autoComplete="address-level2" {...register('headOffice.city')} />
                </Field>
              </div>
            </fieldset>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field label={isAssociation ? "Email de l'association" : 'Email de la société'} optional error={errors.email?.message}>
                <Input id="email" type="email" autoComplete="email" spellCheck={false} placeholder="ex. contact@atelier-lumen.fr" {...register('email')} />
              </Field>
              <Field label="Téléphone" optional>
                <Input id="phone" type="tel" autoComplete="tel" placeholder="ex. 04 78 00 00 00" {...register('phone')} />
              </Field>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {stepKey === 'fiscal' ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Premier exercice dans Kledg</CardTitle>
              <CardDescription>
                L&apos;exercice est la période couverte par les comptes annuels, en principe un an. Kledg ouvre cet
                exercice et y prépare le plan comptable.{' '}
                <a href={docsUrl('fiscalYear')} target="_blank" rel="noreferrer" className="text-link underline-offset-4 hover:underline">
                  Comprendre l&apos;exercice
                </a>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <Controller
                control={control}
                name="firstFiscalYear.isFirst"
                render={({ field }) => (
                  <RadioGroup
                    aria-label={isAssociation ? "Situation de l'association" : 'Situation de la société'}
                    value={field.value ? 'first' : 'existing'}
                    onValueChange={(value) => {
                      setFiscalTouched(true)
                      field.onChange(value === 'first')
                    }}
                    className="gap-2"
                  >
                    <ChoiceCard
                      id="fy-first"
                      value="first"
                      label={isAssociation ? "L'association vient d'être créée" : "La société vient d'être créée"}
                      help="C'est son premier exercice&nbsp;: il commence à la création et peut durer moins ou plus d&apos;un an."
                    />
                    <ChoiceCard
                      id="fy-existing"
                      value="existing"
                      label={isAssociation ? "L'association existait déjà" : 'La société existait déjà'}
                      help="Kledg commence avec l'exercice en cours. Le guide Démarrer vous aidera ensuite à reprendre les soldes de l'exercice précédent."
                    />
                  </RadioGroup>
                )}
              />

              <div className="grid gap-5 sm:grid-cols-2">
                <Controller
                  control={control}
                  name="firstFiscalYear.startDate"
                  render={({ field }) => (
                    <Field label="Début de l'exercice" required error={errors.firstFiscalYear?.startDate?.message}>
                      <DateInput
                        id="fy-start"
                        value={field.value}
                        onValueChange={(iso) => {
                          setFiscalTouched(true)
                          field.onChange(iso)
                        }}
                      />
                    </Field>
                  )}
                />
                <Controller
                  control={control}
                  name="firstFiscalYear.endDate"
                  render={({ field }) => (
                    <Field
                      label="Date de clôture"
                      required
                      hint="Le dernier jour de l'exercice. Les exercices suivants clôtureront le même jour chaque année."
                    >
                      <DateInput
                        id="fy-end"
                        value={field.value}
                        onValueChange={(iso) => {
                          setFiscalTouched(true)
                          field.onChange(iso)
                        }}
                      />
                    </Field>
                  )}
                />
              </div>

              <div aria-live="polite" className="space-y-3">
                {fiscalCheck.errors.map((message) => (
                  <Alert key={message} variant="destructive">
                    <AlertDescription>{message}</AlertDescription>
                  </Alert>
                ))}
                {fiscalCheck.errors.length === 0 && fiscalCheck.months > 0 ? (
                  <p className="text-sm">
                    Exercice de <span className="num font-medium">{fiscalCheck.months} mois</span>, du{' '}
                    {formatIsoDateFr(fiscalYear.startDate)} au {formatIsoDateFr(fiscalYear.endDate)}.
                  </p>
                ) : null}
                {fiscalCheck.warnings.map((message) => (
                  <Alert key={message}>
                    <AlertDescription>{message}</AlertDescription>
                  </Alert>
                ))}
              </div>

              <details className="text-muted-foreground text-sm">
                <summary className="text-foreground cursor-pointer font-medium">Les règles de durée</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>
                    Un exercice dure en principe un an&nbsp;: les comptes sont arrêtés et l&apos;inventaire fait au moins une
                    fois tous les douze mois ({lengthSource ?? 'Code de commerce, art. L123-12'}).
                  </li>
                  <li>
                    Le premier exercice peut être plus court ou plus long&nbsp;: aucun texte ne fixe de durée minimale ni
                    maximale.{' '}
                    {inventoryDueBy
                      ? `S'il dépasse un an, un inventaire est à établir au plus tard le ${formatIsoDateFr(inventoryDueBy)}.`
                      : null}
                  </li>
                  {isAssociation ? null : <li>{firstIsPeriodText(values.foundationDate || fiscalYear.startDate || null, fiscalYear.endDate)}</li>}
                </ul>
              </details>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>TVA</CardTitle>
              <CardDescription>
                {isAssociation
                  ? 'Une association à gestion désintéressée, dont les activités sont surtout non lucratives, n\u2019est en général pas assujettie à la TVA (BOI-TVA-CHAMP-30-10-30-10). En cas de doute, demandez à votre expert-comptable.'
                  : 'Comment la société déclare la TVA. En cas de doute, reprenez le choix fait à la création (formulaire M0 ou guichet unique) ou demandez à votre expert-comptable.'}{' '}
                <a href={docsUrl('vat')} target="_blank" rel="noreferrer" className="text-link underline-offset-4 hover:underline">
                  La TVA expliquée
                </a>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {isAssociation ? (
                <RadioGroup
                  aria-label="Assujettissement de l'association à la TVA"
                  value={vatLiable ? 'yes' : 'no'}
                  onValueChange={(value) => setVatLiable(value === 'yes')}
                  className="gap-2"
                >
                  {ASSOCIATION_VAT_LIABILITY_OPTIONS.map((option) => (
                    <ChoiceCard key={option.value} id={`vat-liable-${option.value}`} {...option} />
                  ))}
                </RadioGroup>
              ) : null}
              {!isAssociation || vatLiable ? (
                <div className="space-y-2">
                  {isAssociation ? <h3 className="text-sm font-semibold">Régime de TVA</h3> : null}
                  <Controller
                    control={control}
                    name="vatRegime"
                    render={({ field }) => (
                      <RadioGroup
                        aria-label="Régime de TVA"
                        aria-describedby={errors.vatRegime ? 'vat-regime-error' : undefined}
                        value={field.value ?? ''}
                        onValueChange={field.onChange}
                        className="gap-2"
                      >
                        {vat.options.map((option) => (
                          <ChoiceCard key={option.value} id={`vat-${option.value}`} {...option} />
                        ))}
                      </RadioGroup>
                    )}
                  />
                  {vat.simplifiedNote ? <p className="text-muted-foreground text-sm">{vat.simplifiedNote}</p> : null}
                  {errors.vatRegime?.message ? (
                    <p id="vat-regime-error" role="alert" className="text-destructive text-sm">
                      {errors.vatRegime.message}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {isAssociation ? null : (
          <Card>
            <CardHeader>
              <CardTitle>Impôt sur les sociétés</CardTitle>
              <CardDescription>
                Le régime d&apos;imposition du résultat. Il décide de la liasse fiscale à déposer chaque année.{' '}
                <a href={docsUrl('calendar')} target="_blank" rel="noreferrer" className="text-link underline-offset-4 hover:underline">
                  Le calendrier d&apos;une petite société
                </a>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Controller
                control={control}
                name="corporateTaxRegime"
                render={({ field }) => (
                  <RadioGroup
                    aria-label="Régime d'impôt sur les sociétés"
                    value={field.value === null ? 'none' : (field.value ?? '')}
                    onValueChange={(value) => {
                      setTaxTouched(true)
                      field.onChange(value === 'none' ? null : value)
                    }}
                    className="gap-2"
                  >
                    {corporateTaxOptions.map((option) => (
                      <ChoiceCard key={option.value} id={`is-${option.value}`} {...option} />
                    ))}
                  </RadioGroup>
                )}
              />
              {errors.corporateTaxRegime?.message ? <p className="text-destructive text-sm">{errors.corporateTaxRegime.message}</p> : null}
            </CardContent>
          </Card>
          )}

          <Controller
            control={control}
            name="includeOptionalAccounts"
            render={({ field }) => (
              <div className="flex items-start gap-3">
                <Checkbox id="includeOptionalAccounts" checked={field.value === true} onCheckedChange={(checked) => field.onChange(checked === true)} />
                <div className="space-y-1">
                  <Label htmlFor="includeOptionalAccounts" className="font-normal">
                    Ajouter aussi les sous-comptes facultatifs du plan comptable
                  </Label>
                  <p className="text-muted-foreground text-sm">
                    Inutile pour commencer&nbsp;: le plan comptable général suffit, vous pourrez créer des comptes plus tard.
                  </p>
                </div>
              </div>
            )}
          />
        </>
      ) : null}

      {stepKey === 'capital' ? (
        <Card>
          <CardHeader>
            <CardTitle>Capital et associés</CardTitle>
            <CardDescription>
              Le capital social et sa répartition, tels qu&apos;indiqués dans les statuts. Facultatif&nbsp;: vous pourrez les
              compléter plus tard dans Informations.{' '}
              <a href={docsUrl('equity')} target="_blank" rel="noreferrer" className="text-link underline-offset-4 hover:underline">
                Capitaux propres et compte courant
              </a>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {isIndividual ? (
              <p className="text-muted-foreground text-sm">
                Un entrepreneur individuel n&apos;a pas de capital social ni d&apos;associés&nbsp;: passez à l&apos;étape suivante.
              </p>
            ) : (
              <>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Nombre de parts ou d'actions" optional error={errors.totalShares?.message}>
                    <Input
                      id="totalShares"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      placeholder="ex. 1000"
                      {...register('totalShares', { setValueAs: (v) => (v === '' || v === null ? null : Number(v)) })}
                    />
                  </Field>
                  <Controller
                    control={control}
                    name="shareNominalValueCents"
                    render={({ field }) => (
                      <Field label="Valeur nominale d'une part" optional error={errors.shareNominalValueCents?.message}>
                        <AmountInput id="shareNominalValueCents" value={field.value ?? null} onValueChange={field.onChange} placeholder="ex. 1,00" />
                      </Field>
                    )}
                  />
                  <div className="space-y-1 sm:col-span-2">
                    <p className="text-sm font-medium">Capital social</p>
                    <p className="text-sm">{capitalCents !== null ? <Amount value={capitalCents / 100} /> : <span className="text-muted-foreground">À calculer</span>}</p>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">Associés</h3>
                      <p className="text-muted-foreground text-sm">
                        {legalType === 'SASU' || legalType === 'EURL'
                          ? 'Une SASU ou une EURL a un seul associé.'
                          : 'Les personnes ou sociétés qui détiennent le capital.'}
                        {values.totalShares ? (
                          <>
                            {' '}
                            <span className="num">{heldShares}</span> parts réparties sur <span className="num">{values.totalShares}</span>.
                          </>
                        ) : null}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => shareholders.append({ type: 'PHYSICAL', firstName: '', name: '', numberOfShares: Math.max(1, (values.totalShares ?? 0) - heldShares) })}
                    >
                      <Plus aria-hidden />
                      Ajouter un associé
                    </Button>
                  </div>
                  {errors.shareholders?.message || errors.shareholders?.root?.message ? (
                    <p className="text-destructive text-sm">{errors.shareholders?.message ?? errors.shareholders?.root?.message}</p>
                  ) : null}
                  {shareholders.fields.length === 0 ? (
                    <p className="text-muted-foreground text-sm">Aucun associé ajouté.</p>
                  ) : (
                    <ul className="divide-y rounded-lg border">
                      {shareholders.fields.map((item, index) => {
                        const type = values.shareholders?.[index]?.type ?? 'PHYSICAL'
                        const rowErrors = errors.shareholders?.[index]
                        return (
                          <li key={item.id} className="grid items-start gap-3 p-3 sm:grid-cols-2 lg:grid-cols-[9rem_1fr_1fr_6rem_auto]">
                            <Controller
                              control={control}
                              name={`shareholders.${index}.type`}
                              render={({ field }) => (
                                <Field label="Type" htmlFor={`shareholders-${index}-type`}>
                                  <Select value={field.value} onValueChange={field.onChange}>
                                    <SelectTrigger id={`shareholders-${index}-type`} className="w-full">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="PHYSICAL">Personne</SelectItem>
                                      <SelectItem value="LEGAL">Société</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </Field>
                              )}
                            />
                            {type === 'PHYSICAL' ? (
                              <Field label="Prénom" error={rowErrors?.firstName?.message}>
                                <Input id={`shareholders-${index}-firstName`} {...register(`shareholders.${index}.firstName`)} />
                              </Field>
                            ) : (
                              <div className="max-lg:hidden" />
                            )}
                            <Field label={type === 'PHYSICAL' ? 'Nom' : 'Dénomination'} error={rowErrors?.name?.message}>
                              <Input id={`shareholders-${index}-name`} {...register(`shareholders.${index}.name`)} />
                            </Field>
                            <Field label="Parts" error={rowErrors?.numberOfShares?.message}>
                              <Input
                                id={`shareholders-${index}-shares`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                {...register(`shareholders.${index}.numberOfShares`, { valueAsNumber: true })}
                              />
                            </Field>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="hover:text-destructive justify-self-end lg:mt-7"
                              aria-label={`Retirer l'associé ${index + 1}`}
                              title="Retirer"
                              onClick={() => shareholders.remove(index)}
                            >
                              <Trash2 aria-hidden />
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      {stepKey === 'review' ? (
        <Card>
          <CardHeader>
            <CardTitle>Vérifier avant de créer</CardTitle>
            <CardDescription>
              Kledg crée {isAssociation ? "l'association" : 'la société'}, son premier exercice, le plan comptable général
              (PCG) et les journaux habituels (achats, ventes, banque, opérations diverses, à-nouveaux).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <SummaryRow label={terms.entityLabel}>
                <CompanyNameWithForm name={values.name || 'Sans nom'} legalType={legalType} nameClassName="font-medium" />
                {legalType && legalFormName(legalType) !== legalFormTag(legalType) ? (
                  <span className="text-muted-foreground block text-xs">{legalFormName(legalType)}</span>
                ) : null}
              </SummaryRow>
              <SummaryRow label="SIREN">
                <span className="num font-mono">{sirenValue.replace(/(\d{3})(?=\d)/g, '$1 ')}</span>
              </SummaryRow>
              {isAssociation ? (
                <SummaryRow label="Numéro RNA">
                  {normalizeRna(values.rna ?? '') || <span className="text-muted-foreground">Non renseigné</span>}
                </SummaryRow>
              ) : null}
              {values.headOffice?.street || values.headOffice?.city ? (
                <SummaryRow label="Siège social">
                  {[values.headOffice?.street, values.headOffice?.street2, [values.headOffice?.postalCode, values.headOffice?.city].filter(Boolean).join(' ')]
                    .filter(Boolean)
                    .join(', ')}
                </SummaryRow>
              ) : null}
              <SummaryRow label="Premier exercice">
                Du {formatIsoDateFr(fiscalYear.startDate)} au {formatIsoDateFr(fiscalYear.endDate)} ({fiscalCheck.months} mois)
                {fiscalYear.isFirst ? `, premier exercice de ${isAssociation ? "l'association" : 'la société'}` : ''}
              </SummaryRow>
              <SummaryRow label="TVA">
                {isAssociation && !vatLiable
                  ? 'Non assujettie'
                  : `${isAssociation ? 'Assujettie\u00a0: ' : ''}${values.vatRegime ? (VAT_LABELS[values.vatRegime as VatOption['value']] ?? values.vatRegime) : 'À choisir'}`}
              </SummaryRow>
              {isAssociation ? null : (
                <SummaryRow label="Impôt sur les sociétés">
                  {values.corporateTaxRegime === null
                    ? "Pas d'impôt sur les sociétés"
                    : (corporateTaxOptions.find((o) => o.value === values.corporateTaxRegime)?.label ?? 'À choisir')}
                </SummaryRow>
              )}
              {!isIndividual && !isAssociation && capitalCents !== null ? (
                <SummaryRow label="Capital">
                  {formatAmount(capitalCents / 100)} ({values.totalShares} parts de {formatAmount((values.shareNominalValueCents ?? 0) / 100)})
                </SummaryRow>
              ) : null}
              {!isIndividual && !isAssociation && (values.shareholders?.length ?? 0) > 0 ? (
                <SummaryRow label="Associés">
                  <ul className="space-y-0.5">
                    {values.shareholders?.map((s, i) => (
                      <li key={i}>
                        {[s.firstName, s.name].filter(Boolean).join(' ')} : <span className="num">{s.numberOfShares}</span> parts
                      </li>
                    ))}
                  </ul>
                </SummaryRow>
              ) : null}
            </dl>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {step === 0 ? (
          <Button asChild variant="outline">
            <Link href="/companies">Annuler</Link>
          </Button>
        ) : (
          <Button type="button" variant="outline" onClick={back} disabled={submitting}>
            <ArrowLeft aria-hidden />
            Retour
          </Button>
        )}
        {step < lastStep ? (
          <Button type="submit" disabled={stepKey === 'fiscal' && fiscalCheck.errors.length > 0}>
            Continuer
            <ArrowRight aria-hidden />
          </Button>
        ) : (
          <Button type="submit" loading={submitting}>
            <Check aria-hidden />
            {isAssociation ? "Créer l'association" : 'Créer la société'}
          </Button>
        )}
      </div>
    </form>
  )
}
