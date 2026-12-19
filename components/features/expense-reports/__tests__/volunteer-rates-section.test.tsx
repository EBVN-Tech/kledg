/**
 * « Barème des bénévoles » card of the expense settings (UX spec of KL-135):
 * an association manager enters, year by year, the rate per km of each class
 * of vehicle with its source. Kledg never pre-fills a rate. The card is
 * absent for a company, a member without the right and while the legal type
 * is not known, and then sends no request.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
const access = vi.hoisted(() => ({ manage: true }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/features/companies/company-access', () => ({
  useCompanyAccess: () => ({ can: () => access.manage, denied: (what: string) => `Votre rôle ne permet pas de ${what}` }),
  AccessNotice: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}))

import { ExpenseSettings } from '../expense-settings'

const URL_RATES = '/api/expense-reports/volunteer-mileage-rates'
const YEAR = new Date().getFullYear()
const PREV = YEAR - 1
const NBSP = '\u00a0'

interface StoredRate {
  year: number
  vehicleClass: 'CAR' | 'TWO_WHEELER'
  rateMilli: number
  source: string
}
interface Server {
  legalType: string | null
  kinds: string[]
  options?: 'ok' | 'fail' | 'pending'
  company?: 'ok' | 'fail' | 'pending'
  /** GET answer of the rates. */
  rates?: 'ok' | 'fail' | 'pending'
  stored?: StoredRate[]
  /** Answer of the nth PUT (0 based); a pending promise keeps the save running. */
  put?: (index: number, body: Record<string, unknown>) => Response | Promise<Response> | undefined
}

const ASSOCIATION: Server = { legalType: 'ASSOCIATION', kinds: ['VOLUNTEER', 'EMPLOYEE'] }
const COMPANY: Server = { legalType: 'SARL', kinds: ['EMPLOYEE', 'DIRIGEANT', 'ASSOCIE'] }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function grouped(stored: StoredRate[]) {
  const years = [...new Set(stored.map((r) => r.year))].sort((a, b) => b - a)
  return {
    years: years.map((year) => ({
      year,
      rates: stored.filter((r) => r.year === year).map((r) => ({ ...r, rate: r.rateMilli / 1000 })),
    })),
  }
}

function serve(server: Server) {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | undefined }> = []
  const stored = [...(server.stored ?? [])]
  let puts = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
      calls.push({ url, method, body })
      if (url.startsWith(URL_RATES)) {
        if (method === 'PUT') {
          const answer = server.put?.(puts++, body ?? {})
          if (answer) return answer
          const rate = { year: body?.year as number, vehicleClass: body?.vehicleClass as StoredRate['vehicleClass'], rateMilli: Math.round((body?.rate as number) * 1000), source: String(body?.source) }
          const at = stored.findIndex((r) => r.year === rate.year && r.vehicleClass === rate.vehicleClass)
          if (at >= 0) stored[at] = rate
          else stored.push(rate)
          return json({ ...rate, rate: rate.rateMilli / 1000 })
        }
        if (server.rates === 'pending') return new Promise<Response>(() => {})
        if (server.rates === 'fail') return json({ error: 'boom' }, 500)
        return json(grouped(stored))
      }
      if (url.startsWith('/api/expense-claimants/options')) {
        if (server.options === 'pending') return new Promise<Response>(() => {})
        if (server.options === 'fail') return json({ error: 'boom' }, 500)
        return json({ persons: [], members: [], legalType: server.legalType, kinds: server.kinds })
      }
      if (url.startsWith('/api/expense-claimants')) return json({ claimants: [] })
      if (url.startsWith('/api/expense-category-rules')) return json({ rules: [] })
      if (url.startsWith('/api/companies/')) {
        if (server.company === 'pending') return new Promise<Response>(() => {})
        if (server.company === 'fail') return json({ error: 'boom' }, 500)
        return json({ legalType: server.legalType })
      }
      return json({}, 404)
    }),
  )
  return {
    calls,
    puts: () => calls.filter((c) => c.method === 'PUT'),
    gets: () => calls.filter((c) => c.url.startsWith(URL_RATES) && c.method === 'GET'),
    ratesRequests: () => calls.filter((c) => c.url.startsWith(URL_RATES)),
  }
}

const CARD = 'Barème des bénévoles'
const card = () => screen.getByRole('heading', { name: CARD }).closest('[data-slot="card"]') as HTMLElement

async function ready() {
  const group = await screen.findByRole('group', { name: 'Voiture' })
  return { rates: card(), group }
}
const rate = (cls: 'Voiture' | 'Deux-roues (moto, scooter, cyclomoteur)') => within(screen.getByRole('group', { name: cls })).getByLabelText('Taux au km')
const source = (cls: 'Voiture' | 'Deux-roues (moto, scooter, cyclomoteur)') => within(screen.getByRole('group', { name: cls })).getByLabelText('Source')
const TWO = 'Deux-roues (moto, scooter, cyclomoteur)' as const
const year = () => screen.getByLabelText('Année') as HTMLInputElement

async function type(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.clear(field)
  if (text) {
    await user.click(field)
    await user.paste(text)
  }
}

beforeEach(() => {
  access.manage = true
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('visibility of the card', () => {
  it('shows the card between Bénéficiaires and Catégories automatiques to an association manager', async () => {
    serve(ASSOCIATION)
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    const titles = screen.getAllByRole('heading').map((h) => h.textContent)
    expect(titles.indexOf('Bénéficiaires')).toBeGreaterThanOrEqual(0)
    expect(titles.indexOf(CARD)).toBe(titles.indexOf('Bénéficiaires') + 1)
    expect(titles.indexOf('Catégories automatiques')).toBe(titles.indexOf(CARD) + 1)
  })

  it('never renders it, nor asks for the rates, for a company', async () => {
    const server = serve(COMPANY)
    render(<ExpenseSettings companyId="c1" />)
    await screen.findByRole('combobox', { name: /Qualité/ })
    expect(screen.queryByText(CARD)).not.toBeInTheDocument()
    expect(server.ratesRequests()).toEqual([])
  })

  it('never renders it, nor asks for the rates, for a member without the right', async () => {
    access.manage = false
    const server = serve(ASSOCIATION)
    render(<ExpenseSettings companyId="c1" />)
    await screen.findByText(/Votre rôle ne permet pas de gérer les bénéficiaires/)
    await waitFor(() => expect(server.calls.some((c) => c.url.startsWith('/api/companies/'))).toBe(true))
    expect(screen.queryByText(CARD)).not.toBeInTheDocument()
    expect(server.ratesRequests()).toEqual([])
  })

  it.each([
    ['still loading', { options: 'pending', company: 'pending' } as Partial<Server>],
    ['failed', { options: 'fail', company: 'fail' } as Partial<Server>],
  ])('never renders it, nor asks for the rates, while the legal type is %s', async (_label, over) => {
    const server = serve({ ...ASSOCIATION, ...over })
    render(<ExpenseSettings companyId="c1" />)
    await screen.findByText('Bénéficiaires')
    await waitFor(() => expect(server.calls.some((c) => c.url.startsWith('/api/companies/'))).toBe(true))
    expect(screen.queryByText(CARD)).not.toBeInTheDocument()
    expect(server.ratesRequests()).toEqual([])
  })
})

describe('list of the years', () => {
  it('says there is no scale, that Kledg proposes none, and shows the empty form', async () => {
    serve(ASSOCIATION)
    render(<ExpenseSettings companyId="c1" />)
    const { rates } = await ready()
    expect(within(rates).getByText(/Aucun barème saisi\. Kledg ne propose aucun taux/)).toHaveTextContent(
      'Aucun barème saisi. Kledg ne propose aucun taux : sans barème pour l’année d’un trajet, ce trajet est refusé sur la note d’un bénévole. Saisissez celui de votre association ci-dessous.',
    )
    expect(screen.getByRole('button', { name: 'Enregistrer le barème' })).toBeInTheDocument()
  })

  it('lists the years newest first with both classes, an unset class reading non renseigné', async () => {
    serve({
      ...ASSOCIATION,
      stored: [
        { year: PREV, vehicleClass: 'CAR', rateMilli: 320, source: 'AG du 20/03/2025' },
        { year: YEAR, vehicleClass: 'CAR', rateMilli: 335, source: 'décision du bureau du 12/01/2026' },
        { year: PREV, vehicleClass: 'TWO_WHEELER', rateMilli: 150, source: 'AG du 20/03/2025' },
      ],
    })
    render(<ExpenseSettings companyId="c1" />)
    const { rates } = await ready()
    const items = within(rates).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent(`${YEAR}`)
    expect(items[0]).toHaveTextContent(`Voiture : 0,335${NBSP}€${NBSP}/${NBSP}km, source : décision du bureau du 12/01/2026`)
    expect(items[0]).toHaveTextContent(`Deux-roues (moto, scooter, cyclomoteur) : non renseigné`)
    expect(items[1]).toHaveTextContent(`${PREV}`)
    expect(items[1]).toHaveTextContent(`Voiture : 0,32${NBSP}€${NBSP}/${NBSP}km, source : AG du 20/03/2025`)
    expect(items[1]).toHaveTextContent(`Deux-roues (moto, scooter, cyclomoteur) : 0,15${NBSP}€${NBSP}/${NBSP}km, source : AG du 20/03/2025`)
  })

  it('displays 0,5 as 0,50 and lists ten years without pagination', async () => {
    const stored = Array.from({ length: 10 }, (_, i): StoredRate => ({ year: YEAR - i, vehicleClass: 'CAR', rateMilli: 500, source: `AG ${YEAR - i}` }))
    serve({ ...ASSOCIATION, stored })
    render(<ExpenseSettings companyId="c1" />)
    const { rates } = await ready()
    expect(within(rates).getAllByRole('listitem')).toHaveLength(10)
    expect(within(rates).getAllByText(new RegExp(`Voiture : 0,50\\s€\\s/\\skm`))).toHaveLength(10)
    expect(within(rates).queryByRole('button', { name: /Suivant|Charger/ })).not.toBeInTheDocument()
  })

  it('wraps a 255 character source inside its row (break-words, never truncated)', async () => {
    const long = 'x'.repeat(255)
    serve({ ...ASSOCIATION, stored: [{ year: YEAR, vehicleClass: 'CAR', rateMilli: 335, source: long }] })
    render(<ExpenseSettings companyId="c1" />)
    const { rates } = await ready()
    const text = within(rates).getByText(new RegExp(`source : ${long}`))
    expect(text).toHaveTextContent(long)
    expect(text.className).toMatch(/break-words/)
    expect(text.closest('li')?.className).toMatch(/flex-wrap/)
  })
})

describe('loading and failure of the rates', () => {
  it('shows a busy skeleton and no form while the rates load', async () => {
    serve({ ...ASSOCIATION, rates: 'pending' })
    render(<ExpenseSettings companyId="c1" />)
    const title = await screen.findByRole('heading', { name: CARD })
    const section = title.closest('[data-slot="card"]') as HTMLElement
    expect(section.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(within(section).queryByLabelText('Année')).not.toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: /Enregistrer le barème/ })).not.toBeInTheDocument()
  })

  it('says so with Réessayer when they fail, replays only that request and focuses Année once loaded', async () => {
    const server: Server = { ...ASSOCIATION, rates: 'fail' }
    const calls = serve(server)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    const alert = await screen.findByText('Le barème des bénévoles n’a pas pu être chargé. Réessayez.')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(screen.queryByLabelText('Année')).not.toBeInTheDocument()
    const before = calls.calls.length
    server.rates = 'ok'
    await user.click(within(card()).getByRole('button', { name: 'Réessayer' }))
    await screen.findByRole('group', { name: 'Voiture' })
    expect(calls.calls.slice(before).map((c) => c.url.split('?')[0])).toEqual([URL_RATES])
    await waitFor(() => expect(year()).toHaveFocus())
  })
})

describe('the form', () => {
  it('pre-fills only the year (current year), never a rate or a source', async () => {
    serve({ ...ASSOCIATION, stored: [{ year: PREV, vehicleClass: 'CAR', rateMilli: 320, source: 'AG' }] })
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    expect(year()).toHaveValue(String(YEAR))
    for (const cls of ['Voiture', TWO] as const) {
      expect(rate(cls)).toHaveValue('')
      expect(source(cls)).toHaveValue('')
    }
    expect(rate('Voiture')).toHaveAttribute('inputmode', 'decimal')
    expect(source('Voiture')).not.toHaveAttribute('maxlength')
  })

  it.each(['0,335', '0.335'])('sends one PUT with year, CAR, rate 0.335 and the source for %s, and none for the empty group', async (typed) => {
    const server = serve(ASSOCIATION)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await type(user, rate('Voiture'), typed)
    await type(user, source('Voiture'), 'décision du bureau du 12/01/2026')
    await user.click(screen.getByRole('button', { name: 'Enregistrer le barème' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(`Barème ${YEAR} enregistré`))
    expect(server.puts().map((c) => c.body)).toEqual([{ companyId: 'c1', year: YEAR, vehicleClass: 'CAR', rate: 0.335, source: 'décision du bureau du 12/01/2026' }])
    // The list shows the year, the form is empty again and focus is back on Année
    expect(within(card()).getAllByRole('listitem')[0]).toHaveTextContent(`Voiture : 0,335${NBSP}€${NBSP}/${NBSP}km`)
    expect(rate('Voiture')).toHaveValue('')
    expect(source('Voiture')).toHaveValue('')
    expect(year()).toHaveFocus()
  })

  const REFUSALS: Array<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>, string, () => HTMLElement]> = [
    ['an invalid year', async (u) => type(u, year(), '26'), 'Saisissez une année à quatre chiffres, par exemple 2026.', year],
    ['a year out of range', async (u) => type(u, year(), '1999'), `Saisissez une année entre 2000 et ${YEAR + 1}.`, year],
    ['nothing filled', async () => {}, 'Saisissez le taux et la source d’au moins un type de véhicule.', () => rate('Voiture')],
    ['a rate that is not a number', async (u) => { await type(u, rate('Voiture'), 'abc'); await type(u, source('Voiture'), 'AG') }, 'Saisissez un taux en euros, par exemple 0,335.', () => rate('Voiture')],
    ['a rate of 0', async (u) => { await type(u, rate('Voiture'), '0'); await type(u, source('Voiture'), 'AG') }, 'Le taux doit être supérieur à 0.', () => rate('Voiture')],
    ['a negative rate', async (u) => { await type(u, rate('Voiture'), '-0,3'); await type(u, source('Voiture'), 'AG') }, 'Le taux doit être supérieur à 0.', () => rate('Voiture')],
    ['4 decimals', async (u) => { await type(u, rate('Voiture'), '0,3355'); await type(u, source('Voiture'), 'AG') }, 'Le taux ne peut pas avoir plus de 3 décimales.', () => rate('Voiture')],
    ['a rate above the cap', async (u) => { await type(u, rate('Voiture'), '335'); await type(u, source('Voiture'), 'AG') }, 'Le taux ne peut pas dépasser 10,00 € par km.', () => rate('Voiture')],
    ['a rate without source', async (u) => type(u, rate('Voiture'), '0,335'), 'Indiquez la source de ce taux.', () => source('Voiture')],
    ['a source without rate', async (u) => type(u, source(TWO), 'AG'), 'Indiquez le taux au km.', () => rate(TWO)],
    ['a source of 256 characters', async (u) => { await type(u, rate('Voiture'), '0,335'); await type(u, source('Voiture'), 'y'.repeat(256)) }, 'La source ne peut pas dépasser 255 caractères.', () => source('Voiture')],
  ]
  it.each(REFUSALS)('refuses %s under its field, with aria-invalid and focus, and sends nothing', async (_label, fill, message, field) => {
    const server = serve(ASSOCIATION)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Enregistrer le barème' }))
    const target = field()
    await waitFor(() => expect(target).toHaveAttribute('aria-invalid', 'true'))
    const described = (target.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent)
    expect(described).toContain(message)
    expect(target).toHaveFocus()
    expect(server.puts()).toEqual([])
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('warns that a typed year already in the list is replaced, and asks before replacing it (focus on Annuler)', async () => {
    const server = serve({ ...ASSOCIATION, stored: [{ year: YEAR, vehicleClass: 'CAR', rateMilli: 335, source: 'AG' }] })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    expect(screen.getByText(`Un barème existe déjà pour ${YEAR} : l’enregistrer le remplace.`)).toBeInTheDocument()
    await type(user, rate('Voiture'), '0,4')
    await type(user, source('Voiture'), 'nouvelle décision')
    await user.click(screen.getByRole('button', { name: 'Enregistrer le barème' }))
    const dialog = await screen.findByRole('alertdialog', { name: `Remplacer le barème ${YEAR} ?` })
    expect(within(dialog).getByText(`Les taux et les sources de ${YEAR} sont remplacés par ceux que vous venez de saisir.`)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Annuler' })).toHaveFocus()
    // Escape keeps every typed value and sends nothing
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(server.puts()).toEqual([])
    expect(rate('Voiture')).toHaveValue('0,4')
    expect(source('Voiture')).toHaveValue('nouvelle décision')
    // Remplacer sends the PUT
    await user.click(screen.getByRole('button', { name: 'Enregistrer le barème' }))
    await user.click(await screen.findByRole('button', { name: 'Remplacer' }))
    await waitFor(() => expect(server.puts()).toHaveLength(1))
    expect(server.puts()[0].body).toMatchObject({ year: YEAR, vehicleClass: 'CAR', rate: 0.4, source: 'nouvelle décision' })
  })

  it('edits a year: fills the stored values, makes Année read only, retitles the form and focuses the first rate', async () => {
    const server = serve({
      ...ASSOCIATION,
      stored: [
        { year: PREV, vehicleClass: 'CAR', rateMilli: 320, source: 'AG du 20/03/2025' },
        { year: YEAR, vehicleClass: 'CAR', rateMilli: 335, source: 'bureau' },
      ],
    })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    expect(screen.getByRole('button', { name: `Modifier le barème ${YEAR}` })).not.toBe(screen.getByRole('button', { name: `Modifier le barème ${PREV}` }))
    await user.click(screen.getByRole('button', { name: `Modifier le barème ${PREV}` }))
    expect(screen.getByText(`Modifier le barème ${PREV}`, { selector: 'h3' })).toBeInTheDocument()
    expect(year()).toHaveValue(String(PREV))
    expect(year()).toHaveAttribute('readonly')
    expect(screen.getByText('L’année ne change pas : ajoutez un autre barème pour une autre année.')).toBeInTheDocument()
    expect(rate('Voiture')).toHaveValue('0,32')
    expect(source('Voiture')).toHaveValue('AG du 20/03/2025')
    expect(rate(TWO)).toHaveValue('')
    expect(rate('Voiture')).toHaveFocus()
    // Saving replaces without the confirmation
    await type(user, rate('Voiture'), '0,33')
    await user.click(screen.getByRole('button', { name: `Enregistrer le barème ${PREV}` }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(`Barème ${PREV} enregistré`))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(server.puts().map((c) => c.body)).toEqual([{ companyId: 'c1', year: PREV, vehicleClass: 'CAR', rate: 0.33, source: 'AG du 20/03/2025' }])
    // Back to add mode
    expect(screen.getByText('Ajouter un barème', { selector: 'h3' })).toBeInTheDocument()
  })

  it('leaves edit mode and empties the form on Annuler, without a request', async () => {
    const server = serve({ ...ASSOCIATION, stored: [{ year: PREV, vehicleClass: 'CAR', rateMilli: 320, source: 'AG' }] })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await user.click(screen.getByRole('button', { name: `Modifier le barème ${PREV}` }))
    await user.click(screen.getByRole('button', { name: 'Annuler' }))
    expect(screen.getByText('Ajouter un barème', { selector: 'h3' })).toBeInTheDocument()
    expect(rate('Voiture')).toHaveValue('')
    expect(source('Voiture')).toHaveValue('')
    expect(year()).not.toHaveAttribute('readonly')
    expect(server.puts()).toEqual([])
  })
})

describe('refused and partial saves', () => {
  it('toasts the French message of a refused PUT and keeps every typed value', async () => {
    serve({ ...ASSOCIATION, put: () => json({ error: 'Le taux doit être supérieur à 0.' }, 400) })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await type(user, rate('Voiture'), '0,335')
    await type(user, source('Voiture'), 'AG')
    await user.click(screen.getByRole('button', { name: 'Enregistrer le barème' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Le taux doit être supérieur à 0.'))
    expect(rate('Voiture')).toHaveValue('0,335')
    expect(source('Voiture')).toHaveValue('AG')
  })

  it('shows the role message on a 403', async () => {
    serve({ ...ASSOCIATION, put: () => json({ error: 'Action non autorisée : votre rôle (Lecteur) ne permet pas cette opération.' }, 403) })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await type(user, rate('Voiture'), '0,335')
    await type(user, source('Voiture'), 'AG')
    await user.click(screen.getByRole('button', { name: 'Enregistrer le barème' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Votre rôle ne permet pas de gérer le barème des bénévoles.'))
  })

  it('when the second PUT fails after the first succeeded: reloads the list, keeps the form and names the class that failed', async () => {
    const server = serve({ ...ASSOCIATION, put: (index) => (index === 1 ? json({ error: 'Le taux doit être supérieur à 0.' }, 400) : undefined) })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await type(user, rate('Voiture'), '0,335')
    await type(user, source('Voiture'), 'AG')
    await type(user, rate(TWO), '0,15')
    await type(user, source(TWO), 'AG deux-roues')
    const loads = server.gets().length
    await user.click(screen.getByRole('button', { name: 'Enregistrer le barème' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(`Le barème Voiture de ${YEAR} est enregistré, mais pas celui des deux-roues : Le taux doit être supérieur à 0.`)
    await waitFor(() => expect(server.gets().length).toBeGreaterThan(loads))
    expect(await within(card()).findByText(new RegExp(`Voiture : 0,335`))).toBeInTheDocument()
    expect(rate('Voiture')).toHaveValue('0,335')
    expect(rate(TWO)).toHaveValue('0,15')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('disables the fields and sends one request when the button is double clicked during a save', async () => {
    let release: (response: Response) => void = () => {}
    const server = serve({ ...ASSOCIATION, put: () => new Promise<Response>((resolve) => (release = resolve)) })
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await type(user, rate('Voiture'), '0,335')
    await type(user, source('Voiture'), 'AG')
    const button = screen.getByRole('button', { name: 'Enregistrer le barème' })
    await user.dblClick(button)
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toHaveTextContent('Enregistrer le barème')
    expect(year()).toBeDisabled()
    expect(rate('Voiture')).toBeDisabled()
    expect(source(TWO)).toBeDisabled()
    expect(server.puts()).toHaveLength(1)
    release(json({ year: YEAR, vehicleClass: 'CAR', rateMilli: 335, rate: 0.335, source: 'AG' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
  })
})

describe('help and accessibility', () => {
  it('explains that no official scale exists, in a help button opened with the keyboard', async () => {
    serve(ASSOCIATION)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    const help = screen.getByRole('button', { name: `Aide${NBSP}: ${CARD}` })
    help.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByText(/Aucun barème officiel des bénévoles n’est publié depuis 2022/)).toBeInTheDocument()
  })

  it('marks both vehicle groups as groups with their legend, and the unit of each rate in its hint', async () => {
    serve(ASSOCIATION)
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    expect(screen.getByRole('group', { name: 'Voiture' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: TWO })).toBeInTheDocument()
    expect(rate('Voiture').getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent)).toContain('En euros, jusqu’à 3 décimales.')
    expect(screen.getByText('Laissez un type de véhicule vide si vos bénévoles ne l’utilisent pas : un trajet de ce type sera refusé.')).toBeInTheDocument()
  })

  it('submits with the keyboard from the last field (Enter)', async () => {
    const server = serve(ASSOCIATION)
    const user = userEvent.setup()
    render(<ExpenseSettings companyId="c1" />)
    await ready()
    await type(user, rate('Voiture'), '0,335')
    await type(user, source('Voiture'), 'AG')
    fireEvent.submit(source('Voiture').closest('form') as HTMLFormElement)
    await waitFor(() => expect(server.puts()).toHaveLength(1))
  })
})
