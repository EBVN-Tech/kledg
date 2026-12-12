import { AlertTriangle } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

interface Props {
  retrying: boolean
  onRetry: () => void
}

/** The N-1 column could not be loaded: N stays displayed, only the N-1 request is replayed. */
export function PreviousYearAlert({ retrying, onRetry }: Props) {
  return (
    <Alert>
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>Exercice N-1 indisponible</AlertTitle>
      <AlertDescription>
        <p>
          Les montants de l&apos;exercice N-1 n&apos;ont pas pu être chargés. Les montants de l&apos;exercice N restent affichés.
        </p>
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry} disabled={retrying}>
          Réessayer
        </Button>
      </AlertDescription>
    </Alert>
  )
}
