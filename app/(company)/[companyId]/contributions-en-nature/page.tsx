'use client'

import { useParams } from 'next/navigation'
import { VolunteerContributionsPage } from '@/components/features/volunteer-contributions/volunteer-contributions-page'

export default function CompanyVolunteerContributionsPage() {
  const params = useParams()
  return <VolunteerContributionsPage companyId={params.companyId as string} />
}
