/** « Connecter une banque »: HelloAsso is offered to an association only. */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useParams: () => ({ companyId: 'co-1' }), useRouter: () => ({ push }) }))

import ConnectBankPage from '../page'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const server = {
  company: async () => json(200, { legalType: 'ASSOCIATION' }),
  connections: [] as unknown[],
}

const fetchMock = vi.fn(async (url: string) => {
  if (url === '/api/companies/co-1') return server.company()
  if (url.startsWith('/api/banking/institutions')) return json(200, { institutions: [] })
  if (url.startsWith('/api/banking/connections')) return json(200, { connections: server.connections })
  if (url.startsWith('/api/accounts')) return json(200, [])
  throw new Error(`Unexpected call: ${url}`)
})

const helloAssoConnection = (integration: { id: string; status: string } | null) => ({
  id: 'c-1',
  provider: 'HELLOASSO',
  integration,
  bankAccounts: [],
})

beforeEach(() => {
  server.company = async () => json(200, { legalType: 'ASSOCIATION' })
  server.connections = []
  vi.stubGlobal('fetch', fetchMock)
  push.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

const card = () => screen.queryByRole('button', { name: /HelloAsso/ })
const companyAsked = () => expect(fetchMock).toHaveBeenCalledWith('/api/companies/co-1')

describe('ConnectBankPage: HelloAsso', () => {
  it('offers HelloAsso to an association, and opens its dialog', async () => {
    const user = userEvent.setup()
    render(<ConnectBankPage />)

    const offered = await screen.findByRole('button', { name: /HelloAsso/ })
    expect(offered).toHaveTextContent('Gratuit')
    expect(offered).toHaveTextContent(
      'Pour les associations. Chaque don, adhésion, billet ou vente a son opération, et le versement reçu en banque solde le compte HelloAsso.',
    )
    await user.click(offered)

    expect(screen.getByRole('dialog', { name: /Connecter/ })).toBeInTheDocument()
    expect(screen.queryByText(/HelloAsso a déjà été connecté/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Qonto, Revolut, Stripe et HelloAsso sont des marques/).length).toBeGreaterThan(0)
  })

  it('does not offer it to a company', async () => {
    server.company = async () => json(200, { legalType: 'SAS' })
    render(<ConnectBankPage />)

    await waitFor(companyAsked)
    expect(await screen.findByRole('button', { name: /Stripe/ })).toBeInTheDocument()
    expect(card()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
  })

  it('shows no card while the legal form is loading', async () => {
    server.company = () => new Promise<Response>(() => {})
    render(<ConnectBankPage />)

    await waitFor(companyAsked)
    expect(screen.getByRole('button', { name: /Stripe/ })).toBeInTheDocument()
    expect(card()).not.toBeInTheDocument()
  })

  it('says when the legal form cannot be loaded, and offers to retry', async () => {
    server.company = async () => json(500, { error: 'Erreur interne' })
    const user = userEvent.setup()
    render(<ConnectBankPage />)

    expect(
      await screen.findByText("La forme juridique n'a pas pu être chargée : il peut manquer des connexions dans cette liste."),
    ).toBeInTheDocument()
    expect(card()).not.toBeInTheDocument()

    server.company = async () => json(200, { legalType: 'ASSOCIATION' })
    await user.click(screen.getByRole('button', { name: 'Réessayer' }))

    expect(await screen.findByRole('button', { name: /HelloAsso/ })).toBeInTheDocument()
  })

  it('marks an existing connection and goes back to the accounts page', async () => {
    server.connections = [helloAssoConnection({ id: 'int-1', status: 'active' })]
    const user = userEvent.setup()
    render(<ConnectBankPage />)

    const offered = await screen.findByRole('button', { name: /HelloAsso/ })
    await waitFor(() => expect(offered).toHaveTextContent('Connecté'))
    await user.click(offered)

    expect(push).toHaveBeenCalledWith('/co-1/banking')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('tells the dialog when HelloAsso was connected before', async () => {
    server.connections = [helloAssoConnection(null)]
    const user = userEvent.setup()
    render(<ConnectBankPage />)

    await user.click(await screen.findByRole('button', { name: /HelloAsso/ }))

    expect(screen.getByText(/HelloAsso a déjà été connecté/)).toBeInTheDocument()
  })
})
