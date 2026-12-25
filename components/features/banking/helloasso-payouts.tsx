'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { RefreshCw } from 'lucide-react'
import { z } from 'zod'

import { logger } from '@/lib/logger'
import type { HelloAssoPayoutStatus, HelloAssoPayoutSummary } from '@/lib/banking/helloasso-lettering.service'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Amount, DateDisplay, EmptyState, HelpTip, SegmentedControl, StatusBadge, type StatusTone } from '@/components/shared'

const TIMEOUT_MS = 30_000
/** How many payouts the API returns at most. */
const MAX_RETURNED = 100

const ResponseSchema = z.object({
  payouts: z.array(
    z.object({
      id: z.string(),
      externalId: z.string(),
      paidOn: z.string(),
      status: z.enum(['lettered', 'waiting_transfer', 'waiting_validation', 'cross_year', 'to_check']),
      expected: z.number(),
      booked: z.number(),
      received: z.number().nullable(),
    }),
  ),
}) satisfies z.ZodType<{ payouts: HelloAssoPayoutSummary[] }>

interface FollowUpLink {
  /** Under the company's address. */
  path: string
  label: string
}

const DRAFTS: FollowUpLink = { path: 'entries?statut=brouillon', label: 'Voir les brouillons' }
const RECONCILIATION: FollowUpLink = { path: 'reconciliation', label: 'Voir les lignes à rapprocher' }
const LETTERING: FollowUpLink = { path: 'lettering', label: 'Ouvrir Lettrage' }

/** What each status shows. Only the refresh of the top bar (« Synchroniser la banque ») letters. */
const STATUSES: Record<HelloAssoPayoutStatus, { tone: StatusTone; label: string; advice: (code: string) => string; links: FollowUpLink[] }> = {
  lettered: { tone: 'success', label: 'Lettré', advice: () => 'Rien à faire.', links: [] },
  waiting_transfer: {
    tone: 'info',
    label: 'Virement attendu',
    advice: () =>
      "Rien à faire pour l'instant\u00a0: le virement n'est pas encore dans Kledg. S'il figure déjà sur votre relevé de banque, synchronisez ce compte ou importez le relevé.",
    links: [],
  },
  waiting_validation: {
    tone: 'warning',
    label: 'Lettrage en attente',
    advice: () =>
      'Validez ses écritures encore en brouillon, puis lancez «\u00a0Synchroniser la banque\u00a0». Si tout est déjà validé, lancez-la seulement.',
    links: [DRAFTS],
  },
  // Stays once lettered by hand: the payments remain open in the older year
  cross_year: {
    tone: 'info',
    label: 'Sur deux exercices',
    advice: (code) =>
      `Ses écritures sont sur deux exercices, Kledg ne peut pas les lettrer ensemble. Une fois l'écriture d'ouverture (à-nouveaux) passée, lettrez à la main ce qui reste sur le compte ${code}. Ce statut reste affiché ensuite.`,
    links: [LETTERING],
  },
  // The API gives no cause: none is guessed
  to_check: {
    tone: 'warning',
    label: 'À vérifier',
    advice: (code) =>
      `Kledg n'a pas pu lettrer ce versement. Comparez ces montants, puis traitez les lignes HelloAsso à rapprocher. S'il n'en reste aucune, contrôlez le compte ${code} dans Lettrage.`,
    links: [RECONCILIATION, LETTERING],
  },
}

function StatusOf({ payout }: { payout: HelloAssoPayoutSummary }) {
  const { tone, label } = STATUSES[payout.status]
  return <StatusBadge tone={tone}>{label}</StatusBadge>
}

/** What the treasurer has to do about a payout, with its amounts when it is to check. */
function FollowUp({ payout, companyId, code }: { payout: HelloAssoPayoutSummary; companyId: string; code: string }) {
  const { advice, links } = STATUSES[payout.status]
  return (
    <div className="max-w-prose space-y-2">
      {payout.status === 'to_check' ? (
        <dl className="space-y-1">
          {[
            { term: 'Versé par HelloAsso', value: payout.expected },
            { term: 'Comptabilisé dans Kledg', value: payout.booked },
            { term: 'Reçu en banque', value: payout.received },
          ].map(({ term, value }) => (
            <div key={term} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="ml-auto">
                <Amount value={value} empty="Aucun virement identifié" />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p>{advice(code)}</p>
      {links.length > 0 ? (
        // On touch screens each link is 44px high without moving the layout, so two lines stay 24px apart
        <div className="pointer-coarse:gap-y-6 flex flex-wrap gap-x-4 gap-y-1">
          {links.map((link) => (
            <Link
              key={link.path}
              href={`/${companyId}/${link.path}`}
              className="text-link pointer-coarse:-my-3 pointer-coarse:py-3 underline-offset-4 hover:underline"
            >
              {link.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  )
}

interface PayoutListProps {
  payouts: HelloAssoPayoutSummary[]
  companyId: string
  code: string
}

/** A table from `lg`, one block per payout below, like the accounts above it. */
function PayoutList({ payouts, companyId, code }: PayoutListProps) {
  return (
    <>
      <ul className="divide-y rounded-lg border lg:hidden" aria-label="Versements HelloAsso">
        {payouts.map((payout) => (
          <li key={payout.id} className="space-y-3 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <DateDisplay value={payout.paidOn} />
              <Amount value={payout.expected} className="ml-auto font-medium" />
            </div>
            <StatusOf payout={payout} />
            <FollowUp payout={payout} companyId={companyId} code={code} />
          </li>
        ))}
      </ul>
      <Table containerClassName="hidden lg:block">
        <TableHeader>
          <TableRow>
            <TableHead>Versé le</TableHead>
            <TableHead numeric>Montant versé</TableHead>
            <TableHead>Statut</TableHead>
            <TableHead>Suite à donner</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {payouts.map((payout) => (
            <TableRow key={payout.id}>
              <TableCell className="align-top">
                <DateDisplay value={payout.paidOn} />
              </TableCell>
              <TableCell numeric className="align-top">
                <Amount value={payout.expected} />
              </TableCell>
              <TableCell className="align-top">
                <StatusOf payout={payout} />
              </TableCell>
              <TableCell className="max-w-prose align-top whitespace-normal">
                <FollowUp payout={payout} companyId={companyId} code={code} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  )
}

type Filter = 'unlettered' | 'all'

function Payouts({ payouts, companyId, code }: PayoutListProps) {
  const [filter, setFilter] = useState<Filter>('unlettered')
  if (payouts.length === 0) {
    return (
      <EmptyState
        title="Aucun versement HelloAsso pour l'instant"
        description={'Les versements faits à partir de la date de bascule apparaissent ici après «\u00a0Synchroniser la banque\u00a0».'}
      />
    )
  }
  const unlettered = payouts.filter((payout) => payout.status !== 'lettered')
  const shown = filter === 'all' ? payouts : unlettered
  return (
    <>
      <SegmentedControl<Filter>
        label="Versements affichés"
        value={filter}
        onValueChange={setFilter}
        options={[
          { value: 'unlettered', label: 'Non lettrés', count: unlettered.length },
          { value: 'all', label: 'Tous', count: payouts.length },
        ]}
      />
      {shown.length === 0 ? (
        <p className="text-muted-foreground py-6 text-sm">Tous les versements affichés par Kledg sont lettrés.</p>
      ) : (
        <PayoutList payouts={shown} companyId={companyId} code={code} />
      )}
      {payouts.length >= MAX_RETURNED ? (
        <p className="text-muted-foreground text-xs">Kledg affiche les {MAX_RETURNED} versements les plus récents.</p>
      ) : null}
    </>
  )
}

export interface HelloAssoPayoutsProps {
  companyId: string
  /** False once the connection was disconnected: its payouts still have to be settled. */
  connected: boolean
  /** The ledger account of the HelloAsso account, named in the texts. */
  ledgerAccountCode: string
  /** The list is read again each time this changes. */
  reloadOn: unknown
}

/**
 * The payouts of the company as last read. A failed reload keeps the previous
 * list; an answer older than the last request is ignored.
 */
function usePayouts(companyId: string, reloadOn: unknown) {
  const [payouts, setPayouts] = useState<HelloAssoPayoutSummary[] | null>(null)
  /** A first request has ended, with a list or with an error. */
  const [answered, setAnswered] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reading, setReading] = useState(true)
  const [updated, setUpdated] = useState(false)
  const latest = useRef(0)
  const listed = useRef(false)

  const reload = useCallback(async () => {
    const request = ++latest.current
    setReading(true)
    setFailed(false)
    setUpdated(false)
    try {
      const response = await fetch(`/api/banking/helloasso/payouts?${new URLSearchParams({ companyId })}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`HelloAsso payouts not loaded (${response.status})`)
      const body = ResponseSchema.parse(await response.json())
      if (request !== latest.current) return
      setPayouts(body.payouts)
      setUpdated(listed.current)
      listed.current = true
    } catch (error) {
      logger.error('Error loading HelloAsso payouts:', error)
      if (request === latest.current) setFailed(true)
    }
    if (request !== latest.current) return
    setReading(false)
    setAnswered(true)
  }, [companyId])

  useEffect(() => {
    void reload()
  }, [reload, reloadOn])

  return { payouts, answered, failed, reading, updated, reload }
}

export interface HelloAssoPayoutsProps {
  companyId: string
  /** False once the connection was disconnected: its payouts still have to be settled. */
  connected: boolean
  /** The ledger account of the HelloAsso account, named in the texts. */
  ledgerAccountCode: string
  /** The list is read again each time this changes. */
  reloadOn: unknown
}

/** Card « Versements HelloAsso »: where the lettering of each payout stands. It changes nothing. */
export function HelloAssoPayouts({ companyId, connected, ledgerAccountCode, reloadOn }: HelloAssoPayoutsProps) {
  const { payouts, answered, failed, reading, updated, reload } = usePayouts(companyId, reloadOn)

  // Disconnected: only payouts still to settle, or the failure to read them, bring the card
  if (!connected && (!answered || (payouts?.length === 0 && !failed))) return null

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1.5">
          <CardTitle className="flex items-center gap-1.5">
            Versements HelloAsso
            <HelpTip term="Lettrage">
              Lettrer un versement, c&apos;est relier dans la comptabilité le virement reçu en banque aux paiements qu&apos;il
              regroupe. Le compte HelloAsso ({ledgerAccountCode}) est alors soldé pour ces paiements.
            </HelpTip>
          </CardTitle>
          {answered ? (
            <CardDescription className="max-w-prose">
              Un versement est un virement de HelloAsso qui regroupe plusieurs paiements. Kledg le lettre quand vous lancez
              «&nbsp;Synchroniser la banque&nbsp;», dans la barre du haut (sur téléphone, dans «&nbsp;Tâches à faire&nbsp;»).
            </CardDescription>
          ) : null}
        </div>
        {answered ? (
          <Button size="sm" variant="outline" loading={reading} onClick={() => void reload()}>
            <RefreshCw aria-hidden />
            Recharger la liste
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4" aria-busy={reading || undefined}>
        {failed ? (
          <Alert variant="destructive">
            <AlertDescription>
              Les versements HelloAsso n&apos;ont pas pu être chargés. Réessayez avec «&nbsp;Recharger la liste&nbsp;».
            </AlertDescription>
          </Alert>
        ) : null}
        {payouts ? (
          <Payouts payouts={payouts} companyId={companyId} code={ledgerAccountCode} />
        ) : reading ? (
          <div className="space-y-3" aria-hidden>
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : null}
        <p role="status" className="sr-only">
          {updated ? 'Liste des versements à jour.' : ''}
        </p>
      </CardContent>
    </Card>
  )
}
