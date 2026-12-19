/**
 * Books of an association for the dedicated funds database tests: two open
 * fiscal years (2026, 2027), the journals, the accounts of the resources and
 * charges, the funds axis and four tags. The 689x, 789x and 19x accounts are
 * left out on purpose: the preparation of an entry creates them. Fictitious
 * data.
 */

type Prisma = typeof import('@/lib/prisma').prisma

const ACCOUNTS: Array<[string, string]> = [
  ['512000', 'Banque'],
  ['6064', 'Fournitures administratives'],
  ['706000', 'Prestations de services'],
  ['741000', "Subventions d'exploitation"],
  ['755000', "Contributions financières d'autres organismes"],
  ['754110', 'Dons manuels'],
]

export interface FundsBooks {
  companyId: string
  fy2026: string
  fy2027: string
  axisId: string
  tags: { camp: string; contrib: string; dons: string; autre: string }
  /** Posts a balanced entry of two lines; `tag` puts a tag of the funds axis on the line of that account. */
  post: (fiscalYearId: string, date: string, debit: string, credit: string, amount: string, options?: { tag?: { code: string; tagId: string }; draft?: boolean }) => Promise<string>
}

export async function seedFundsBooks(prisma: Prisma, options: { siren: string; slug: string }): Promise<FundsBooks> {
  const svc = await import('@/lib/accounting/services/entry-lifecycle.service')
  const manage = await import('@/lib/analytics/manage-analytics.service')
  const axisService = await import('../../funds-axis.service')

  const company = await prisma.company.create({ data: { name: options.slug, slug: options.slug, siren: options.siren, legalType: 'ASSOCIATION' } })
  const years: Record<number, string> = {}
  for (const year of [2026, 2027]) {
    years[year] = (await prisma.fiscalYear.create({ data: { companyId: company.id, year, startDate: new Date(`${year}-01-01T00:00:00Z`), endDate: new Date(`${year}-12-31T00:00:00Z`) } })).id
    for (const [code, label] of ACCOUNTS) await prisma.account.create({ data: { companyId: company.id, fiscalYearId: years[year], code, label } })
  }
  const journals: Record<string, string> = {}
  for (const [code, label] of [['AC', 'Achats'], ['VE', 'Ventes'], ['BQ', 'Banque']]) {
    journals[code] = (await prisma.journal.create({ data: { companyId: company.id, code, label } })).id
  }
  const { axis } = await axisService.ensureDedicatedFundsAxis(company.id)
  const tag = async (name: string) => (await manage.createAnalyticTag(company.id, axis.id, { name })).id
  const tags = { camp: await tag("Camp d'été"), contrib: await tag('Contribution'), dons: await tag('Dons affectés'), autre: await tag('Autre') }

  const post: FundsBooks['post'] = async (fiscalYearId, date, debit, credit, amount, opts = {}) => {
    const rows = await prisma.account.findMany({ where: { companyId: company.id, fiscalYearId }, select: { id: true, code: true } })
    const id = (code: string) => rows.find((r) => r.code === code)!.id
    const analytics = (code: string) => (opts.tag?.code === code ? [{ axisId: axis.id, tagId: opts.tag.tagId }] : undefined)
    const entry = await svc.createEntry({
      companyId: company.id,
      journalId: journals[debit === '512000' ? 'VE' : 'AC'],
      date,
      description: `Écriture ${date}`,
      status: opts.draft ? 'draft' : 'validated',
      lines: [
        { accountId: id(debit), debit: amount, credit: '0', analytics: analytics(debit) },
        { accountId: id(credit), debit: '0', credit: amount, analytics: analytics(credit) },
      ],
    })
    return entry.id
  }

  return { companyId: company.id, fy2026: years[2026], fy2027: years[2027], axisId: axis.id, tags, post }
}
