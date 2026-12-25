'use client'

import * as React from 'react'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { ConfirmDialog } from '@/components/shared'
import { failureMessage, sendJson } from '@/components/features/year-end/shared'
import type { CountedResource } from '@/lib/foreign-resources/statement'
import { resourceName } from './resource-labels'
import { ResourceDialog, type DialogRequest } from './resource-dialog'
import type { YearBounds } from './resource-form'
import type { ResourceRowActions } from './resources-table'

const REMOVE_FALLBACK = "La ressource n'a pas été supprimée. Réessayez dans un instant."

interface ResourceActionsOptions {
  companyId: string
  /** The year the records are read and written in, null while it is not known. */
  fiscalYear: (YearBounds & { id: string }) | null
  /** What the entry of the card can still take; null on the page. */
  entryLeftCents: number | null
  reload: () => void
  /** The list as loaded: a new one may have replaced the row that had the focus. */
  loaded: unknown
  /** Gets the focus when what opened a dialog is gone. */
  addButton: React.RefObject<HTMLButtonElement | null>
}

/**
 * Adding, changing and removing a resource, for the page and the card of an
 * entry: the dialog, the confirmation, the reload and where the focus goes.
 */
export function useResourceActions({ companyId, fiscalYear, entryLeftCents, reload, loaded, addButton }: ResourceActionsOptions) {
  const [dialog, setDialog] = React.useState<{ request: DialogRequest; key: number; open: boolean } | null>(null)
  const [removal, setRemoval] = React.useState<{ resource: CountedResource; open: boolean } | null>(null)
  const [removing, setRemoving] = React.useState(false)
  const [removeError, setRemoveError] = React.useState<string | null>(null)
  /** What had opened the dialog or the confirmation, found again after a reload. */
  const opener = React.useRef<() => HTMLElement | null>(() => null)
  const savedId = React.useRef<string | null>(null)
  const removed = React.useRef(false)
  const focusAfterRemoval = React.useRef<HTMLElement | null>(null)

  const returnFocus = React.useCallback(() => {
    ;(opener.current() ?? addButton.current)?.focus()
  }, [addButton])

  // Reloading after a save can take the focused button away (the row moved under another State, the empty
  // state is gone) or disable it (nothing left on the entry): the saved row takes the focus then.
  // After a removal the add button takes it, once the reload has enabled it again.
  React.useEffect(() => {
    const id = savedId.current
    const afterRemoval = removed.current
    if (id === null && !afterRemoval) return
    savedId.current = null
    removed.current = false
    const focused = document.activeElement
    if (afterRemoval) {
      // The confirmation may still be closing around the focus
      if (focused === document.body || focused?.closest('[role="alertdialog"]')) addButton.current?.focus()
      return
    }
    if (focused !== document.body && !focused?.matches(':disabled')) return
    const row = document.querySelector<HTMLElement>(`[data-edit-resource="${id}"]`)
    if (focused !== document.body || addButton.current?.disabled) row?.focus()
    else returnFocus()
  }, [loaded, returnFocus, addButton])

  const removalOpen = removal?.open ?? false
  React.useEffect(() => {
    if (removalOpen) return
    focusAfterRemoval.current?.focus()
    focusAfterRemoval.current = null
  }, [removalOpen])

  const openDialog = (request: DialogRequest) => setDialog((current) => ({ request, key: (current?.key ?? 0) + 1, open: true }))

  function add(request: DialogRequest, trigger: HTMLElement) {
    opener.current = () => (trigger.isConnected ? trigger : null)
    openDialog(request)
  }

  const rows: ResourceRowActions = {
    edit: (resource, trigger) => {
      opener.current = () => document.querySelector<HTMLElement>(`[data-edit-resource="${resource.id}"]`) ?? (trigger.isConnected ? trigger : null)
      const maxCents = entryLeftCents === null ? null : entryLeftCents + resource.amountCents
      openDialog({ record: resource, entry: resource.entry, maxCents })
    },
    remove: (resource, trigger) => {
      focusAfterRemoval.current = null
      opener.current = () => (trigger.isConnected ? trigger : null)
      setRemoveError(null)
      setRemoval({ resource, open: true })
    },
  }

  const closeRemoval = (focus: HTMLElement | null) => {
    focusAfterRemoval.current = focus
    setRemoval((current) => (current ? { ...current, open: false } : null))
  }

  async function confirmRemoval(resource: CountedResource) {
    setRemoving(true)
    setRemoveError(null)
    try {
      await sendJson(`/api/foreign-resources/${resource.id}`, 'DELETE', undefined, REMOVE_FALLBACK)
      toast.success("Ressource de l'étranger supprimée")
      closeRemoval(addButton.current)
      removed.current = true
      reload()
    } catch (e) {
      setRemoveError(failureMessage(e, REMOVE_FALLBACK))
    } finally {
      setRemoving(false)
    }
  }

  const element = (
    <>
      {dialog && fiscalYear ? (
        <ResourceDialog
          key={dialog.key}
          companyId={companyId}
          fiscalYear={fiscalYear}
          request={dialog.request}
          open={dialog.open}
          onOpenChange={(open) => setDialog((current) => (current ? { ...current, open } : null))}
          onSaved={(id) => {
            savedId.current = id
            reload()
          }}
          returnFocus={returnFocus}
        />
      ) : null}
      {removal ? (
        <ConfirmDialog
          open={removal.open}
          onOpenChange={(open) => {
            if (!open) closeRemoval(opener.current())
          }}
          title={"Supprimer cette ressource de l'étranger\u00a0?"}
          description={`${resourceName(removal.resource)}. Cette suppression est définitive.${removal.resource.entry ? " L'écriture ne change pas." : ''}`}
          confirmLabel="Supprimer"
          loadingLabel="Suppression..."
          loading={removing}
          onConfirm={() => confirmRemoval(removal.resource)}
        >
          {removeError ? (
            <Alert variant="destructive">
              <AlertDescription>{removeError}</AlertDescription>
            </Alert>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </>
  )

  return { add, rows, element }
}
