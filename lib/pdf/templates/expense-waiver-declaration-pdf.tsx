import React from 'react'
import { Document, Page, Text } from '@react-pdf/renderer'

export interface ExpenseWaiverDeclaration {
  associationName: string
  volunteerName: string
  reportNumber: string
  periodStart: string
  periodEnd: string
  totalCents: number
  amountCents: number
}

export function ExpenseWaiverDeclarationPDF(_props: ExpenseWaiverDeclaration) {
  return (
    <Document>
      <Page>
        <Text>stub</Text>
      </Page>
    </Document>
  )
}
