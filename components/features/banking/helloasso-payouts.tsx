'use client'

export interface HelloAssoPayoutsProps {
  companyId: string
  /** False once the connection was disconnected: its payouts still have to be settled. */
  connected: boolean
  /** The account of the HelloAsso account, named in the texts. */
  ledgerAccountCode: string
  /** The list is read again each time this changes. */
  reloadOn: unknown
}

export function HelloAssoPayouts(props: HelloAssoPayoutsProps) {
  return props.connected ? null : null
}
