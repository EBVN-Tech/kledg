import { countryName } from '@/lib/foreign-resources/countries'
import { NATURE_LABELS } from '@/lib/foreign-resources/kinds'
import type { StatementResource } from '@/lib/foreign-resources/statement'
import { formatIsoDateFr } from '@/lib/utils/date'
import { formatCentsFr } from '@/lib/utils/money'

export function dateText(resource: Pick<StatementResource, 'date' | 'periodEnd'>): string {
  const from = formatIsoDateFr(resource.date)
  return resource.periodEnd ? `Du ${from} au ${formatIsoDateFr(resource.periodEnd)}` : from
}

/** Nature, State, date and amount: what tells a resource from another in an action or a confirmation. */
export function resourceName(resource: StatementResource): string {
  return [NATURE_LABELS[resource.nature], countryName(resource.country), dateText(resource), formatCentsFr(resource.amountCents)].join(', ')
}
