import Link from 'next/link'
import { ExternalLink } from 'lucide-react'

import { formatCentsFr } from '@/lib/utils/money'
import { volunteerClassName } from '@/lib/expense-reports/volunteer-mileage-rate-rules'
import { ratePerKm, type VolunteerTripView } from './volunteer-trip'

/**
 * The sentence under a trip of a volunteer: the rate, the amount, or the
 * refusal of a year without a rate (UX spec of KL-137). No `aria-live`: it
 * changes as the distance is typed. The refusal says the year and the vehicle
 * in words, colour never carries it alone, and its link opens the settings in
 * a new tab so nothing typed is lost.
 */
export function VolunteerTripOutcome({ view, companyId }: { view: VolunteerTripView; companyId: string }) {
  return (
    <p className="text-muted-foreground min-w-0 text-xs break-words" data-testid="line-outcome">
      <Sentence view={view} companyId={companyId} />
    </p>
  )
}

function Sentence({ view, companyId }: { view: VolunteerTripView; companyId: string }) {
  switch (view.kind) {
    case 'computing':
      return 'Indemnité en cours de calcul…'
    case 'uncomputed':
      return 'Indemnité non calculée.'
    case 'rate':
      return `Barème des bénévoles ${view.year}, ${volunteerClassName(view.vehicleClass)}\u00a0: ${ratePerKm(view.rateMilli)} (source\u00a0: ${view.source}).`
    case 'amount':
      return `Indemnité ${formatCentsFr(view.cents)}, ${view.distanceKm} km × ${ratePerKm(view.rateMilli)} (barème des bénévoles ${view.year}, ${volunteerClassName(view.vehicleClass)}, source\u00a0: ${view.source})`
    case 'refused':
      return (
        <>
          <span className="text-destructive">{view.message}</span>
          <Link href={`/${companyId}/expense-reports/settings`} target="_blank" rel="noopener" className="mt-1 flex w-fit items-center gap-1 underline underline-offset-2">
            Saisir le barème
            <span className="sr-only">, s’ouvre dans un nouvel onglet</span>
            <ExternalLink className="size-3" aria-hidden />
          </Link>
        </>
      )
  }
}
