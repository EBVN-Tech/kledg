/**
 * An association and a fake HelloAsso API (global fetch) for the database
 * tests of the HelloAsso connection: setup, rules and payouts.
 */

import { vi } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import { seedMembership } from '@/lib/__tests__/helpers/membership'

export const HELLOASSO_SLUG = 'les-amis-du-quartier'
export const ADMIN = { id: 'u-treasurer', email: 'tresorier@test.local', name: 'Trésorier', role: 'user' }

/** Accounts of the association chart that the connection and its rules post to. */
const CHART = ['4', '46', '467', '5', '51', '512', '512000', '7', '70', '706', '707', '75', '754', '7541', '75411', '756', '758']

export interface HelloAssoItem {
  id: number
  type: string
  shareAmount: number
}

export function helloAssoPayment(id: number, date: string, items: HelloAssoItem[], overrides: Record<string, unknown> = {}) {
  return {
    id,
    state: 'Authorized',
    date,
    amount: items.reduce((sum, item) => sum + item.shareAmount, 0),
    items,
    payer: { firstName: 'Léa', lastName: 'Martin' },
    order: { id: id + 1000 },
    ...overrides,
  }
}

/** One row of the export of a payout, in euros (CashoutExportRowModel). */
export const exportRow = (paymentId: number | null, credit: number | null, debit: number | null = null) => ({ paymentId, credit, debit })

/**
 * Token and payments of HelloAsso: one page holding the `payments` dated from
 * `from` on, as HelloAsso filters on the payment date, then an empty one.
 * `exports` holds the rows of each payout, by its id; another id answers 404.
 * Returns the URLs read.
 */
export function stubHelloAsso(payments: () => unknown[], exports: () => Record<number, unknown[]> = () => ({})) {
  const reads: URL[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    if (url.pathname === '/oauth2/token') return Response.json({ access_token: 'token', expires_in: 1800 })
    reads.push(url)
    const payout = /\/cash-out\/(\d+)\/export$/.exec(url.pathname)
    if (payout) {
      const rows = exports()[Number(payout[1])]
      return rows ? Response.json(rows) : Response.json({}, { status: 404 })
    }
    const first = !url.searchParams.has('continuationToken')
    const from = Date.parse(url.searchParams.get('from') ?? '')
    const data = first ? payments().filter((payment) => !(Date.parse((payment as { date: string }).date) < from)) : []
    return Response.json({ data, pagination: { continuationToken: 'next' } })
  })
  return reads
}

export interface SeededAssociation {
  company: string
  /** Fiscal year ids by year: 2025 closed, the others open. */
  years: Record<number, string>
  /** Bank account at La Banque Postale, mapped to 512000. */
  bankAccount: string
}

/** A fiscal year of the association with its chart; 2025 is closed. */
export async function addFiscalYear(prisma: PrismaClient, association: Pick<SeededAssociation, 'company' | 'years'>, year: number) {
  const companyId = association.company
  const fiscalYear = await prisma.fiscalYear.create({
    data: {
      companyId,
      year,
      startDate: new Date(`${year}-01-01T00:00:00Z`),
      endDate: new Date(`${year}-12-31T00:00:00Z`),
      isClosed: year === 2025,
    },
  })
  for (const code of CHART) await prisma.account.create({ data: { companyId, fiscalYearId: fiscalYear.id, code, label: `Compte ${code}` } })
  association.years[year] = fiscalYear.id
}

/** An association with its 2025 (closed) and 2026 fiscal years, a BQ journal and its bank account. */
export async function seedAssociation(prisma: PrismaClient): Promise<SeededAssociation> {
  const company = await prisma.company.create({
    data: { name: 'Les Amis du quartier', slug: HELLOASSO_SLUG, siren: '111111111', legalType: 'ASSOCIATION' },
  })
  const years: Record<number, string> = {}
  for (const year of [2025, 2026]) await addFiscalYear(prisma, { company: company.id, years }, year)
  await prisma.journal.create({ data: { companyId: company.id, code: 'BQ', label: 'Banque' } })
  const connection = await prisma.bankConnection.create({ data: { companyId: company.id, provider: 'MANUAL' } })
  const bankAccount = await prisma.bankAccount.create({
    data: { bankConnectionId: connection.id, externalAccountId: 'lbp', name: 'La Banque Postale', ledgerAccountCode: '512000' },
  })
  await seedMembership(prisma, ADMIN.id, company.id, 'companyAdmin')
  return { company: company.id, years, bankAccount: bankAccount.id }
}

/** A line of the bank statement of the association. */
export function bankCredit(prisma: PrismaClient, bankAccountId: string, date: string, label: string, amount: number) {
  return prisma.bankTransaction.create({
    data: { bankAccountId, externalTransactionId: `${date}:${label}`, date: new Date(`${date}T00:00:00Z`), label, amount, side: 'credit' },
  })
}

/** The entry booked for a bank transaction: its status, donation source and lines as [code, debit, credit]. */
export async function entryOf(prisma: PrismaClient, transactionId: string) {
  const entry = await prisma.accountingEntry.findFirst({
    where: { sourceBankTransactionId: transactionId },
    select: {
      status: true,
      donationSource: true,
      lines: { select: { debit: true, credit: true, account: { select: { code: true } } }, orderBy: { debit: 'desc' } },
    },
  })
  if (!entry) return null
  return {
    status: entry.status,
    donationSource: entry.donationSource,
    lines: entry.lines.map((line) => [line.account.code, Number(line.debit), Number(line.credit)]),
  }
}
