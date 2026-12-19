/**
 * Claimant section of the expense settings: the kinds offered (and the
 * default) come from the server for the company's legal type, never from the
 * component: Bénévole and Salarié for an association (compte 4681 and 421),
 * Salarié, Dirigeant and Associé for a company. The form waits for them,
 * says so when they cannot be loaded, and never falls back to the company
 * kinds. Wording follows the legal type (UX spec of KL-134).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
const access = vi.hoisted(() => ({ manage: true }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/features/companies/company-access', () => ({
  useCompanyAccess: () => ({ can: () => access.manage, denied: (what: string) => `Votre rôle ne permet pas de ${what}` }),
  AccessNotice: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}))

import { ExpenseSettings } from '../expense-settings'

type Kind = 'VOLUNTEER' | 'EMPLOYEE' | 'DIRIGEANT' | 'ASSOCIE'
interface Server {
  legalType: string | null
  kinds: Kind[]
  /** `null`: the options request fails. */
  options?: 'ok' | 'fail' | 'pending'
  /** The company request that gives the legal type to a member who gets no options. */
  company?: 'ok' | 'fail' | 'pending'
  claimants?: unknown[]
  post?: Response
}

const ASSOCIATION: Server = { legalType: 'ASSOCIATION', kinds: ['VOLUNTEER', 'EMPLOYEE'] }
const COMPANY: Server = { legalType: 'SARL', kinds: ['EMPLOYEE', 'DIRIGEANT', 'ASSOCIE'] }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function serve(server: Server) {
  const calls: Array<{ url: string; method: string; body: unknown }> = []
  let claimants = server.claimants ?? []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.startsWith('/api/expense-claimants/options')) {
      if (server.options === 'pending') return new Promise<Response>(() => {})
      if (server.options === 'fail') return json({ error: 'boom' }, 500)
      return json({ persons: [], members: [], legalType: server.legalType, kinds: server.kinds })
    }
    // The rates of the « Barème des bénévoles » card (its own tests are in volunteer-rates-section.test.tsx)
    if (url.startsWith('/api/expense-reports/volunteer-mileage-rates')) return json({ years: [] })
    if (url.startsWith('/api/expense-claimants') && method === 'POST') {
      if (server.post) return server.post
      claimants = [
        { id: 'cl-1', kind: 'VOLUNTEER', name: 'Camille Martin', personId: null, userId: null, accountCode: null, auxiliaryAccountNumber: 'B00001', _count: { reports: 0 } },
      ]
      return json({ id: 'cl-1' }, 201)
    }
    if (url.startsWith('/api/expense-claimants')) return json({ claimants })
    if (url.startsWith('/api/expense-category-rules')) return json({ rules: [] })
    if (url.startsWith('/api/companies/')) {
      if (server.company === 'pending') return new Promise<Response>(() => {})
      if (server.company === 'fail') return json({ error: 'boom' }, 500)
      return json({ legalType: server.legalType })
    }
    return json({}, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

async function kindOptions(user: ReturnType<typeof userEvent.setup>) {
  const trigger = await screen.findByRole('combobox', { name: /Qualité/ })
  await user.click(trigger)
  const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
  await user.keyboard('{Escape}')
  return { trigger, options }
}

beforeEach(() => {
  access.manage = true
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('claimant kinds of an association', () => {
  it('offers Bénévole (compte 4681) and Salarié (compte 421) and starts on Bénévole', async () => {
    serve(ASSOCIATION)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    const { trigger, options } = await kindOptions(user)
    expect(options).toEqual(['Bénévole (compte 4681)', 'Salarié (compte 421)'])
    expect(trigger).toHaveTextContent('Bénévole (compte 4681)')
  })

  it('adds a volunteer, resets the form to Bénévole and lists the new row with its auxiliary account', async () => {
    const calls = serve(ASSOCIATION)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await user.type(await screen.findByLabelText(/Nom/), 'Camille Martin')
    await user.click(screen.getByRole('button', { name: /Ajouter le bénéficiaire/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Bénéficiaire ajouté'))
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ companyId: 'c1', kind: 'VOLUNTEER', name: 'Camille Martin' })
    expect(await screen.findByText(/Bénévole, compte/)).toHaveTextContent('Bénévole, compte 4681, auxiliaire B00001, 0 note de frais')
    expect(screen.getByRole('combobox', { name: /Qualité/ })).toHaveTextContent('Bénévole (compte 4681)')
    expect(screen.getByLabelText(/Nom/)).toHaveValue('')
  })

  it('shows the server message in an error toast and keeps the typed name when the add is refused', async () => {
    serve({ ...ASSOCIATION, post: json({ error: 'Cette qualité n’existe pas pour une association. Choisissez Bénévole ou Salarié.' }, 400) })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await user.type(await screen.findByLabelText(/Nom/), 'Camille Martin')
    await user.click(screen.getByRole('button', { name: /Ajouter le bénéficiaire/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Cette qualité n’existe pas pour une association. Choisissez Bénévole ou Salarié.'))
    expect(screen.getByLabelText(/Nom/)).toHaveValue('Camille Martin')
  })

  it('speaks of the association everywhere and gives the account hint with 4681', async () => {
    serve(ASSOCIATION)
    render(<ExpenseSettings companyId="c1" />)
    expect(await screen.findByText('Qui l’association rembourse, sur quel compte, et les mots-clés qui proposent la catégorie d’une dépense.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Un bénévole qui avance des frais est crédité au compte 4681, un salarié au compte 421. Chaque bénéficiaire a son propre compte auxiliaire (B00001 pour un bénévole, S00001 pour un salarié). Un membre qui dépose sa première note devient salarié par défaut.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Aucun bénéficiaire pour l’instant. Ajoutez un bénévole ci-dessous pour saisir sa note de frais.')).toBeInTheDocument()
    expect(screen.getByText(/Vide\s*:\s*le compte de sa qualité\. Sinon 421, 425, 455, 467 ou 4681 et leurs sous-comptes\./)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('ex. 4681')).toBeInTheDocument()
  })

  it('has a Bénévole help button that opens with Enter and closes with Escape', async () => {
    serve(ASSOCIATION)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    const help = await screen.findByRole('button', { name: /Aide\s*:\s*Bénévole/ })
    help.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByText(/Une personne qui agit sans rémunération/)).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText(/Une personne qui agit sans rémunération/)).not.toBeInTheDocument())
  })
})

describe('claimant kinds of a company', () => {
  it('offers Salarié, Dirigeant and Associé, starts on Salarié and never offers Bénévole', async () => {
    serve(COMPANY)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    const { trigger, options } = await kindOptions(user)
    expect(options).toEqual(['Salarié (compte 421)', 'Dirigeant (compte 467)', 'Associé (compte 455)'])
    expect(trigger).toHaveTextContent('Salarié (compte 421)')
    expect(screen.queryByText(/Bénévole/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Aide\s*:\s*Bénévole/ })).not.toBeInTheDocument()
  })

  it('keeps the company wording and the account hint without 4681', async () => {
    serve(COMPANY)
    render(<ExpenseSettings companyId="c1" />)
    expect(await screen.findByText('Qui la société rembourse, sur quel compte, et les mots-clés qui proposent la catégorie d’une dépense.')).toBeInTheDocument()
    expect(screen.getByText('Aucun bénéficiaire pour l’instant.')).toBeInTheDocument()
    expect(screen.getByText(/Sinon 421, 425, 455 ou 467 et leurs sous-comptes\./)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('ex. 4551')).toBeInTheDocument()
  })
})

describe('kinds come from the server payload', () => {
  it('offers exactly the kinds the server sends, whatever the legal type says', async () => {
    serve({ legalType: 'SARL', kinds: ['DIRIGEANT'] })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    const { trigger, options } = await kindOptions(user)
    expect(options).toEqual(['Dirigeant (compte 467)'])
    expect(trigger).toHaveTextContent('Dirigeant (compte 467)')
  })

  it('renders no Qualité select and marks the container busy while the kinds load', async () => {
    serve({ ...ASSOCIATION, options: 'pending' })
    const { container } = render(<ExpenseSettings companyId="c1" />)
    await screen.findByText('Bénéficiaires')
    expect(screen.queryByRole('combobox', { name: /Qualité/ })).not.toBeInTheDocument()
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })

  it('shows an alert with Réessayer and no form when the kinds cannot be loaded, then recovers on retry', async () => {
    const server: Server = { ...ASSOCIATION, options: 'fail' }
    serve(server)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Les qualités proposées n’ont pas pu être chargées. Réessayez.')
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /Qualité/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Nom/)).not.toBeInTheDocument()
    server.options = 'ok'
    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('combobox', { name: /Qualité/ })).toHaveTextContent('Bénévole (compte 4681)')
    // The retry button is gone: keyboard focus goes to the first field of the form, not to the page
    await waitFor(() => expect(screen.getByLabelText(/Nom/)).toHaveFocus())
  })
})

describe('a member who cannot validate', () => {
  it('sees the list, the access notice and no form, with the association wording', async () => {
    access.manage = false
    const calls = serve({ ...ASSOCIATION, claimants: [] })
    render(<ExpenseSettings companyId="c1" />)
    expect(await screen.findByText('Qui l’association rembourse, sur quel compte, et les mots-clés qui proposent la catégorie d’une dépense.')).toBeInTheDocument()
    expect(screen.getByText('Aucun bénéficiaire pour l’instant.')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Nom/)).not.toBeInTheDocument()
    expect(calls.some((c) => c.url.startsWith('/api/expense-claimants/options'))).toBe(false)
  })
})

describe('wording while the legal type is unknown', () => {
  const NEUTRAL_HEADER = 'Qui est remboursé, sur quel compte, et les mots-clés qui proposent la catégorie d’une dépense.'

  it('uses a neutral wording, never the company one, until the association answers, then the association wording', async () => {
    access.manage = false
    const answer: { release: () => void } = { release: () => {} }
    const calls = serve({ ...ASSOCIATION, claimants: [] })
    const base = vi.mocked(fetch).getMockImplementation()!
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
        String(input).startsWith('/api/companies/') ? new Promise<Response>((resolve) => (answer.release = () => resolve(json({ legalType: 'ASSOCIATION' })))) : base(input, init),
      ),
    )
    render(<ExpenseSettings companyId="c1" />)
    expect(await screen.findByText(NEUTRAL_HEADER)).toBeInTheDocument()
    expect(screen.queryByText(/la société/)).not.toBeInTheDocument()
    expect(screen.queryByText(/associé à son compte courant/)).not.toBeInTheDocument()
    expect(calls.length).toBeGreaterThan(0)
    answer.release()
    expect(await screen.findByText('Qui l’association rembourse, sur quel compte, et les mots-clés qui proposent la catégorie d’une dépense.')).toBeInTheDocument()
  })

  it('keeps the neutral wording when the legal type cannot be loaded, for a member who cannot validate', async () => {
    access.manage = false
    serve({ ...ASSOCIATION, company: 'fail', claimants: [] })
    render(<ExpenseSettings companyId="c1" />)
    expect(await screen.findByText(NEUTRAL_HEADER)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Aucun bénéficiaire pour l’instant.')).toBeInTheDocument())
    expect(screen.getByText('Chaque bénéficiaire a son propre compte auxiliaire. Un membre qui dépose sa première note devient salarié par défaut.')).toBeInTheDocument()
    expect(screen.queryByText(/la société/)).not.toBeInTheDocument()
    expect(screen.queryByText(/associé à son compte courant/)).not.toBeInTheDocument()
  })

  it('does not wait for the company request when the options already gave the legal type', async () => {
    serve({ ...ASSOCIATION, company: 'pending' })
    render(<ExpenseSettings companyId="c1" />)
    expect(await screen.findByText('Qui l’association rembourse, sur quel compte, et les mots-clés qui proposent la catégorie d’une dépense.')).toBeInTheDocument()
  })
})
