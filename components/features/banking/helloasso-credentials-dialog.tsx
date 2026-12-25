'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { DateDisplay, Field } from '@/components/shared'
import { HELLOASSO_API_KEY_HELP_URL } from '@/lib/banking/links'
import { HelloAssoConfigSchema } from '@/lib/banking/providers/helloasso/config'
import { BankProviderLogo } from './bank-provider-logo'
import { requestSync } from './sync-integration'
import { responseError } from './types'

/** An empty secret keeps the stored one. */
const formSchema = z.object({
  clientId: z.string().trim().min(1, "Collez l'identifiant de l'API (clientId)."),
  clientSecret: z.string().trim(),
})
type FormValues = z.infer<typeof formSchema>

/** What the edit form reads; settings the server cannot read (`helloasso: null`) are not loaded. */
const storedSchema = z.object({ credentials: z.object({ login: z.string().nullable() }), helloasso: HelloAssoConfigSchema })
type Stored = z.infer<typeof storedSchema>

const NOT_SAVED = "L'enregistrement n'a pas abouti. Réessayez."

/** The stored client id and settings of the connection: null while loading or when the read failed. */
function useStoredSettings(integrationId: string) {
  const [attempt, setAttempt] = useState(0)
  const [outcome, setOutcome] = useState<{ attempt: number; stored: Stored | null } | null>(null)
  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const stored = await fetch(`/api/integrations/${integrationId}/credentials`)
        .then(async (response) => (response.ok ? storedSchema.parse(await response.json()) : null))
        // Shown in place of the fields, with a retry
        .catch(() => null)
      if (!cancelled) setOutcome({ attempt, stored })
    })()
    return () => {
      cancelled = true
    }
  }, [integrationId, attempt])

  const current = outcome?.attempt === attempt ? outcome : null
  return { stored: current?.stored ?? null, failed: current !== null && current.stored === null, retry }
}

interface CredentialsFormProps {
  integrationId: string
  onSavingChange: (saving: boolean) => void
  onCancel: () => void
  onSaved: () => void
}

function CredentialsForm({ integrationId, onSavingChange, onCancel, onSaved }: CredentialsFormProps) {
  const formId = useId()
  const { stored, failed, retry } = useStoredSettings(integrationId)
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { clientId: '', clientSecret: '' },
    values: stored ? { clientId: stored.credentials.login ?? '', clientSecret: '' } : undefined,
  })
  const { errors, isSubmitting } = form.formState
  const [failure, setFailure] = useState<string | null>(null)
  const failureRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (failure) failureRef.current?.focus()
  }, [failure])

  const put = async (credentials: FormValues) => {
    const response = await fetch(`/api/integrations/${integrationId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credentials }),
    }).catch(() => null)
    if (!response?.ok) {
      setFailure(response ? await responseError(response, NOT_SAVED) : NOT_SAVED)
      return
    }
    if (await requestSync(integrationId)) {
      toast.success('Identifiants HelloAsso mis à jour\u00a0: la synchronisation reprend.')
    } else {
      toast.warning('Identifiants HelloAsso mis à jour. La synchronisation a échoué\u00a0: relancez-la depuis la page des comptes.')
    }
    onSaved()
  }

  const save = async (values: FormValues) => {
    setFailure(null)
    onSavingChange(true)
    await put(values)
    onSavingChange(false)
  }

  return (
    <>
      <form id={formId} onSubmit={form.handleSubmit(save, () => setFailure(null))} className="min-w-0 space-y-4" noValidate>
        {failed ? (
          <div className="space-y-2">
            <p role="alert" className="text-destructive text-sm">
              Les réglages de la connexion n&apos;ont pas pu être chargés.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              Réessayer
            </Button>
          </div>
        ) : stored ? (
          <>
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="font-medium">Association</dt>
                <dd className="break-words">{stored.helloasso.organizationSlug}</dd>
              </div>
              <div>
                <dt className="font-medium">Date de bascule</dt>
                <dd>
                  <DateDisplay value={stored.helloasso.cutoverDate} />
                </dd>
              </div>
            </dl>
            <p className="text-muted-foreground text-xs">
              L&apos;association et la date de bascule ne changent pas&nbsp;: les opérations déjà lues en dépendent.
            </p>
            <Field label="Identifiant de l'API (clientId)" required error={errors.clientId?.message}>
              <Input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} {...form.register('clientId')} />
            </Field>
            <Field
              label="Secret de l'API (clientSecret)"
              error={errors.clientSecret?.message}
              hint="Laissez vide pour garder le secret actuel. Il n'est jamais réaffiché."
            >
              <Input type="password" autoComplete="off" {...form.register('clientSecret')} />
            </Field>
          </>
        ) : (
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-9 w-full pointer-coarse:h-11" />
            <Skeleton className="h-9 w-full pointer-coarse:h-11" />
          </div>
        )}
        {failure ? (
          <Alert ref={failureRef} tabIndex={-1} variant="destructive">
            <AlertTitle>Les identifiants n&apos;ont pas été modifiés</AlertTitle>
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        ) : null}
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Annuler
        </Button>
        <Button type="submit" form={formId} loading={isSubmitting} disabled={!stored}>
          Enregistrer les identifiants
        </Button>
      </DialogFooter>
    </>
  )
}

export interface HelloAssoCredentialsDialogProps {
  /** Integration of the HelloAsso connection, undefined while the dialog is closed. */
  integrationId: string | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

/**
 * Replaces the API key of an existing HelloAsso connection (checked with
 * HelloAsso by the server before it is stored), then syncs. The association
 * and the cutover date are shown, never edited.
 */
export function HelloAssoCredentialsDialog({ integrationId, open, onOpenChange, onSaved }: HelloAssoCredentialsDialogProps) {
  const saving = useRef(false)
  // The caller clears the integration as it closes: the form keeps the last one until the dialog is gone
  const [shownId, setShownId] = useState(integrationId)
  if (integrationId && integrationId !== shownId) setShownId(integrationId)
  const changeOpen = (next: boolean) => {
    // Nothing closes a key being saved
    if (!saving.current) onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            Mettre à jour les identifiants <BankProviderLogo provider="HELLOASSO" withLabel />
          </DialogTitle>
          <DialogDescription>
            Collez la nouvelle clé API de l&apos;association. Kledg la vérifie auprès de HelloAsso avant de l&apos;enregistrer.{' '}
            <a href={HELLOASSO_API_KEY_HELP_URL} target="_blank" rel="noreferrer" className="text-link inline-flex items-center gap-1 underline-offset-4 hover:underline">
              Où trouver la clé API
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </DialogDescription>
        </DialogHeader>
        {/* Unmounted with the dialog: each opening reads the stored values again */}
        {shownId ? (
          <CredentialsForm
            integrationId={shownId}
            onSavingChange={(next) => {
              saving.current = next
            }}
            onCancel={() => changeOpen(false)}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
