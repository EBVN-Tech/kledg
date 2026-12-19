'use client'

import * as React from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Download } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DateInput } from '@/components/ui/date-input'
import { FileInput } from '@/components/ui/file-input'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Amount, DateDisplay, Field, HelpTip, useConfirm } from '@/components/shared'
import { AccessNotice, useCompanyAccess } from '@/components/features/companies/company-access'
import { responseError } from '@/hooks/use-cursor-list'
import { RECEIPT_FILE_MESSAGES, RECEIPT_MAX_BYTES } from '@/lib/receipts/file-type'
import { centsToDecimal, formatCentsFr, parseAmount } from '@/lib/utils/money'
import { formatIsoDateFr, parisIsoDay } from '@/lib/utils/date'

/** What GET /api/expense-reports/[id]/waivers answers. */
interface WaiverList {
  remainingCents: number
  waivers: Array<{ id: string; amountCents: number; date: string; entryId: string; entryNumber: string; declarationFileId: string }>
  warnings: string[]
}

/** The part of the report detail the waiver cards read. */
export interface WaiverReport {
  id: string
  status: string
  claimant: { kind: string }
  entry: { status: string } | null
}

const NBSP = '\u00a0'
const NOT_SAVED = 'L’abandon n’a pas été enregistré. Réessayez.'
const ACCEPT = 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png'

/** The typed amount in whole cents, null when it is not an amount. */
function typedCents(text: string): number | null {
  const parsed = parseAmount(text)
  return parsed.ok ? parsed.cents : null
}

interface FormErrors {
  amount?: string
  date?: string
  file?: string
}

function WaiverForm({ report, remainingCents, warnings, onSaved }: { report: WaiverReport; remainingCents: number; warnings: string[]; onSaved: () => void }) {
  const { confirm, dialog } = useConfirm()
  const [amount, setAmount] = React.useState(() => centsToDecimal(remainingCents).replace('.', ','))
  const [date, setDate] = React.useState(() => parisIsoDay(new Date()))
  const [dateError, setDateError] = React.useState<string | null>(null)
  const [file, setFile] = React.useState<File | null>(null)
  // Validated on submit, then on every change (docs/design-system.md, Forms)
  const [submitted, setSubmitted] = React.useState(false)
  const [serverError, setServerError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  const cents = typedCents(amount)
  const validAmount = cents !== null && cents > 0 && cents <= remainingCents
  const base = `/api/expense-reports/${report.id}`

  const check = (): FormErrors => {
    const found: FormErrors = {}
    if (cents === null || cents <= 0) found.amount = 'Saisissez un montant d’au moins 0,01 €.'
    else if (cents > remainingCents) found.amount = `Le montant dépasse le reste dû (${formatCentsFr(remainingCents)}).`
    if (!date) found.date = dateError ?? 'Saisissez une date valide.'
    if (file && file.size > RECEIPT_MAX_BYTES) found.file = RECEIPT_FILE_MESSAGES.tooLarge
    return found
  }

  const errors = submitted ? check() : {}

  const submit = async () => {
    setSubmitted(true)
    setServerError(null)
    if (Object.keys(check()).length > 0 || !file || cents === null) return
    const ok = await confirm({
      title: `Enregistrer l’abandon de ${formatCentsFr(cents)}${NBSP}?`,
      description: `L’abandon est définitif${NBSP}: il crée une écriture validée (${formatCentsFr(cents)} en don à l’association, compte 75412) qui ne peut être ni modifiée ni supprimée.`,
      confirmLabel: 'Enregistrer l’abandon',
      tone: 'default',
    })
    if (!ok) return
    setBusy(true)
    try {
      const body = new FormData()
      body.set('amount', centsToDecimal(cents))
      body.set('date', date)
      body.set('declaration', file)
      const response = await fetch(`${base}/waivers`, { method: 'POST', body })
      if (!response.ok) {
        setServerError(await responseError(response, NOT_SAVED))
        return
      }
      const result = (await response.json()) as { letteringPending?: string | null }
      // Reset now: the form never stays filled under the success toast (the reload of the waivers resets it again)
      setAmount(centsToDecimal(Math.max(0, remainingCents - cents)).replace('.', ','))
      setDate(parisIsoDay(new Date()))
      setFile(null)
      setSubmitted(false)
      if (result.letteringPending) toast.warning(`Abandon enregistré. La note n’a pas pu être lettrée${NBSP}: ${result.letteringPending}`)
      else toast.success(`Abandon de ${formatCentsFr(cents)} enregistré`)
      onSaved()
    } catch {
      setServerError(NOT_SAVED)
    } finally {
      setBusy(false)
    }
  }

  const declarationHref = validAmount ? `${base}/waiver-declaration?amount=${centsToDecimal(cents)}` : null

  return (
    <div className="space-y-4">
      {dialog}
      {warnings.map((warning) => (
        <p key={warning} role="note" className="border-warning max-w-prose rounded-md border px-3 py-2 text-sm">
          {warning}
        </p>
      ))}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Montant abandonné" required hint="Au plus le reste dû." error={errors.amount}>
          <Input inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Date de l’abandon" required hint="Elle fixe l’année du don. Un exercice ouvert, pas avant la comptabilisation de la note." error={errors.date}>
          <DateInput value={date} onValueChange={setDate} onErrorChange={setDateError} />
        </Field>
      </div>
      <div className="space-y-1">
        {declarationHref ? (
          <Button variant="outline" size="sm" asChild>
            <a href={declarationHref} target="_blank" rel="noopener noreferrer">
              <Download aria-hidden />
              Télécharger la déclaration
            </a>
          </Button>
        ) : (
          <>
            <Button variant="outline" size="sm" disabled aria-describedby="waiver-declaration-hint">
              <Download aria-hidden />
              Télécharger la déclaration
            </Button>
            <p id="waiver-declaration-hint" className="text-muted-foreground text-xs">
              Saisissez un montant valide pour générer la déclaration.
            </p>
          </>
        )}
      </div>
      <Field label="Déclaration signée" required hint="PDF, JPEG ou PNG, 5 Mo au plus." error={errors.file}>
        <FileInput accept={ACCEPT} fileName={file?.name ?? null} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      {serverError ? (
        <p role="alert" className="text-destructive text-sm">
          {serverError}
        </p>
      ) : null}
      <div className="flex flex-col items-end gap-1">
        <Button onClick={() => void submit()} disabled={!file || busy} loading={busy} aria-describedby={file ? undefined : 'waiver-submit-hint'}>
          Enregistrer l’abandon
        </Button>
        {file ? null : (
          <p id="waiver-submit-hint" className="text-muted-foreground text-xs">
            Joignez la déclaration signée pour enregistrer l’abandon.
          </p>
        )}
      </div>
    </div>
  )
}

function RecordedWaivers({ companyId, report, list }: { companyId: string; report: WaiverReport; list: WaiverList }) {
  const declarationHref = (id: string) => `/api/expense-reports/${report.id}/waivers/${id}/declaration`
  const declarationLabel = (date: string) => `Voir la déclaration signée de l’abandon du ${formatIsoDateFr(date)}`
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Abandons enregistrés
        </CardTitle>
        <CardDescription>Définitifs{NBSP}: chacun a créé une écriture validée.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y rounded-md border lg:hidden">
          {list.waivers.map((w) => (
            <li key={w.id} className="space-y-1 px-3 py-3 text-sm">
              <div className="flex items-start justify-between gap-3">
                <DateDisplay value={w.date} />
                <Amount value={w.amountCents / 100} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <Link href={`/${companyId}/entries/${w.entryId}`} className="text-link underline-offset-4 hover:underline">
                  n° {w.entryNumber}
                </Link>
                <a href={declarationHref(w.id)} target="_blank" rel="noopener noreferrer" aria-label={declarationLabel(w.date)} className="text-link underline-offset-4 hover:underline">
                  Voir la déclaration
                </a>
              </div>
            </li>
          ))}
        </ul>
        <Table containerClassName="hidden lg:block">
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead numeric>Montant</TableHead>
              <TableHead>Écriture</TableHead>
              <TableHead>Déclaration signée</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.waivers.map((w) => (
              <TableRow key={w.id}>
                <TableCell>
                  <DateDisplay value={w.date} />
                </TableCell>
                <TableCell numeric>
                  <Amount value={w.amountCents / 100} />
                </TableCell>
                <TableCell>
                  <Link href={`/${companyId}/entries/${w.entryId}`} className="text-link font-mono text-xs underline-offset-4 hover:underline">
                    n° {w.entryNumber}
                  </Link>
                </TableCell>
                <TableCell>
                  <a href={declarationHref(w.id)} target="_blank" rel="noopener noreferrer" aria-label={declarationLabel(w.date)} className="text-link text-sm underline-offset-4 hover:underline">
                    Voir la déclaration
                  </a>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-muted-foreground text-sm">{list.remainingCents > 0 ? `Reste dû${NBSP}: ${formatCentsFr(list.remainingCents)}` : 'Note entièrement abandonnée.'}</p>
      </CardContent>
    </Card>
  )
}

/**
 * The waiver cards of a volunteer's posted report: « Abandon de frais » (the
 * form, while something remains to waive and the report is not reimbursed)
 * and « Abandons enregistrés » (the history). Nothing for another kind of
 * claimant or a report that is not posted. `onChanged` reloads the report
 * (its status and its amount waived) after a waiver is recorded.
 */
export function ExpenseWaivers({ companyId, report, onChanged }: { companyId: string; report: WaiverReport; onChanged: () => void }) {
  const { can, denied } = useCompanyAccess()
  const [list, setList] = React.useState<WaiverList | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [version, setVersion] = React.useState(0)
  const applies = report.claimant.kind === 'VOLUNTEER' && report.entry !== null
  const mayRecord = can({ expenses: ['validate'], entries: ['create', 'validate'] })

  React.useEffect(() => {
    if (!applies) return
    let cancelled = false
    fetch(`/api/expense-reports/${report.id}/waivers`)
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response, 'Les abandons de frais ne se sont pas chargés. Réessayez.'))
        return response.json() as Promise<WaiverList>
      })
      .then((data) => {
        if (cancelled) return
        setList(data)
        setError(null)
      })
      .catch(() => !cancelled && setError('Les abandons de frais ne se sont pas chargés. Réessayez.'))
    return () => {
      cancelled = true
    }
  }, [applies, report, version])

  if (!applies) return null
  if (error && !list) {
    return (
      <Card>
        <CardContent role="alert" className="flex flex-col items-start gap-3">
          <p className="text-sm">{error}</p>
          <Button size="sm" variant="outline" onClick={() => setVersion((v) => v + 1)}>
            Réessayer
          </Button>
        </CardContent>
      </Card>
    )
  }
  if (!list) {
    return (
      <Card aria-busy>
        <CardHeader>
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-32" />
        </CardContent>
      </Card>
    )
  }

  const recordable = report.status === 'posted' && list.remainingCents > 0
  const draftEntry = report.entry?.status === 'draft'
  return (
    <>
      {recordable ? (
        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2} className="flex items-center gap-1.5">
              Abandon de frais
              <HelpTip term="Abandon de frais">Le bénévole renonce au remboursement de tout ou partie de sa note. La somme devient un don à l’association, qui ouvre droit à un reçu fiscal.</HelpTip>
            </CardTitle>
            <CardDescription>
              Reste dû{NBSP}: {formatCentsFr(list.remainingCents)}. Imprimez la déclaration pour le montant abandonné, faites-la signer par le bénévole, puis joignez la copie signée.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {draftEntry ? (
              <p className="text-muted-foreground max-w-prose text-sm">Validez d’abord l’écriture de la note dans Écritures pour enregistrer un abandon.</p>
            ) : (
              <>
                <p role="note" className="text-muted-foreground max-w-prose text-sm">
                  Enregistrez les abandons avant le remboursement{NBSP}: une note remboursée, même en partie, ne peut plus être abandonnée. Le reste dû se rembourse ensuite en une seule fois.
                </p>
                {mayRecord ? (
                  // A new form (amount, date, file) after each waiver recorded
                  <WaiverForm key={list.waivers.length} report={report} remainingCents={list.remainingCents} warnings={list.warnings} onSaved={onChanged} />
                ) : (
                  <AccessNotice>{denied('enregistrer un abandon de frais')}</AccessNotice>
                )}
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
      {list.waivers.length > 0 ? <RecordedWaivers companyId={companyId} report={report} list={list} /> : null}
    </>
  )
}
