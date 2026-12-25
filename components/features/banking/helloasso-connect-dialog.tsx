'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Controller, useForm, type Control } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DateInput } from '@/components/ui/date-input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { AccountCombobox } from '@/components/features/accounting/account-combobox'
import { Field } from '@/components/shared'
import { BANK_TRADEMARKS_NOTICE, HELLOASSO_API_KEY_HELP_URL } from '@/lib/banking/links'
import { CUTOVER_AFTER_TODAY_MESSAGE, HelloAssoConfigSchema, organizationSlugFrom } from '@/lib/banking/providers/helloasso/config'
import { parisIsoDay } from '@/lib/utils/date'
import { BankProviderLogo } from './bank-provider-logo'
import { requestSync } from './sync-integration'

/** The checks of the browser; the errors of the API start with a technical path. */
const formSchema = z.object({
  clientId: z.string().trim().min(1, "Collez l'identifiant de l'API (clientId)."),
  clientSecret: z.string().trim().min(1, "Collez le secret de l'API (clientSecret)."),
  organizationSlug: z.string().transform(organizationSlugFrom).pipe(HelloAssoConfigSchema.shape.organizationSlug),
  cutoverDate: HelloAssoConfigSchema.shape.cutoverDate.refine((day) => day <= parisIsoDay(new Date()), CUTOVER_AFTER_TODAY_MESSAGE),
  /** Account code per type of payment; '' not chosen, 'none' « Aucun compte ». */
  accounts: z.object({ membership: z.string(), event: z.string(), shop: z.string(), other: z.string() }),
})
type FormValues = z.infer<typeof formSchema>

/** The types of payment whose account the treasurer chooses (donations are on 75411). */
const PAYMENT_TYPES = [
  { key: 'membership', label: 'Adhésions' },
  { key: 'event', label: 'Billetterie' },
  { key: 'shop', label: 'Boutique' },
  { key: 'other', label: 'Autres paiements' },
] as const

const NO_ACCOUNTS: FormValues['accounts'] = { membership: '', event: '', shop: '', other: '' }

const chosenAccounts = (accounts: FormValues['accounts']) =>
  Object.fromEntries(Object.entries(accounts).filter(([, code]) => code !== '' && code !== 'none'))

const accountsSchema = z.array(z.object({ id: z.string(), code: z.string(), label: z.string(), parentId: z.string().nullish() }))
type Account = z.infer<typeof accountsSchema>[number]

/** The chart of the active fiscal year, read when the dialog opens: null while loading or when it failed. */
function useChartAccounts(companyId: string, open: boolean) {
  const [attempt, setAttempt] = useState(0)
  const [outcome, setOutcome] = useState<{ attempt: number; accounts: Account[] | null } | null>(null)
  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      const accounts = await fetch(`/api/accounts?companyId=${encodeURIComponent(companyId)}`)
        .then(async (response) => (response.ok ? accountsSchema.parse(await response.json()) : null))
        // Shown in place of the pickers, with a retry
        .catch(() => null)
      if (!cancelled) setOutcome({ attempt, accounts })
    })()
    return () => {
      cancelled = true
    }
  }, [companyId, open, attempt])

  const current = outcome?.attempt === attempt ? outcome : null
  return { accounts: current?.accounts ?? null, failed: current !== null && current.accounts === null, retry }
}

/** One account per type of payment, donations on 75411 (ANC 2018-06, art. 320-2). */
function PaymentAccounts({
  control,
  chart,
  connectedBefore,
}: {
  control: Control<FormValues>
  chart: ReturnType<typeof useChartAccounts>
  connectedBefore: boolean
}) {
  const id = useId()
  const introId = `${id}-intro`
  const membershipHelpId = `${id}-membership`
  const { accounts, failed, retry } = chart

  return (
    <fieldset className="space-y-3" aria-describedby={`${introId} ${membershipHelpId}`}>
      <legend className="text-sm font-medium">Comptes des paiements</legend>
      <p id={introId} className="text-muted-foreground text-xs">
        Choisissez le compte de produits de chaque type de paiement. Sans compte, les paiements de ce type attendent dans
        Rapprochement, où vous les traitez un par un. Pour changer un compte plus tard, modifiez sa règle dans Règles
        d&apos;affectation.
        {connectedBefore ? " HelloAsso a déjà été connecté\u00a0: un type laissé sans compte garde la règle qu'il a déjà." : null}
      </p>
      <div className="space-y-1">
        <p className="text-sm font-medium">Dons</p>
        <p className="text-sm">75411 Dons manuels</p>
        <p className="text-muted-foreground text-xs">
          Compte fixé par le règlement comptable des associations (ANC 2018-06, art. 320-2).
        </p>
      </div>
      {failed ? (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm">
            Les comptes n&apos;ont pas pu être chargés. Réessayez, ou connectez HelloAsso sans compte.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Réessayer
          </Button>
        </div>
      ) : (
        PAYMENT_TYPES.map(({ key, label }) => (
          <div key={key} className="space-y-1" aria-busy={!accounts || undefined}>
            <Controller
              control={control}
              name={`accounts.${key}`}
              render={({ field }) => (
                <Field label={label} optional>
                  {accounts ? (
                    <AccountCombobox
                      accounts={accounts}
                      accountClass={7}
                      label={`${label} (facultatif)`}
                      placeholder="Choisir un compte"
                      showNoneOption
                      // The picker works with ids, the connection with codes
                      value={field.value === 'none' ? 'none' : (accounts.find((account) => account.code === field.value)?.id ?? '')}
                      onValueChange={(value) => field.onChange(accounts.find((account) => account.id === value)?.code ?? value)}
                    />
                  ) : (
                    <Skeleton className="h-9 w-full pointer-coarse:h-11" />
                  )}
                </Field>
              )}
            />
            {key === 'membership' ? (
              <p id={membershipHelpId} className="text-muted-foreground text-xs">
                7561 «&nbsp;Cotisations sans contrepartie&nbsp;»&nbsp;: l&apos;adhérent ne reçoit rien en échange. 7562 «&nbsp;Cotisations
                avec contrepartie&nbsp;»&nbsp;: la cotisation donne droit à un bien ou à un service.
              </p>
            ) : null}
          </div>
        ))
      )}
    </fieldset>
  )
}

const NOT_CHECKED = "La vérification n'a pas abouti. Réessayez."

/** What `verify` (`{ valid, error, field? }`) and the creation (`{ error, field? }`) answer when they refuse. */
const refusalSchema = z.object({ error: z.string().optional(), field: z.string().optional() })
type Refusal = z.infer<typeof refusalSchema>

const createdSchema = z.object({
  integration: z.object({ id: z.string() }),
  /** `kept`: the rules of the treasurer the chosen account was not applied to. */
  helloasso: z.object({ rules: z.object({ kept: z.array(z.string()) }) }).optional(),
})

/** Posts and reads the answer: `{}` for a body that is not JSON (a gateway page). */
async function post(url: string, body: unknown): Promise<{ ok: boolean; body: unknown }> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { ok: response.ok, body: await response.json().catch(() => ({})) }
}

const refusalOf = (body: unknown): Refusal => refusalSchema.safeParse(body).data ?? {}

export interface HelloAssoConnectDialogProps {
  companyId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onConnected: () => void
  /** HelloAsso was connected before: a type left without an account keeps its rule. */
  connectedBefore?: boolean
}

/**
 * HelloAsso connection of an association: the API key, the organisation and
 * the cutover date, checked, stored encrypted, then a first read of the
 * payments. It only connects.
 */
export function HelloAssoConnectDialog({ companyId, open, onOpenChange, onConnected, connectedBefore = false }: HelloAssoConnectDialogProps) {
  const chart = useChartAccounts(companyId, open)
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { clientId: '', clientSecret: '', organizationSlug: '', cutoverDate: '', accounts: NO_ACCOUNTS },
  })
  const { errors, isSubmitting } = form.formState
  const [dateInputError, setDateInputError] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const failureRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (failure) failureRef.current?.focus()
  }, [failure])

  /** A refused date goes under its field, any other reason at the end of the form; every value stays. */
  const refuse = ({ error, field }: Refusal) => {
    if (field === 'cutoverDate' && error) form.setError('cutoverDate', { message: error }, { shouldFocus: true })
    else setFailure(error ?? NOT_CHECKED)
  }

  const create = async (values: FormValues) => {
    const credentials = { clientId: values.clientId, clientSecret: values.clientSecret }
    const config = { organizationSlug: values.organizationSlug, cutoverDate: values.cutoverDate }
    const verify = await post('/api/integrations/verify', { companyId, provider: 'HELLOASSO', credentials, config })
    if (!verify.ok) return refuse(refusalOf(verify.body))
    const created = await post('/api/integrations', {
      companyId,
      provider: 'HELLOASSO',
      type: 'BANKING',
      name: 'HelloAsso',
      credentials,
      features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
      // Without the chart no picker shows: what was chosen before stays in the form, and is not sent
      config: { ...config, accounts: chart.failed ? {} : chosenAccounts(values.accounts) },
    })
    if (!created.ok) return refuse(refusalOf(created.body))
    const { integration, helloasso } = createdSchema.parse(created.body)
    if (await requestSync(integration.id)) {
      toast.success('HelloAsso connecté\u00a0: vos paiements sont lus. «\u00a0Synchroniser la banque\u00a0», dans la barre du haut, crée leurs écritures.')
    } else {
      toast.warning('HelloAsso connecté. La première synchronisation a échoué\u00a0: relancez-la depuis la page des comptes.')
    }
    const kept = helloasso?.rules.kept ?? []
    if (kept.length > 0) {
      toast.warning(
        `Le compte choisi n'a pas été appliqué à ces règles\u00a0: ${kept.join(', ')}. Modifiez-les dans Règles d'affectation.`,
        { duration: Infinity },
      )
    }
    form.reset()
    onConnected()
  }

  const connect = async (values: FormValues) => {
    setFailure(null)
    // An unreachable server or an answer that cannot be read: the same sentence, nothing is lost
    await create(values).catch(() => setFailure(NOT_CHECKED))
  }

  // What was typed stays for the next opening; nothing closes a connection being made
  const changeOpen = (next: boolean) => {
    if (isSubmitting) return
    if (!next) {
      setFailure(null)
      // The date field starts again from its value: what could not be read is gone
      setDateInputError(null)
    }
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Connecter <BankProviderLogo provider="HELLOASSO" withLabel />
          </DialogTitle>
          <DialogDescription>
            Kledg lit vos paiements HelloAsso avec la clé API de l&apos;association, sans rien modifier chez HelloAsso. Dans
            HelloAsso, ouvrez Mon Compte, puis Intégration et API.{' '}
            <a href={HELLOASSO_API_KEY_HELP_URL} target="_blank" rel="noreferrer" className="text-link inline-flex items-center gap-1 underline-offset-4 hover:underline">
              Où trouver la clé API
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </DialogDescription>
        </DialogHeader>
        <form id="helloasso-connect-form" onSubmit={form.handleSubmit(connect, () => setFailure(null))} className="space-y-4" noValidate>
          <Field label="Identifiant de l'API (clientId)" required error={errors.clientId?.message}>
            <Input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} {...form.register('clientId')} />
          </Field>
          <Field
            label="Secret de l'API (clientSecret)"
            required
            error={errors.clientSecret?.message}
            hint="Chiffré sur votre instance, il n'est jamais réaffiché."
          >
            <Input type="password" autoComplete="off" {...form.register('clientSecret')} />
          </Field>
          <Field
            label="Identifiant de l'association"
            required
            error={errors.organizationSlug?.message}
            hint="La fin de l'adresse de votre page HelloAsso, après helloasso.com/associations/. Vous pouvez coller l'adresse entière. Ce doit être l'association de la clé API."
          >
            <Input
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="ex. les-amis-du-parc"
              {...form.register('organizationSlug')}
            />
          </Field>
          {/* Controller, not useController: fields register in reading order, so a failed submit focuses the first wrong one */}
          <Controller
            control={form.control}
            name="cutoverDate"
            render={({ field, fieldState }) => (
              <Field
                label="Date de bascule"
                required
                error={fieldState.error ? (dateInputError ?? fieldState.error.message) : undefined}
                hint={
                  <>
                    À partir de ce jour, chaque paiement a sa propre écriture. Les versements reçus avant restent comptabilisés
                    comme aujourd&apos;hui. Si des versements HelloAsso sont déjà comptabilisés, choisissez le lendemain du
                    dernier. <strong className="text-foreground font-semibold">Cette date ne pourra plus être changée.</strong>
                  </>
                }
              >
                <DateInput
                  ref={field.ref}
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  onErrorChange={setDateInputError}
                />
              </Field>
            )}
          />
          <PaymentAccounts control={form.control} chart={chart} connectedBefore={connectedBefore} />
          {failure ? (
            <Alert ref={failureRef} tabIndex={-1} variant="destructive">
              <AlertTitle>HelloAsso n&apos;est pas connecté</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          ) : null}
        </form>
        <p role="status" className="text-muted-foreground text-sm empty:sr-only">
          {isSubmitting ? 'Kledg lit vos paiements HelloAsso. Gardez cette fenêtre ouverte.' : null}
        </p>
        <p className="text-muted-foreground text-xs">{BANK_TRADEMARKS_NOTICE}</p>
        <DialogFooter className="max-sm:bg-background max-sm:sticky max-sm:-bottom-6 max-sm:z-10 max-sm:-mx-6 max-sm:border-t max-sm:px-6 max-sm:py-3">
          <Button variant="outline" onClick={() => changeOpen(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button type="submit" form="helloasso-connect-form" loading={isSubmitting}>
            Connecter HelloAsso
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
