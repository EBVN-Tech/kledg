'use client'

import { useCallback, useEffect, useState } from 'react'

import { logger } from '@/lib/logger'

export interface CompanyLegalType {
  /** True once the company answered: a page waits for it before choosing its layout. */
  settled: boolean
  /** True when the request failed: the page says so (no guessing a layout) and offers `retry`. */
  failed: boolean
  /** The legal form of the company; null until settled, or when the company has none (the company layout then applies). */
  legalType: string | null
  /** Replays the request. */
  retry: () => void
}

type Outcome = { companyId: string; attempt: number; ok: true; legalType: string | null } | { companyId: string; attempt: number; ok: false }

/**
 * The legal form of the current company, for pages that present an
 * association differently from a company (statement models, wording). A
 * failed request is reported, never turned into the company layout: that
 * would show an association the wrong statement model without telling it.
 */
export function useCompanyLegalType(companyId: string | undefined): CompanyLegalType {
  const [attempt, setAttempt] = useState(0)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    if (!companyId) return
    let cancelled = false
    async function load() {
      let result: Outcome = { companyId: companyId as string, attempt, ok: false }
      try {
        const response = await fetch(`/api/companies/${companyId}`)
        if (response.ok) {
          const company: { legalType?: string | null } = await response.json()
          result = { companyId: companyId as string, attempt, ok: true, legalType: company.legalType ?? null }
        } else {
          logger.error('Error loading the legal type of the company:', response.status)
        }
      } catch (error) {
        logger.error('Error loading the legal type of the company:', error)
      }
      if (!cancelled) setOutcome(result)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [companyId, attempt])

  const current = outcome !== null && outcome.companyId === companyId && outcome.attempt === attempt ? outcome : null
  return {
    settled: current?.ok === true,
    failed: current?.ok === false,
    legalType: current?.ok === true ? current.legalType : null,
    retry,
  }
}
