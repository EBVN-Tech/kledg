'use client'

import type { ResourceRowActions } from './resources-table'

export function useResourceActions(): ResourceRowActions & { add: () => void } {
  return { add: () => {}, edit: () => {}, remove: () => {} }
}
