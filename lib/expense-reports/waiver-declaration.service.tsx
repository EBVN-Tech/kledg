import { z } from 'zod'
import type { GeneratedFile } from '@/lib/api/download'
import type { ExpenseActor } from './actor'

export const WaiverDeclarationQuerySchema = z.object({ amount: z.string().optional() }).transform(() => ({ amountCents: undefined as number | undefined }))

export function remainingCents(_report: { totalCents: number }): number {
  return 0
}

export async function generateWaiverDeclaration(_companyId: string, _id: string, _actor: ExpenseActor, _amountCents: number | undefined): Promise<GeneratedFile> {
  return { content: '', fileName: '', contentType: '' }
}
