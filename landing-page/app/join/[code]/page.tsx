import JoinAgentClient from './JoinAgentClient'

export function generateStaticParams() {
  // Placeholder HTML; Amplify rewrites /join/<code>/ onto this page.
  return [{ code: '_' }]
}

export default function JoinAgentPage() {
  return <JoinAgentClient />
}
