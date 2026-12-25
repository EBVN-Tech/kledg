/**
 * The API key of an existing HelloAsso connection (UX spec of KL-259): the
 * association and the cutover date are read only, the secret is never shown.
 */

import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))

import { HelloAssoCredentialsDialog } from '../helloasso-credentials-dialog'

/** Testing Library normalises DOM text, not attributes or toast arguments: compare without NBSP. */
const norm = (text: unknown) => String(text ?? '').replace(/[\u202f\u00a0]/g, ' ')

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const stored = () =>
  json(200, {
    provider: 'HELLOASSO',
    type: 'BANKING',
    credentials: { login: 'asso-client', secretKeyMasked: '••••6789', hasSecretKey: true },
    stripeApp: false,
    helloasso: { organizationSlug: 'les-amis-du-parc', cutoverDate: '2026-03-01' },
  })

/** What each route answers; a test replaces the ones it is about. */
const server = {
  credentials: (): Response | Promise<Response> => stored(),
  save: (): Response | Promise<Response> => json(200, { integration: { id: 'int-h' } }),
  sync: (): Response | Promise<Response> => json(200, { success: true, itemsSynced: 4, errors: [] }),
}
const defaults = { ...server }

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === '/api/integrations/int-h/credentials') return server.credentials()
  if (url === '/api/integrations/int-h' && init?.method === 'PUT') return server.save()
  if (url === '/api/integrations/int-h/sync') return server.sync()
  throw new Error(`Unexpected call: ${url}`)
})

const saved = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init?.body)))

beforeEach(() => {
  Object.assign(server, defaults)
  vi.stubGlobal('fetch', fetchMock)
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.warning).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

function renderDialog() {
  const onSaved = vi.fn()
  const onOpenChange = vi.fn()
  const dialog = (open: boolean) => (
    // Like the connections panel, which clears the integration together with `open`
    <HelloAssoCredentialsDialog integrationId={open ? 'int-h' : undefined} open={open} onOpenChange={onOpenChange} onSaved={onSaved} />
  )
  const view = render(dialog(true))
  return { onSaved, onOpenChange, setOpen: (open: boolean) => view.rerender(dialog(open)) }
}

const field = {
  clientId: () => screen.getByRole('textbox', { name: "Identifiant de l'API (clientId)" }),
  clientSecret: () => screen.getByLabelText(/^Secret de l'API \(clientSecret\)/),
}
const save = () => screen.getByRole('button', { name: 'Enregistrer les identifiants' })
/** The stored client id is written after the field appears: typing before that appends to it. */
async function loaded() {
  const input = await screen.findByRole('textbox', { name: "Identifiant de l'API (clientId)" })
  await waitFor(() => expect(input).not.toHaveValue(''))
  return input
}

/**
 * jsdom runs no animation, so a closed dialog leaves at once. Give the dialog a
 * closing animation, as CSS does, so that Radix keeps it until `animationend`.
 */
function animateDialogs() {
  const computedStyle = window.getComputedStyle.bind(window)
  vi.stubGlobal('getComputedStyle', (element: Element, pseudo?: string | null) =>
    Object.defineProperty(computedStyle(element, pseudo), 'animationName', {
      configurable: true,
      get: () => (element.getAttribute('data-state') === 'closed' ? 'exit' : 'enter'),
    }),
  )
  vi.stubGlobal('CSS', { escape: (value: string) => value })
}

function endClosingAnimation() {
  const end = Object.assign(new Event('animationend'), { animationName: 'exit' })
  act(() => void screen.getByRole('dialog').dispatchEvent(end))
}

describe('HelloAssoCredentialsDialog', () => {
  it('shows the association and the cutover date as text, the client id filled and no part of the secret', async () => {
    renderDialog()
    await loaded()

    expect(screen.getByRole('heading', { name: 'Mettre à jour les identifiants HelloAsso' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      "Collez la nouvelle clé API de l'association. Kledg la vérifie auprès de HelloAsso avant de l'enregistrer. Où trouver la clé API",
    )
    expect(screen.getByRole('link', { name: 'Où trouver la clé API' })).toHaveAttribute('target', '_blank')
    expect(screen.getByText('Association').nextElementSibling).toHaveTextContent('les-amis-du-parc')
    expect(screen.getByText('Date de bascule').nextElementSibling).toHaveTextContent('01/03/2026')
    expect(
      screen.getByText("L'association et la date de bascule ne changent pas : les opérations déjà lues en dépendent.", {
        normalizer: (text) => norm(text).trim(),
      }),
    ).toBeInTheDocument()
    // Only the two credentials can be typed
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(field.clientId()).toHaveValue('asso-client')
    expect(field.clientSecret()).toHaveValue('')
    expect(field.clientSecret()).toHaveAccessibleDescription("Laissez vide pour garder le secret actuel. Il n'est jamais réaffiché.")
    expect(screen.getByRole('dialog')).not.toHaveTextContent('6789')
  })

  it('goes through the link, the two fields and the buttons with the keyboard', async () => {
    const user = userEvent.setup()
    renderDialog()
    await loaded()

    screen.getByRole('link', { name: 'Où trouver la clé API' }).focus()
    for (const next of [field.clientId, field.clientSecret, () => screen.getByRole('button', { name: 'Annuler' }), save]) {
      await user.tab()
      expect(next()).toHaveFocus()
    }
  })

  it('accepts an empty secret, saves, syncs and reports the success', async () => {
    const user = userEvent.setup()
    const { onSaved } = renderDialog()
    await loaded()

    await user.clear(field.clientId())
    await user.type(field.clientId(), 'new-client')
    await user.click(save())

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(saved()).toEqual([{ credentials: { clientId: 'new-client', clientSecret: '' } }])
    expect(fetchMock).toHaveBeenLastCalledWith('/api/integrations/int-h/sync', { method: 'POST' })
    expect(norm(vi.mocked(toast.success).mock.calls[0]?.[0])).toBe('Identifiants HelloAsso mis à jour : la synchronisation reprend.')
  })

  it('warns when the sync answers 200 with success false', async () => {
    const user = userEvent.setup()
    server.sync = () => json(200, { success: false, errors: ['HelloAsso est indisponible pour le moment.'] })
    const { onSaved } = renderDialog()
    await loaded()

    await user.type(field.clientSecret(), 'new-secret')
    await user.click(save())

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(saved()).toEqual([{ credentials: { clientId: 'asso-client', clientSecret: 'new-secret' } }])
    expect(norm(vi.mocked(toast.warning).mock.calls[0]?.[0])).toBe(
      'Identifiants HelloAsso mis à jour. La synchronisation a échoué : relancez-la depuis la page des comptes.',
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('refuses an empty client id and focuses it, without saving', async () => {
    const user = userEvent.setup()
    renderDialog()
    await loaded()

    await user.clear(field.clientId())
    await user.click(save())

    await waitFor(() => expect(field.clientId()).toHaveFocus())
    expect(field.clientId()).toHaveAccessibleDescription("Collez l'identifiant de l'API (clientId).")
    expect(saved()).toEqual([])
  })

  it('keeps the dialog open with the HelloAsso refusal in a focused alert', async () => {
    const user = userEvent.setup()
    server.save = () => json(400, { error: "HelloAsso refuse ces identifiants : vérifiez l'identifiant et le secret de l'API." })
    const { onSaved, onOpenChange } = renderDialog()
    await loaded()

    await user.type(field.clientSecret(), 'wrong')
    await user.click(save())

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Les identifiants n'ont pas été modifiés")
    expect(alert).toHaveTextContent("HelloAsso refuse ces identifiants : vérifiez l'identifiant et le secret de l'API.")
    expect(alert).not.toHaveTextContent('Ponto')
    expect(alert).toHaveFocus()
    expect(field.clientSecret()).toHaveValue('wrong')
    expect(onSaved).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('removes the alert when the next submit is stopped by the checks of the browser', async () => {
    const user = userEvent.setup()
    server.save = () => json(400, { error: 'HelloAsso refuse ces identifiants.' })
    renderDialog()
    await loaded()
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent("Les identifiants n'ont pas été modifiés")

    await user.clear(field.clientId())
    await user.click(save())

    await waitFor(() => expect(field.clientId()).toHaveAccessibleDescription("Collez l'identifiant de l'API (clientId)."))
    expect(screen.queryByText("Les identifiants n'ont pas été modifiés")).not.toBeInTheDocument()
  })

  it('keeps the phone from rewriting the client id', async () => {
    renderDialog()

    const clientId = await loaded()
    expect(clientId).toHaveAttribute('autocapitalize', 'none')
    expect(clientId).toHaveAttribute('autocorrect', 'off')
    expect(clientId).toHaveAttribute('spellcheck', 'false')
  })

  it('breaks a long association identifier between words first', async () => {
    renderDialog()
    await loaded()

    const identifier = screen.getByText('les-amis-du-parc')
    expect(identifier).toHaveClass('break-words')
    expect(identifier).not.toHaveClass('break-all')
  })

  it.each([
    ['« Annuler »', 'Annuler'],
    ['a successful save', 'Enregistrer les identifiants'],
  ])('keeps the form and its buttons until the closing animation ends, after %s', async (_case, button) => {
    animateDialogs()
    const user = userEvent.setup()
    const { setOpen, onSaved, onOpenChange } = renderDialog()
    await loaded()

    await user.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(onSaved.mock.calls.length + onOpenChange.mock.calls.length).toBe(1))
    setOpen(false)

    expect(field.clientId()).toHaveValue('asso-client')
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeInTheDocument()
    expect(save()).toBeInTheDocument()
    endClosingAnimation()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it.each([
    ['a gateway page', () => new Response('<html>', { status: 504 })],
    ['an unreachable server', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('says the save did not complete on %s', async (_case, answer) => {
    const user = userEvent.setup()
    server.save = answer
    const { onSaved } = renderDialog()
    await loaded()

    await user.click(save())

    expect(await screen.findByRole('alert')).toHaveTextContent("L'enregistrement n'a pas abouti. Réessayez.")
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('does not close while it saves', async () => {
    const user = userEvent.setup()
    let answer: (response: Response) => void = () => {}
    server.save = () => new Promise<Response>((resolve) => (answer = resolve))
    const { onSaved, onOpenChange } = renderDialog()
    await loaded()

    await user.click(save())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Annuler' })).toBeDisabled())
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Fermer' }))

    expect(onOpenChange).not.toHaveBeenCalled()
    answer(json(200, { integration: { id: 'int-h' } }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  })

  it('shows skeletons and a disabled save while the settings load', () => {
    server.credentials = () => new Promise<Response>(() => {})
    renderDialog()

    expect(screen.getByRole('dialog').querySelector('[data-slot="skeleton"]')).not.toBeNull()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(save()).toBeDisabled()
  })

  it.each([
    ['a failed read', () => json(500, {})],
    ['settings that cannot be read', () => json(200, { credentials: { login: 'asso-client' }, helloasso: null })],
  ])('says the settings are not loaded on %s, and reads them again on demand', async (_case, answer) => {
    const user = userEvent.setup()
    server.credentials = answer
    renderDialog()

    expect(await screen.findByRole('alert')).toHaveTextContent("Les réglages de la connexion n'ont pas pu être chargés.")
    expect(save()).toBeDisabled()

    server.credentials = stored
    await user.click(screen.getByRole('button', { name: 'Réessayer' }))

    expect(await loaded()).toHaveValue('asso-client')
    expect(save()).toBeEnabled()
  })

  it('reads the stored values again at each opening', async () => {
    animateDialogs()
    const user = userEvent.setup()
    const { setOpen, onOpenChange } = renderDialog()
    await loaded()
    await user.type(field.clientSecret(), 'typed then abandoned')
    await user.click(screen.getByRole('button', { name: 'Annuler' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)

    setOpen(false)
    endClosingAnimation()
    server.credentials = () =>
      json(200, { credentials: { login: 'renewed-client' }, helloasso: { organizationSlug: 'les-amis-du-parc', cutoverDate: '2026-03-01' } })
    setOpen(true)

    expect(await loaded()).toHaveValue('renewed-client')
    expect(field.clientSecret()).toHaveValue('')
  })
})
