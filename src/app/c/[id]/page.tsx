import GoogleSigninGate from '@/components/google-signin-gate'
import AppShell from '../../_shell'

// chat.z.ai-style per-chat deep link: /c/<chatId> boots XR-Code straight into
// that conversation. The app mirrors the open chat back to the address bar
// (sidebar switches rewrite the URL), so every chat has a stable, shareable
// link. Unknown ids fall through to the home canvas once cloud sync is done.
export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <GoogleSigninGate><AppShell initialChat={id} /></GoogleSigninGate>
}
