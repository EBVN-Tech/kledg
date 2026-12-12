import { AlertTriangle } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

/**
 * A statement page cannot choose its model without the legal form: it says so
 * and offers to try again, rather than showing the company statement to an association.
 */
export function LegalTypeAlert({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>Forme juridique indisponible</AlertTitle>
      <AlertDescription>
        <p>La forme juridique n&apos;a pas pu être chargée&nbsp;: l&apos;état ne peut pas être présenté sans elle.</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          Réessayer
        </Button>
      </AlertDescription>
    </Alert>
  )
}
