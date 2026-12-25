'use client'

import { useParams } from 'next/navigation'
import { ForeignResourcesPage } from '@/components/features/foreign-resources/foreign-resources-page'

export default function CompanyForeignResourcesPage() {
  const params = useParams()
  return <ForeignResourcesPage companyId={params.companyId as string} />
}
