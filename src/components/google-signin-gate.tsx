'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { getApps, initializeApp } from 'firebase/app'
import { GoogleAuthProvider, getAuth, getRedirectResult, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth'

// Firebase web configuration identifies a public browser app, not an Admin key.
const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || 'xr-code-b0245.firebaseapp.com',
  projectId: 'xr-code-b0245',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
}
function authClient() {
  if (!config.apiKey || !config.appId) throw new Error('Firebase web configuration is missing')
  const app = getApps().find(a => a.name === 'xr-web') || initializeApp(config, 'xr-web')
  return getAuth(app)
}
export default function GoogleSigninGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'checking' | 'signedOut' | 'about' | 'ready'>('checking')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  useEffect(() => {
    let active = true
    // visitor mode (About-page browsing without an account) persists for the
    // tab session — reloads keep it until the user signs in
    try { if (sessionStorage.getItem('xr-visitor-mode') === '1') { setStatus('about'); announceVisitor(); } } catch { /* private mode */ }
    fetch('/api/google-session', { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error(); return r.json() })
      .then(data => {
        if (!active) return
        setEmail(data.email || '')
        if (data.authenticated) { try { sessionStorage.removeItem('xr-visitor-mode') } catch { /* private mode */ } ; setStatus('ready') }
        else if (sessionStorage.getItem('xr-visitor-mode') !== '1') setStatus('signedOut')
      })
      .catch(() => { if (active) { setError('Unable to check your session. Please try again.'); setStatus('signedOut') } })
    return () => { active = false }
  }, [])
  function announceVisitor() {
    // tell the app iframe it runs in visitor mode — About-page browsing only,
    // every engine call needs a signed-in Google account
    let tries = 0
    const t = setInterval(() => {
      const frame = document.querySelector<HTMLIFrameElement>('iframe[title="XR-Code"]')
      if (frame?.contentWindow) { frame.contentWindow.postMessage({ type: 'xr-signin-required', locked: true }, window.location.origin) }
      if (frame?.contentWindow || ++tries > 40) clearInterval(t)
    }, 250)
  }
  function openAbout() {
    // guest mode is gone: someone who can't login gets the About page only
    try { sessionStorage.setItem('xr-visitor-mode', '1') } catch { /* private mode */ }
    setStatus('about'); announceVisitor()
  }
  async function login() {
    setBusy(true); setError('')
    try {
      const auth = authClient()
      const credential = await signInWithPopup(auth, new GoogleAuthProvider())
      const idToken = await credential.user.getIdToken(true)
      const res = await fetch('/api/google-session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) })
      if (!res.ok) throw new Error('Could not create a secure session')
      const wasVisitor = (() => { try { return sessionStorage.getItem('xr-visitor-mode') === '1' } catch { return false } })()
      try { sessionStorage.removeItem('xr-visitor-mode') } catch { /* private mode */ }
      setEmail(credential.user.email || '')
      setStatus('ready')
      if (wasVisitor) window.location.reload() // clean boot so the app starts as a member
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Google sign-in failed. Please try again.')
    } finally { setBusy(false) }
  }
  async function logout() {
    setBusy(true); setError('')
    try {
      const res = await fetch('/api/google-session', { method: 'DELETE' })
      if (!res.ok) throw new Error('Could not sign out')
      await signOut(authClient()); setEmail(''); setStatus('signedOut')
    } catch { setError('Could not sign out. Please try again.') }
    finally { setBusy(false) }
  }
  useEffect(() => {
    function handleSignOut(event: MessageEvent) {
      const frame = document.querySelector<HTMLIFrameElement>('iframe[title="XR-Code"]')
      if ((event.origin !== window.location.origin && event.origin !== 'null') || !frame || event.source !== frame.contentWindow || event.data?.type !== 'xr-google-signout' || busy) return
      void logout()
    }
    window.addEventListener('message', handleSignOut)
    return () => window.removeEventListener('message', handleSignOut)
  }, [busy])
  // visitor mode asks for the lock screen back — the payload posts this from
  // the Sign in button in its banner (and on any engine 401 while browsing)
  useEffect(() => {
    function handleOpenSignin(event: MessageEvent) {
      if ((event.origin !== window.location.origin && event.origin !== 'null') || event.data?.type !== 'xr-open-signin') return
      setStatus(s => (s === 'ready' ? s : 'signedOut'))
    }
    window.addEventListener('message', handleOpenSignin)
    return () => window.removeEventListener('message', handleOpenSignin)
  }, [])
  // Google Drive bridge — the app asks (postMessage), the gate runs the scoped
  // popup (drive.file: XR-Code can only ever touch files IT created), captures
  // the access token and hands it back. Opt-in from Settings → Chat storage.
  // NOTE: 'prompt' is a RESERVED custom parameter for GoogleAuthProvider —
  // setting it made signInWithPopup throw auth/invalid-argument on EVERY call
  // (the original "connect not working" bug). Requesting the scope alone is
  // enough; Google returns a fresh access token on every popup run.
  function sendDriveToken(token: string | null, error?: string) {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="XR-Code"]')
    // srcdoc embeds can report an opaque origin ('null') where a concrete
    // targetOrigin drops silently - probe the frame, fall back to '*'
    let target = '*'
    try {
      const o = frame?.contentWindow?.location.origin
      if (o && o !== 'null') target = o
    } catch { /* cross-origin frame - keep '*' */ }
    frame?.contentWindow?.postMessage({ type: 'xr-drive-token', token, error: error || null }, target)
  }
  async function connectDrive() {
    const provider = new GoogleAuthProvider()
    provider.addScope('https://www.googleapis.com/auth/drive.file')
    try {
      const cred = await signInWithPopup(authClient(), provider)
      sendDriveToken(GoogleAuthProvider.credentialFromResult(cred)?.accessToken || null)
    } catch (e) {
      const code = (e as { code?: string })?.code || ''
      if (code === 'auth/popup-blocked' || code === 'auth/popup-redirect-required' || code === 'auth/operation-not-supported-in-this-environment') {
        // browser ate the popup — finish with a full-page redirect instead;
        // getRedirectResult() below completes the flow when Google bounces back
        try {
          sessionStorage.setItem('xr-drive-pending', '1')
          await signInWithRedirect(authClient(), provider)
          return // page navigates away
        } catch (e2) {
          sendDriveToken(null, (e2 as Error)?.message || 'redirect failed')
          return
        }
      }
      sendDriveToken(null, code || (e as Error)?.message || 'popup failed')
    }
  }
  useEffect(() => {
    function handleDrive(event: MessageEvent) {
      const frame = document.querySelector<HTMLIFrameElement>('iframe[title="XR-Code"]')
      // sender pin + origin: 'null' covers opaque-origin srcdoc embeds
      // (headless chromium) where the app frame cannot inherit our origin
      if (!frame || event.source !== frame.contentWindow) return
      if (event.origin !== window.location.origin && event.origin !== 'null') return
      if (event.data?.type !== 'xr-drive-connect') return
      void connectDrive()
    }
    window.addEventListener('message', handleDrive)
    return () => window.removeEventListener('message', handleDrive)
  }, [])
  // redirect-return: Google bounced back after a popup-blocked fallback —
  // harvest the Drive token and hand it to the app frame. A host without the
  // Firebase web env must degrade to plain signed-out, never unmount the app.
  useEffect(() => {
    let auth
    try { auth = authClient() } catch { return }
    getRedirectResult(auth)
      .then((cred) => {
        if (!cred || sessionStorage.getItem('xr-drive-pending') !== '1') return
        const token = GoogleAuthProvider.credentialFromResult(cred)?.accessToken || null
        sessionStorage.removeItem('xr-drive-pending')
        sendDriveToken(token)
      })
      .catch((e) => {
        if (sessionStorage.getItem('xr-drive-pending') !== '1') return
        sessionStorage.removeItem('xr-drive-pending')
        sendDriveToken(null, (e as Error)?.message || 'redirect failed')
      })
  }, [])
  if (status === 'ready') return <>{children}</>
  if (status === 'about') {
    // visitor mode — the app is browsable (About page) but locked down inside;
    // the payload shows a sign-in banner and posts xr-open-signin to get back here
    return <>{children}</>
  }
  return <>
    <div aria-hidden="true" style={{pointerEvents:'none'}}>{children}</div>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&amp;family=Inter:wght@400;500;600;700&amp;display=swap" />
    <style>{"@property --gp{syntax:'<angle>';inherits:false;initial-value:0deg}@keyframes gp-spin{to{--gp:360deg}}@keyframes stIn{from{opacity:0;transform:translateY(20px) scale(.95)}to{opacity:1;transform:none}}\n.ds-lock{--panel-2:rgba(255,255,255,.075);--panel:rgba(255,255,255,.042);--line:rgba(255,255,255,.11);--line-soft:rgba(255,255,255,.065);--text:#fafafa;--muted:#8a8a8a;--accent:#fafafa;--accent-2:#b6b6b6;--accent-ink:#050505;--glow:rgba(255,255,255,.24);--font-head:Space Grotesk,Inter,system-ui,sans-serif;--spring:cubic-bezier(.34,1.45,.5,1);--ease:cubic-bezier(.22,.61,.21,1);font-family:Inter,system-ui,sans-serif;box-sizing:border-box}.ds-lock *{box-sizing:border-box}\n.ds-lock{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.82);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}\n.ds-lock[hidden]{display:none}\n:root[data-theme=\"light\"] .ds-lock{background:rgba(248,248,248,.86)}\n.ds-card{\n  width:min(430px,92vw);background:var(--panel-2);border:1px solid var(--line);border-radius:24px;padding:36px 32px;text-align:center;box-shadow:0 30px 90px rgba(0,0,0,.55);\n  position:relative;animation:stIn .5s var(--spring) backwards;\n}\n.ds-card::before{\n  content:\"\";position:absolute;inset:-2px;border-radius:26px;padding:2px;z-index:0;\n  background:conic-gradient(from var(--gp),\n    rgba(255,255,255,0) 0turn .62turn,\n    var(--accent-2) .8turn, var(--text) .92turn, var(--accent-2) .97turn,\n    rgba(255,255,255,0) 1turn);\n  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);\n  -webkit-mask-composite:xor;mask-composite:exclude;\n  animation:gp-spin 6s linear infinite;\n  pointer-events:none;\n}\n.ds-card > *{position:relative;z-index:1}\n.ds-logo{height:58px;width:58px;margin:0 auto 16px;border-radius:16px;overflow:hidden;animation:ds-breathe 5s ease-in-out infinite}\n.ds-logo .logo-img{width:100%;height:100%;object-fit:cover;display:block}\n@keyframes ds-breathe{\n  0%,100%{filter:drop-shadow(0 0 8px var(--accent-2)) grayscale(1);transform:scale(1)}\n  50%{filter:drop-shadow(0 0 22px var(--text)) grayscale(1);transform:scale(1.04)}\n}\n.ds-card h2{margin:0 0 8px;font-size:20px;letter-spacing:.01em;color:var(--text);font-family:var(--font-head);font-weight:700}\n.ds-sub{margin:0 0 18px;font-size:12.5px;line-height:1.7;color:var(--muted)}\n.ds-err{margin:0 0 14px;padding:10px 13px;border-radius:11px;border:1px dashed var(--line);background:var(--panel);color:var(--text);font-size:12px;line-height:1.55;animation:err-shake .5s var(--ease) backwards}\n@keyframes err-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}\n.ds-btn{\n  display:inline-flex;align-items:center;gap:9px;background:var(--accent);color:var(--accent-ink);border:none;border-radius:13px;padding:13px 24px;font-size:13.5px;font-weight:600;letter-spacing:.02em;cursor:pointer;font-family:inherit;\n  transition:transform .3s var(--spring),filter .2s,box-shadow .3s;\n  position:relative;overflow:hidden;\n  animation:ds-pulse 3.6s ease-in-out infinite;\n}\n.ds-btn:hover{filter:brightness(1.08);transform:translateY(-2px);box-shadow:0 10px 32px -8px var(--glow)}\n.ds-btn:active{transform:translateY(0) scale(.97)}\n.ds-btn .ic{width:18px;height:18px}\n@keyframes ds-pulse{\n  0%,100%{box-shadow:0 6px 26px -8px rgba(127,127,127,.5)}\n  50%{box-shadow:0 8px 40px -6px var(--glow)}\n}\n.ds-steps{display:flex;align-items:center;justify-content:center;gap:6px;margin:0 0 18px;flex-wrap:wrap}\n.ds-step{display:inline-flex;align-items:center;gap:6px;font-size:10.5px;color:var(--muted);letter-spacing:.02em;background:var(--panel);border:1px solid var(--line-soft);border-radius:999px;padding:5px 11px;white-space:nowrap;transition:border-color .2s,color .2s}\n.ds-step:hover{border-color:var(--accent-2);color:var(--text)}\n.ds-step b:first-child{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;background:var(--accent);color:var(--accent-ink);font-size:9px}\n.ds-step:hover b:first-child{animation:xr-tabpop .4s var(--spring)}\n.ds-arrow{color:var(--muted);font-size:11px;opacity:.7}\n.ds-fine{margin:18px 0 0;font-size:10.5px;color:var(--muted);letter-spacing:.04em;line-height:1.6}\n.ds-guest{display:block;width:100%;margin:12px 0 0;background:transparent;color:var(--text);border:1px solid var(--line);border-radius:13px;padding:12px 24px;font-size:12.5px;font-weight:600;letter-spacing:.02em;cursor:pointer;font-family:inherit;transition:border-color .2s,background .2s,transform .3s var(--spring)}\n.ds-guest:hover{border-color:var(--accent-2);background:var(--panel);transform:translateY(-1px)}\n.ds-guest:active{transform:translateY(0) scale(.98)}\n.ds-guest:disabled{opacity:.5;cursor:default}\n.ds-guest-note{margin:10px 0 0;font-size:10.5px;line-height:1.6;color:var(--muted)}\n\n"}</style>
    <div className="ds-lock"><div className="ds-card">
      <div className="ds-logo"><img className="logo-img" src="data:image/png;base64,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" alt="XR-Code" /></div>
      <h2>Welcome to XR-Code</h2>
      <p className="ds-sub">Sign in with your Google account to access XR-Code AI.<br />Get started with 100 AI messages per day.</p>
      {error && <div className="ds-err" role="alert">{error}</div>}
      <div className="ds-steps"><span className="ds-step"><b>1</b> Sign in with Google</span><span className="ds-arrow">→</span><span className="ds-step"><b>2</b> Start creating</span></div>
      <button className="ds-btn" type="button" onClick={login} disabled={busy || status === 'checking'}><svg className="ic" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.7h11c-.5 2.5-1.9 4.6-4 6v5h6.6c3.9-3.6 6-8.8 6-14.6z"/><path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.6-4.9l-6.6-5c-1.8 1.2-4.2 1.9-7 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.2C9.2 39.5 16.1 44 24 44z"/><path fill="#FBBC05" d="M12.6 27.6a12.1 12.1 0 010-7.2v-5.2H5.8a20 20 0 000 17.6z"/><path fill="#EA4335" d="M24 12c3 0 5.7 1 7.8 3l5.9-5.9A20 20 0 005.8 15.2l6.8 5.2C14.2 15.6 18.7 12 24 12z"/></svg>{status === 'checking' ? 'Checking session…' : busy ? 'Opening Google…' : 'Login with Google'}</button>
      <button className="ds-guest" type="button" onClick={openAbout} disabled={busy || status === 'checking'}>About XR-Code</button>
      <p className="ds-guest-note">Just browsing? Open the About page without an account — chatting, painting and filming need a Google sign-in.</p>
      <p className="ds-fine">Sign in securely with Google — this app never sees your password.</p>
    </div></div>
  </>
}
