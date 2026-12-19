/**
 * Expense waivers (abandon de frais) of a volunteer. Stub: the red tests of
 * KL-138 run against it.
 */

import type { ExpenseActor } from './actor'

export interface ExpenseWaiverView {
  id: string
  amountCents: number
  date: string
  entryId: string
  entryNumber: string
  declarationFileId: string
}

export interface RecordWaiverResult extends ExpenseWaiverView {
  letteringCode: string | null
}

export interface WaiverList {
  remainingCents: number
  waivers: ExpenseWaiverView[]
  warnings: string[]
}

export interface WaiverFormInput {
  amountCents: number
  date: string
  file: { bytes: Uint8Array; fileName: string | null }
}

export async function waiverFormInput(_form: FormData): Promise<WaiverFormInput> {
  throw new Error('not implemented')
}

export async function recordExpenseWaiver(_companyId: string, _reportId: string, _input: WaiverFormInput, _actor: Pick<ExpenseActor, 'userId'>): Promise<RecordWaiverResult> {
  throw new Error('not implemented')
}

export async function listExpenseWaivers(_companyId: string, _reportId: string, _actor: ExpenseActor): Promise<WaiverList> {
  throw new Error('not implemented')
}
