import ProjectDetailClient from './ProjectDetailClient'

export function generateStaticParams() {
  // Placeholder HTML; Amplify rewrites /projects/<id>/ onto this page.
  return [{ id: '_' }]
}

export default function ProjectDetailPage() {
  return <ProjectDetailClient />
}
