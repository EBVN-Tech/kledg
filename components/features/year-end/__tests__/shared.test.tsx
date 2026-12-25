/**
 * The JSON calls of the screens (KL-261): which French message they give when
 * a call fails. The API's own refusal wins; a server that cannot be reached
 * gives the fallback of the screen, whatever the browser calls it.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

import { sendJson, useJson } from '../shared'

const URL = '/api/things'
const FALLBACK = 'Réessayez dans un instant.'
const REFUSAL = 'Cet exercice est clôturé.'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
/** What `fetch` does without a server: it rejects, in the words of the browser. */
const unreachable = (wording: string) => Promise.reject(new TypeError(wording))

function stubFetch(...answers: Array<() => Promise<Response>>) {
  const fetchMock = vi.fn()
  for (const answer of answers) fetchMock.mockImplementationOnce(answer)
  vi.stubGlobal('fetch', fetchMock)
}

afterEach(() => vi.unstubAllGlobals())

describe('useJson', () => {
  it.each(['Failed to fetch', 'Load failed'])('gives the fallback of the screen when fetch rejects with "%s"', async (wording) => {
    stubFetch(() => unreachable(wording))

    const { result } = renderHook(() => useJson(URL, FALLBACK))

    await waitFor(() => expect(result.current.error).toBe(FALLBACK))
    expect(result.current.data).toBeNull()
  })

  it('drops the error and gives the data once a reload reaches the server', async () => {
    stubFetch(
      () => unreachable('Failed to fetch'),
      async () => json({ total: 3 }),
    )
    const { result } = renderHook(() => useJson(URL, FALLBACK))
    await waitFor(() => expect(result.current.error).toBe(FALLBACK))

    act(() => result.current.reload())

    await waitFor(() => expect(result.current.data).toEqual({ total: 3 }))
    expect(result.current.error).toBeNull()
  })

  it('keeps the French message of a refusal of the API', async () => {
    stubFetch(async () => json({ error: REFUSAL }, 409))

    const { result } = renderHook(() => useJson(URL, FALLBACK))

    await waitFor(() => expect(result.current.error).toBe(REFUSAL))
  })
})

describe('sendJson', () => {
  const send = () => sendJson(URL, 'POST', { total: 3 }, FALLBACK)

  it.each(['Failed to fetch', 'Load failed'])('rejects with the fallback of the screen when fetch rejects with "%s"', async (wording) => {
    stubFetch(() => unreachable(wording))

    await expect(send()).rejects.toMatchObject({ message: FALLBACK })
  })

  it('keeps the French message of a refusal of the API', async () => {
    stubFetch(async () => json({ error: REFUSAL }, 409))

    await expect(send()).rejects.toMatchObject({ message: REFUSAL })
  })

  // The write succeeded: « not saved » would be wrong
  it('does not report an unreadable answer to a successful write as an unreachable server', async () => {
    stubFetch(async () => new Response('<html></html>', { status: 200 }))

    await expect(send()).rejects.toMatchObject({ name: 'SyntaxError' })
  })
})
