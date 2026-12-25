'use client'

export interface HelloAssoCredentialsDialogProps {
  integrationId: string | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

/** Replaces the API key of an existing HelloAsso connection. */
export function HelloAssoCredentialsDialog(props: HelloAssoCredentialsDialogProps) {
  void props
  return null
}
