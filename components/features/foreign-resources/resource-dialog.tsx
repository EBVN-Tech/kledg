import type { StatementResource } from '@/lib/foreign-resources/statement'
import type { YearBounds } from './resource-form'

export interface DialogRequest {
  /** The record being changed; null to add one. */
  record: StatementResource | null
  entry: { id: string; number: string; status: 'draft' | 'validated' } | null
  /** What a new record starts with. */
  prefill?: { date: string; amountCents: number | null }
  maxCents: number | null
}

export function ResourceDialog(_props: {
  companyId: string
  fiscalYear: YearBounds & { id: string }
  request: DialogRequest
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  returnFocus: () => void
}) {
  return null
}
