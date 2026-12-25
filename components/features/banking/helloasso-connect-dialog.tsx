'use client'

export interface HelloAssoConnectDialogProps {
  companyId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onConnected: () => void
  /** HelloAsso was connected before: a type left without an account keeps its rule. */
  connectedBefore?: boolean
}

export function HelloAssoConnectDialog(props: HelloAssoConnectDialogProps) {
  return props.open ? <div /> : null
}
