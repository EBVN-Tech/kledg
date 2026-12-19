/**
 * Declaration by which a volunteer waives the reimbursement of their
 * expenses and leaves them to the association as a gift
 * (lib/expense-reports/waiver-declaration.service.tsx). The treasurer prints
 * it, has it signed and keeps it to support the accounts
 * (BOI-IR-RICI-250-20 §170 to 240). Date and signature are left blank.
 */

import React from 'react'
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { formatIsoDateFr } from '@/lib/utils/date'
import { formatAmount } from '../utils'

export interface ExpenseWaiverDeclaration {
  associationName: string
  volunteerName: string
  reportNumber: string
  /** yyyy-mm-dd */
  periodStart: string
  /** yyyy-mm-dd */
  periodEnd: string
  totalCents: number
  amountCents: number
}

const styles = StyleSheet.create({
  page: { padding: 48, fontSize: 11, fontFamily: 'Helvetica', backgroundColor: '#ffffff', color: '#000' },
  association: { fontSize: 13, fontWeight: 'bold' },
  title: { fontSize: 16, fontWeight: 'bold', marginTop: 24, marginBottom: 20, textAlign: 'center' },
  row: { flexDirection: 'row', borderBottom: '1 solid #d0d0d0', paddingVertical: 4 },
  strong: { flexDirection: 'row', borderBottom: '1 solid #000', paddingVertical: 4, fontWeight: 'bold' },
  label: { flex: 1 },
  value: { width: 200, textAlign: 'right' },
  statement: { marginTop: 24, lineHeight: 1.5 },
  blanks: { flexDirection: 'row', marginTop: 48 },
  blank: { flex: 1 },
})

const money = (cents: number) => `${formatAmount(cents / 100)} €`

export function ExpenseWaiverDeclarationPDF({ associationName, volunteerName, reportNumber, periodStart, periodEnd, totalCents, amountCents }: ExpenseWaiverDeclaration) {
  return (
    <Document title={`Déclaration d’abandon de frais ${reportNumber}`}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.association}>{associationName}</Text>
        <Text style={styles.title}>Déclaration d’abandon de frais par un bénévole</Text>

        <View style={styles.row}>
          <Text style={styles.label}>Bénévole</Text>
          <Text style={styles.value}>{volunteerName}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Note de frais</Text>
          <Text style={styles.value}>{reportNumber}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Période</Text>
          <Text style={styles.value}>
            du {formatIsoDateFr(periodStart)} au {formatIsoDateFr(periodEnd)}
          </Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Total de la note</Text>
          <Text style={styles.value}>{money(totalCents)}</Text>
        </View>
        <View style={styles.strong}>
          <Text style={styles.label}>Montant abandonné</Text>
          <Text style={styles.value}>{money(amountCents)}</Text>
        </View>

        <Text style={styles.statement}>
          Je soussigné(e) {volunteerName}, bénévole de l&apos;association {associationName}, certifie renoncer au remboursement des frais ci-dessus et les laisser à l&apos;association en tant que don.
        </Text>

        <View style={styles.blanks}>
          <Text style={styles.blank}>Date&nbsp;:</Text>
          <Text style={styles.blank}>Signature&nbsp;:</Text>
        </View>
      </Page>
    </Document>
  )
}
