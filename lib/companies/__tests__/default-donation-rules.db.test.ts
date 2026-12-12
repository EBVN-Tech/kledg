/**
 * Default donation rules of a new association (PostgreSQL, skipped without the
 * test database server): company creation seeds "Dons par virement" and
 * "Versements HelloAsso" for an association and nothing for another legal form;
 * a La Banque Postale transfer is booked 512 debit / 75411 credit with its
 * source and issuer. A donation is a credit to 75411 "Dons manuels" (ANC
 * 2018-06, art. 320-2).
 */

import { readFileSync } from 'fs'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await (async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('default_donation_rules')
})()

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let createCompany: typeof import('@/lib/companies/create-company.service').createCompany
let CreateCompanySchema: typeof import('@/lib/companies/company-wizard').CreateCompanySchema
let defaults: typeof import('@/lib/transactions/default-donation-rules')
let rules: typeof import('@/lib/transactions/manage-rules.service')
let executor: typeof import('@/lib/transactions/rule-executor')
let matcher: typeof import('@/lib/transactions/rule-matcher')
let parseStatementFile: typeof import('@/lib/banking/import/parse').parseStatementFile

const HELLOASSO_LABEL = 'VIREMENT DE HelloAssoPay QV7L9AAAAAA9G5Y HELLOASSO 3800000 09-11-2026 REFERENCE : 0190000000000002'
const statement = new Uint8Array(readFileSync(path.join(__dirname, '../../banking/import/__tests__/fixtures/la-banque-postale-transfers.csv')))

async function newCompany(legalType: 'ASSOCIATION' | 'SAS') {
  const association = legalType === 'ASSOCIATION'
  return createCompany(
    CreateCompanySchema.parse({
      name: association ? 'EBVN' : 'Atelier',
      siren: association ? '912345675' : '732829320',
      legalType,
      firstFiscalYear: { startDate: '2026-01-01', endDate: '2026-12-31', isFirst: false },
      vatRegime: association ? null : 'normal',
      corporateTaxRegime: association ? null : 'normal',
    }),
  )
}

const LINE = { accountCode: '75411', lineType: 'auto', amountType: 'full' }

const rulesOf = (companyId: string) =>
  prisma.transactionRule.findMany({ where: { companyId }, include: { conditions: true, entryLines: true }, orderBy: { name: 'asc' } })

async function bankAccountOf(companyId: string) {
  const connection = await prisma.bankConnection.create({ data: { companyId, login: 'login', secretKeyEncrypted: 'encrypted' } })
  return prisma.bankAccount.create({ data: { bankConnectionId: connection.id, externalAccountId: 'ext', name: 'La Banque Postale' } })
}

describe.skipIf(!available)('default donation rules of a new association (PostgreSQL)', () => {
  beforeAll(async () => {
    await prepareTestDatabase('default_donation_rules')
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ createCompany } = await import('@/lib/companies/create-company.service'))
    ;({ CreateCompanySchema } = await import('@/lib/companies/company-wizard'))
    defaults = await import('@/lib/transactions/default-donation-rules')
    rules = await import('@/lib/transactions/manage-rules.service')
    executor = await import('@/lib/transactions/rule-executor')
    matcher = await import('@/lib/transactions/rule-matcher')
    ;({ parseStatementFile } = await import('@/lib/banking/import/parse'))
  }, 60_000)
  beforeEach(async () => {
    await prepareTestDatabase('default_donation_rules')
  })
  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('creates "Dons par virement" and "Versements HelloAsso" with a new association: enabled, journal BQ, credit only, one 75411 line for the full amount', async () => {
    const { id } = await newCompany('ASSOCIATION')

    const created = await rulesOf(id)

    expect(created.map((r) => [r.name, r.donationSource, r.enabled, r.journalCode])).toEqual([
      ['Dons par virement', 'transfer', true, 'BQ'],
      ['Versements HelloAsso', 'helloasso', true, 'BQ'],
    ])
    for (const rule of created) {
      expect(rule.entryLines.map((l) => [l.accountCode, l.lineType, l.amountType])).toEqual([['75411', 'auto', 'full']])
      expect(rule.conditions).toContainEqual(expect.objectContaining({ conditionType: 'side', operator: 'equals', value: 'credit' }))
    }
    const byName = new Map(created.map((r) => [r.name, r]))
    expect(byName.get('Versements HelloAsso')!.priority).toBeGreaterThan(byName.get('Dons par virement')!.priority)
  })

  it('creates no rule for a company of another legal form', async () => {
    const { id } = await newCompany('SAS')
    expect(await prisma.transactionRule.count({ where: { companyId: id } })).toBe(0)
  })

  it('still creates the association when the rules cannot be seeded: the failure is logged, not fatal', async () => {
    const failing = vi.spyOn(prisma.transactionRule, 'findMany').mockRejectedValueOnce(new Error('database unavailable'))

    const { id } = await newCompany('ASSOCIATION')

    expect(failing).toHaveBeenCalled()
    failing.mockRestore()
    expect((await prisma.company.findUniqueOrThrow({ where: { id } })).legalType).toBe('ASSOCIATION')
    expect(await prisma.transactionRule.count({ where: { companyId: id } })).toBe(0)
    expect(await defaults.ensureDefaultDonationRules(id)).toEqual(['Dons par virement', 'Versements HelloAsso'])
  })

  it('does not duplicate the rules when the seeding runs twice, and brings back one that was deleted', async () => {
    const { id } = await newCompany('ASSOCIATION')

    await defaults.ensureDefaultDonationRules(id)
    expect(await prisma.transactionRule.count({ where: { companyId: id } })).toBe(2)

    await prisma.transactionRule.deleteMany({ where: { companyId: id, donationSource: 'helloasso' } })
    await defaults.ensureDefaultDonationRules(id)
    expect((await rulesOf(id)).map((r) => r.name)).toEqual(['Dons par virement', 'Versements HelloAsso'])
  })

  it('leaves a rule the user edited as it is', async () => {
    const { id } = await newCompany('ASSOCIATION')
    const transfer = (await rulesOf(id)).find((r) => r.donationSource === 'transfer')!
    await rules.updateRule(id, transfer.id, { name: 'Dons par virement', enabled: false, conditions: [], entryLines: [] })

    await defaults.ensureDefaultDonationRules(id)

    const after = (await rulesOf(id)).find((r) => r.donationSource === 'transfer')!
    expect(after.enabled).toBe(false)
    expect(await prisma.transactionRule.count({ where: { companyId: id } })).toBe(2)
  })

  it('lets the user disable and delete the default rules like any rule', async () => {
    const { id } = await newCompany('ASSOCIATION')
    const [first, second] = await rulesOf(id)

    const disabled = await rules.updateRule(id, first.id, { name: first.name, enabled: false, conditions: first.conditions, entryLines: [LINE] })
    expect(disabled.enabled).toBe(false)
    const renamed = await rules.updateRule(id, first.id, { name: 'Dons reçus', conditions: first.conditions, entryLines: [LINE] })
    expect(renamed.name).toBe('Dons reçus')
    await rules.deleteRule(id, second.id)
    expect(await prisma.transactionRule.count({ where: { companyId: id } })).toBe(1)
  })

  it('books an imported La Banque Postale transfer 512 debit / 75411 credit, with the transfer source and the issuer', async () => {
    const { id } = await newCompany('ASSOCIATION')
    const parsed = await parseStatementFile(statement, { delimiter: ';' })
    const imported = parsed.transactions.find((t) => t.label === 'VIREMENT DE M MARTIN')!
    const bankAccount = await bankAccountOf(id)
    const bankTransaction = await prisma.bankTransaction.create({
      data: {
        bankAccountId: bankAccount.id,
        externalTransactionId: 'lbp-1',
        amount: (imported.amountCents / 100).toFixed(2),
        side: 'credit',
        date: new Date('2026-11-05T00:00:00Z'),
        label: imported.label,
        counterpartyName: imported.counterparty,
      },
    })
    const saved = await prisma.transactionRule.findMany({ where: { companyId: id }, include: { conditions: true } })
    const matches = matcher.findMatchingRules(saved, bankTransaction)
    const picked = matcher.pickRule(matches)
    expect(picked?.ruleName).toBe('Dons par virement')

    const result = await executor.applyRule(picked!.ruleId, bankTransaction.id, id)

    expect(result).toMatchObject({ success: true })
    const entry = await prisma.accountingEntry.findUniqueOrThrow({
      where: { id: result.entryId! },
      include: { lines: { include: { account: true } } },
    })
    expect([entry.donationSource, entry.donationIssuer]).toEqual(['transfer', 'M MARTIN'])
    const amounts = entry.lines.map((l) => [l.account.code, Number(l.debit), Number(l.credit)]).sort()
    expect(amounts).toEqual([
      ['5121', 250, 0],
      ['75411', 0, 250],
    ])
  })

  it('books an imported HelloAsso payout with the HelloAsso rule: source helloasso, no issuer', async () => {
    const { id } = await newCompany('ASSOCIATION')
    const bankAccount = await bankAccountOf(id)
    const bankTransaction = await prisma.bankTransaction.create({
      data: {
        bankAccountId: bankAccount.id,
        externalTransactionId: 'lbp-2',
        amount: '936.00',
        side: 'credit',
        date: new Date('2026-11-10T00:00:00Z'),
        label: HELLOASSO_LABEL,
        counterpartyName: 'HelloAssoPay',
      },
    })
    const saved = await prisma.transactionRule.findMany({ where: { companyId: id }, include: { conditions: true } })
    const picked = matcher.pickRule(matcher.findMatchingRules(saved, bankTransaction))
    expect(picked?.ruleName).toBe('Versements HelloAsso')

    const result = await executor.applyRule(picked!.ruleId, bankTransaction.id, id)

    const entry = await prisma.accountingEntry.findUniqueOrThrow({ where: { id: result.entryId! } })
    expect([entry.donationSource, entry.donationIssuer]).toEqual(['helloasso', null])
  })
})
