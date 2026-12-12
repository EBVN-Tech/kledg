'use client'

import { useEffect, useState } from 'react'

import { logger } from '@/lib/logger'

export interface CompanyLegalType {
  /** False until the company answered (or failed to): a page waits for it before choosing its layout. */
  settled: boolean
  /** The legal form of the company; null when unknown or when the request failed (the company layout then applies). */
  legalType: string | null
}

/**
 * The legal form of the current company, for pages that present an
 * association differently from a company (statement models, wording).
 */
export function useCompanyLegalType(companyId: string | undefined): CompanyLegalType {
  const [state, setState] = useState<{ companyId: string; legalType: string | null } | null>(null)

  useEffect(() => {
    if (!companyId) return
    let cancelled = false
    async function load() {
      let legalType: string | null = null
      try {
        const response = await fetch(`/api/companies/${companyId}`)
        if (response.ok) {
          const company: { legalType?: string | null } = await response.json()
          legalType = company.legalType ?? null
        }
      } catch (error) {
        logger.error('Error loading the legal type of the company:', error)
      }
      if (!cancelled && companyId) setState({ companyId, legalType })
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [companyId])

  const settled = state !== null && state.companyId === companyId
  return { settled, legalType: settled ? state.legalType : null }
}
