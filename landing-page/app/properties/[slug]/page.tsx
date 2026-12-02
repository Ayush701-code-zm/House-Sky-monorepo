import { PROPERTIES } from '@/data/properties'
import PropertyDetailClient from './PropertyDetailClient'

export function generateStaticParams() {
  const slugs = PROPERTIES.map((p) => ({ slug: p.slug }))
  // Catch-all shell for API-only listings rewritten by Amplify.
  return [...slugs, { slug: '_' }]
}

export default function PropertyDetailPage() {
  return <PropertyDetailClient />
}
