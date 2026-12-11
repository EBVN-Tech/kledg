import { PCG_ACCOUNTS, isOptionalPcgAccount, type PCGAccount } from '@/lib/accounting/pcg-data'

export const ANC_2018_06_ACCOUNTS: readonly { code: string; label: string; source: string }[] = []

export function chartAccountsFor(_legalType: string | null | undefined): PCGAccount[] {
  return PCG_ACCOUNTS
}

export function isOptionalChartAccount(code: string, _legalType: string | null | undefined): boolean {
  return isOptionalPcgAccount(code)
}
