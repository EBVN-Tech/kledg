/**
 * Which statement model a legal form presents: the PCG one, or the one of
 * règlement ANC 2018-06 (art. 421-1 and 422-1) for an association.
 */

export type StatementModel = 'pcg' | 'anc-2018-06'

export function statementModelOf(legalType: string | null | undefined): StatementModel {
  return legalType === 'ASSOCIATION' ? 'anc-2018-06' : 'pcg'
}
