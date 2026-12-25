'use client'

import * as React from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { AccessNotice, useCompanyAccess } from '@/components/features/companies/company-access'
import { useJson } from '@/components/features/year-end/shared'
import type { ForeignResourcesOverview } from '@/lib/foreign-resources/list-foreign-resources.service'
import { formatCentsFr } from '@/lib/utils/money'
import { ResourcesTable } from './resources-table'
import { useResourceActions } from './use-resource-actions'

const LOAD_ERROR = "Les ressources de l'étranger ne se sont pas chargées."
const DESCRIPTION = "L'annexe des comptes doit présenter à part les ressources reçues de l'étranger. Indiquez ici celles de cette écriture."
const NOTHING_LEFT = "Le total de l'écriture est déjà enregistré. Pour en ajouter une autre, modifiez ou supprimez une ressource."

interface CardEntry {
  id: string
  number: string
  status: 'draft' | 'validated'
  /** ISO day. */
  date: string
}

/**
 * "Ressource de l'étranger" on an entry (UX spec of KL-245). The API says who
 * is concerned (`unsupportedReason`), so nothing is drawn until it answers.
 * Mount it with `key={entry.id}`.
 */
export function EntryForeignResourcesCard({ companyId, entry }: { companyId: string; entry: CardEntry }) {
  const { can, denied } = useCompanyAccess()
  const canRead = can({ entries: ['read'] })
  const canCreate = can({ entries: ['create'] })
  const query = new URLSearchParams({ companyId, entryId: entry.id })
  const { data, error, reload } = useJson<ForeignResourcesOverview>(canRead ? `/api/foreign-resources?${query}` : null, LOAD_ERROR)
  const report = data?.report ?? null
  const leftCents = report?.entryLeftCents ?? null
  const addButton = React.useRef<HTMLButtonElement>(null)
  const actions = useResourceActions({ companyId, fiscalYear: report?.fiscalYear ?? null, entryLeftCents: leftCents, reload, loaded: data, addButton })
  const nothingLeftId = React.useId()

  // Validating the entry changes what counts: read again
  const readStatus = React.useRef(entry.status)
  React.useEffect(() => {
    if (readStatus.current === entry.status) return
    readStatus.current = entry.status
    reload()
  }, [entry.status, reload])

  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Ressource de l&apos;étranger</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3">
          <p className="text-muted-foreground text-sm">{LOAD_ERROR}</p>
          <Button size="sm" variant="outline" onClick={reload}>
            Réessayer
          </Button>
        </CardContent>
      </Card>
    )
  }
  if (!report) return null

  const nothingLeft = leftCents === 0
  return (
    <Card>
      <CardHeader>
        <CardTitle>Ressource de l&apos;étranger</CardTitle>
        <CardDescription>{DESCRIPTION}</CardDescription>
        {canCreate ? (
          <CardAction>
            <Button
              ref={addButton}
              size="sm"
              variant="outline"
              disabled={nothingLeft}
              aria-describedby={nothingLeft ? nothingLeftId : undefined}
              onClick={(event) =>
                actions.add(
                  { record: null, entry, prefill: { date: entry.date, amountCents: leftCents }, maxCents: leftCents },
                  event.currentTarget,
                )
              }
            >
              Ajouter
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {report.resources.length === 0 ? (
          <p className="text-muted-foreground text-sm">Aucune ressource de l&apos;étranger sur cette écriture.</p>
        ) : (
          <ResourcesTable groups={report.groups} caption="Ressources de l'étranger de cette écriture" actions={canCreate ? actions.rows : undefined} />
        )}
        {nothingLeft ? (
          <p id={nothingLeftId} className="text-muted-foreground text-sm">
            {NOTHING_LEFT}
          </p>
        ) : leftCents !== null ? (
          <p className="text-sm">Reste à enregistrer sur cette écriture&nbsp;: {formatCentsFr(leftCents)}</p>
        ) : null}
        {!canCreate ? <AccessNotice>{denied("ajouter une ressource de l'étranger")}</AccessNotice> : null}
      </CardContent>
      {actions.element}
    </Card>
  )
}
