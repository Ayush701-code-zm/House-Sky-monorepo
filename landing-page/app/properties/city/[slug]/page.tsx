import { LOCATIONS } from '@/data/locations'
import CityPropertiesClient from './CityPropertiesClient'

function cityToSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const DEFAULT_CITY_NAMES = [
  'Dholera', 'Noida', 'Bhopal', 'Narmadapuram', 'Ahmedabad', 'Delhi NCR',
  'Gurgaon', 'Mumbai', 'Bangalore', 'Hyderabad', 'Pune', 'Indore',
  'Jaipur', 'Lucknow', 'Surat', 'Kolkata', 'Chennai', 'Goa',
  'Chandigarh', 'Ayodhya', 'Thane', 'Navi Mumbai', 'Nagpur', 'Ludhiana', 'Patna',
]

export function generateStaticParams() {
  const fromDefaults = DEFAULT_CITY_NAMES.map((name) => ({ slug: cityToSlug(name) }))
  const fromLocations = LOCATIONS.map((l) => ({ slug: l.slug }))
  const seen = new Set<string>()
  return [...fromDefaults, ...fromLocations, { slug: '_' }].filter((row) => {
    if (seen.has(row.slug)) return false
    seen.add(row.slug)
    return true
  })
}

export default function CityPropertiesPage() {
  return <CityPropertiesClient />
}
