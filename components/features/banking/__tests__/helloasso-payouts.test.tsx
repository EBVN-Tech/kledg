/**
 * Card « Versements HelloAsso » of the bank page: each payout, where its
 * lettering stands and what the treasurer has to do. The statuses come from
 * GET /api/banking/helloasso/payouts, whose rules are tested with the service.
 * fetch is mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import type { HelloAssoPayoutStatus, HelloAssoPayoutSummary } from '@/lib/banking/helloasso-lettering.service'
import { HelloAssoPayouts, type HelloAssoPayoutsProps } from '../helloasso-payouts'

const payout = (paidOn: string, status: HelloAssoPayoutStatus, overrides: Partial<HelloAssoPayoutSummary> = {}): HelloAssoPayoutSummary => ({
  id: `p-${paidOn}`,
  externalId: `x-${paidOn}`,
  paidOn,
  status,
  expected: 320,
  booked: 290,
  received: 320,
  ...overrides,
})

const exact = { normalizer: (text: string) => text }
const norm = (text: string | null | undefined) => (text ?? '').replace(/\s/g, ' ')

let payouts: HelloAssoPayoutSummary[]
let fetchMock: ReturnType<typeof vi.fn>
const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  payouts = []
  fetchMock = vi.fn(async () => respond(200, { payouts }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const card = (props: Partial<HelloAssoPayoutsProps> = {}) => (
  <HelloAssoPayouts companyId="c1" connected ledgerAccountCode="467150" reloadOn={0} {...props} />
)

const table = () => screen.findByRole('table')

/** The table row of the payout paid on a day written as on screen. */
const rowOf = async (day: string) => within(await table()).getByText(day).closest('tr') as HTMLElement

const linksOf = (element: HTMLElement) =>
  within(element)
    .queryAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')])

const amountsOf = (element: HTMLElement) =>
  within(element)
    .queryAllByRole('term')
    .map((term) => [term.textContent, norm(term.nextElementSibling?.textContent)])

describe('HelloAsso payouts', () => {
  it('reads the payouts of the company', async () => {
    payouts = [payout('2026-12-15', 'waiting_transfer')]
    render(card())

    await table()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/banking/helloasso/payouts?companyId=c1'])
  })

  it.each([
    {
      status: 'waiting_transfer' as const,
      badge: 'Virement attendu',
      tone: 'info',
      advice:
        "Rien à faire pour l'instant\u00a0: le virement n'est pas encore dans Kledg. S'il figure déjà sur votre relevé de banque, synchronisez ce compte ou importez le relevé.",
      links: [],
    },
    {
      status: 'waiting_validation' as const,
      badge: 'Lettrage en attente',
      tone: 'warning',
      advice:
        'Validez ses écritures encore en brouillon, puis lancez «\u00a0Synchroniser la banque\u00a0». Si tout est déjà validé, lancez-la seulement.',
      links: [['Voir les brouillons', '/c1/entries?statut=brouillon']],
    },
    {
      status: 'cross_year' as const,
      badge: 'Sur deux exercices',
      tone: 'info',
      advice:
        "Ses écritures sont sur deux exercices, Kledg ne peut pas les lettrer ensemble. Une fois l'écriture d'ouverture (à-nouveaux) passée, lettrez à la main ce qui reste sur le compte 467150. Ce statut reste affiché ensuite.",
      links: [['Ouvrir Lettrage', '/c1/lettering']],
    },
    {
      status: 'to_check' as const,
      badge: 'À vérifier',
      tone: 'warning',
      advice:
        "Kledg n'a pas pu lettrer ce versement. Comparez ces montants, puis traitez les lignes HelloAsso à rapprocher. S'il n'en reste aucune, contrôlez le compte 467150 dans Lettrage.",
      links: [
        ['Voir les lignes à rapprocher', '/c1/reconciliation'],
        ['Ouvrir Lettrage', '/c1/lettering'],
      ],
    },
  ])('says where a $status payout stands and what to do', async ({ status, badge, tone, advice, links }) => {
    payouts = [payout('2026-12-15', status)]
    render(card())

    const row = await rowOf('15/12/2026')
    expect(within(row).getByText(badge).closest('[data-slot="status-badge"]')).toHaveAttribute('data-tone', tone)
    expect(within(row).getByText(advice, exact)).toBeInTheDocument()
    expect(linksOf(row)).toEqual(links)
    expect(norm(row.querySelector('[data-slot="amount"]')?.textContent)).toBe('320,00 €')
  })

  it.each([
    { name: 'that differ', amounts: { expected: 320, booked: 290, received: 300 }, shown: ['320,00 €', '290,00 €', '300,00 €'] },
    { name: 'that are equal', amounts: { expected: 320, booked: 320, received: 320 }, shown: ['320,00 €', '320,00 €', '320,00 €'] },
    { name: 'without a transfer', amounts: { expected: 320, booked: 0, received: null }, shown: ['320,00 €', '0,00 €', 'Aucun virement identifié'] },
  ])('shows the three labelled amounts of a payout to check, $name', async ({ amounts, shown }) => {
    payouts = [payout('2026-12-15', 'to_check', amounts)]
    render(card())

    expect(amountsOf(await rowOf('15/12/2026'))).toEqual([
      ['Versé par HelloAsso', shown[0]],
      ['Comptabilisé dans Kledg', shown[1]],
      ['Reçu en banque', shown[2]],
    ])
  })

  it('shows the amounts of a payout to check only', async () => {
    payouts = [
      payout('2026-12-15', 'waiting_transfer'),
      payout('2026-12-08', 'waiting_validation'),
      payout('2026-12-01', 'cross_year'),
    ]
    render(card())

    expect(amountsOf(await table())).toEqual([])
    expect(within(await table()).getAllByRole('row')).toHaveLength(4)
  })

  it('gives phones the same content as a list', async () => {
    payouts = [payout('2026-12-15', 'to_check')]
    render(card())

    const item = within(await screen.findByRole('list', { name: 'Versements HelloAsso' })).getByRole('listitem')
    expect(item).toHaveTextContent('15/12/2026')
    expect(item).toHaveTextContent('À vérifier')
    expect(amountsOf(item)).toHaveLength(3)
    expect(linksOf(item)).toHaveLength(2)
  })

  it('never says « Actualiser », « payout » nor « reversement »', async () => {
    payouts = [
      payout('2026-12-15', 'waiting_transfer'),
      payout('2026-12-08', 'waiting_validation'),
      payout('2026-12-01', 'cross_year'),
      payout('2026-11-15', 'to_check'),
    ]
    const { container } = render(card())

    await table()
    expect(container).toHaveTextContent('Synchroniser la banque')
    expect(container.textContent).not.toMatch(/actualiser|payout|reversement/i)
  })
})
