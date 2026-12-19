'use client'

import * as React from 'react'

import type { VolunteerVehicleClass } from '@/lib/expense-reports/volunteer-mileage-rate-rules'
import { rateKey, type VolunteerRate, type VolunteerRatesState } from './volunteer-trip'

const URL_RATES = '/api/expense-reports/volunteer-mileage-rates'
const TIMEOUT_MS = 15_000

interface RatesResponse {
  years: Array<{ year: number; rates: Array<{ year: number; vehicleClass: VolunteerVehicleClass; rateMilli: number; source: string }> }>
}

function ratesOf(body: RatesResponse): Map<string, VolunteerRate> {
  const rates = new Map<string, VolunteerRate>()
  for (const { rates: yearRates } of body.years) for (const r of yearRates) rates.set(rateKey(r.year, r.vehicleClass), { rateMilli: r.rateMilli, source: r.source })
  return rates
}

async function fetchRates(companyId: string): Promise<Map<string, VolunteerRate>> {
  const response = await fetch(`${URL_RATES}?${new URLSearchParams({ companyId }).toString()}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error(`Rates not loaded (${response.status})`)
  return ratesOf((await response.json()) as RatesResponse)
}

/**
 * The association's volunteer rates for the trips of a volunteer, from one
 * request for every year (GET /api/expense-reports/volunteer-mileage-rates).
 * Nothing is requested unless `enabled`: a salaried claimant, « Moi » and a
 * user who cannot manage never call it (the API answers 403 to them).
 *
 * `refresh` reads them again quietly: what is on screen stays until the answer,
 * and a failed quiet read changes nothing (see useRefreshWhenVisible).
 */
export function useVolunteerRates(companyId: string, enabled: boolean) {
  const [state, setState] = React.useState<VolunteerRatesState>({ status: 'loading' })
  const latest = React.useRef(0)

  const load = React.useCallback(
    (quiet: boolean) => {
      const request = ++latest.current
      fetchRates(companyId).then(
        (rates) => {
          if (request === latest.current) setState({ status: 'ready', rates })
        },
        () => {
          if (request === latest.current && !quiet) setState({ status: 'failed' })
        },
      )
    },
    [companyId],
  )

  React.useEffect(() => {
    if (enabled) load(false)
    return () => {
      latest.current += 1
    }
  }, [enabled, load])

  const retry = React.useCallback(() => {
    setState({ status: 'loading' })
    load(false)
  }, [load])

  const refresh = React.useCallback(() => load(true), [load])

  return { state, retry, refresh }
}

/**
 * While `active` (a trip lacks a rate, so the treasurer may be setting it in
 * another tab or window), calls `refresh` each time this tab shows again or
 * the window gets the focus back.
 */
export function useRefreshWhenVisible(active: boolean, refresh: () => void) {
  React.useEffect(() => {
    if (!active) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [active, refresh])
}
