import { z } from 'zod'
import type { ClosureKind } from './proposal'

export const PrepareFundEntrySchema = z.object({
  fiscalYearId: z.string().min(1).max(64),
  tagId: z.string().min(1).max(64),
  kind: z.enum(['report', 'utilisation']),
  amountCents: z.number().int(),
})
export type PrepareFundEntryInput = z.infer<typeof PrepareFundEntrySchema>

export interface PreparedFundEntry {
  entryId: string
  created: boolean
  status: 'draft' | 'validated'
  kind: ClosureKind
  amountCents: number
}

export async function prepareFundEntry(_companyId: string, input: PrepareFundEntryInput): Promise<PreparedFundEntry> {
  return { entryId: '', created: false, status: 'draft', kind: input.kind, amountCents: 0 }
}
