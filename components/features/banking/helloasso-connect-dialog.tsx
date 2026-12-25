'use client'

import { useEffect, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DateInput } from '@/components/ui/date-input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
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
})
type FormValues = z.infer<typeof formSchema>

const NOT_CHECKED = "La vérification n'a pas abouti. Réessayez."

/** What `verify` (`{ valid, error, field? }`) and the creation (`{ error, field? }`) answer when they refuse. */
const refusalSchema = z.object({ error: z.string().optional(), field: z.string().optional() })
type Refusal = z.infer<typeof refusalSchema>

const createdSchema = z.object({ integration: z.object({ id: z.string() }) })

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
export function HelloAssoConnectDialog({ companyId, open, onOpenChange, onConnected }: HelloAssoConnectDialogProps) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { clientId: '', clientSecret: '', organizationSlug: '', cutoverDate: '' },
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
      config: { ...config, accounts: {} },
    })
    if (!created.ok) return refuse(refusalOf(created.body))
    const { integration } = createdSchema.parse(created.body)
    if (await requestSync(integration.id)) {
      toast.success('HelloAsso connecté\u00a0: vos paiements sont lus. « Actualiser », en haut de l\'écran, crée leurs écritures.')
    }
    form.reset()
    onConnected()
  }

  const connect = async (values: FormValues) => {
    setFailure(null)
    // An unreachable server or an answer that cannot be read: the same sentence, nothing is lost
    await create(values).catch(() => setFailure(NOT_CHECKED))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
        <form id="helloasso-connect-form" onSubmit={form.handleSubmit(connect)} className="space-y-4" noValidate>
          <Field label="Identifiant de l'API (clientId)" required error={errors.clientId?.message}>
            <Input autoComplete="off" {...form.register('clientId')} />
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
            <Input autoComplete="off" placeholder="ex. les-amis-du-parc" {...form.register('organizationSlug')} />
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
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Comptes des paiements</legend>
            <p className="text-muted-foreground text-xs">
              Choisissez le compte de produits de chaque type de paiement. Sans compte, les paiements de ce type attendent dans
              Rapprochement, où vous les traitez un par un. Pour changer un compte plus tard, modifiez sa règle dans Règles
              d&apos;affectation.
            </p>
          </fieldset>
          {failure ? (
            <Alert ref={failureRef} tabIndex={-1} variant="destructive">
              <AlertTitle>HelloAsso n&apos;est pas connecté</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          ) : null}
        </form>
        <p className="text-muted-foreground text-xs">{BANK_TRADEMARKS_NOTICE}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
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
