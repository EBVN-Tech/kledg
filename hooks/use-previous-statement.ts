'use client'

import { useCallback, useEffect, useState } from 'react'

import { logger } from '@/lib/logger'

export type PreviousStatement<T> =
  /** No previous fiscal year (or not asked for): nothing is requested. */
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  /** `retrying` is true while "Réessayer" replays the request: the error stays shown, its button disabled. */
  | { status: 'error'; retrying: boolean; retry: () => void }

/**
 * The statement of the fiscal year before the one shown (the N-1 column of
 * an association, ANC 2018-06 art. 421-1 and 422-1). `url` is null when
 * there is nothing to load. The status is derived from the url, so the
 * statement of another selection is never reported for the current one.
 * `reloadKey` replays the request with the page's "Actualiser"; `retry`
 * replays this request only.
 */
export function usePreviousStatement<T>(url: string | null, reloadKey = 0): PreviousStatement<T> {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<{ key: string; attempt: number; data: T | null } | null>(null)
  const key = url === null ? null : `${url}|${reloadKey}`
  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    if (key === null || url === null) return
    let cancelled = false
    async function load() {
      let data: T | null = null
      try {
        const response = await fetch(url as string, { cache: 'no-store' })
        if (response.ok) data = (await response.json()) as T
        else logger.error('Error loading the previous fiscal year statement:', response.status)
      } catch (error) {
        logger.error('Error loading the previous fiscal year statement:', error)
      }
      if (!cancelled) setSettled({ key: key as string, attempt, data })
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [key, url, attempt])

  if (key === null) return { status: 'none' }
  if (settled?.key !== key) return { status: 'loading' }
  if (settled.data !== null) return { status: 'ready', data: settled.data }
  return { status: 'error', retrying: settled.attempt !== attempt, retry }
}
