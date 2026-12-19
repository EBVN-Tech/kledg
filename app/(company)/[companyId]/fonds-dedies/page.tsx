'use client'

import { useParams } from 'next/navigation'
import { DedicatedFundsPage } from '@/components/features/dedicated-funds/dedicated-funds-page'

export default function CompanyDedicatedFundsPage() {
  const params = useParams()
  return <DedicatedFundsPage companyId={params.companyId as string} />
}
