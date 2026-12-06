'use client'

import AppShell from './_shell'
import GoogleSigninGate from '@/components/google-signin-gate'

// The private build never ships to the browser as ciphertext anymore: the
// cipher key lives server-side (xrsecrets.XR_PAYLOAD_KEY, shared with
// build_private.py) and /api/shell decrypts and serves the app HTML. The
// client bundle holds no key and no payload — source protection moved to the
// server where it can actually hold.
//
// The shell is the shared one from _shell.tsx — the same component /c/[id]
// renders — so the app's postMessage bridge (xr-hello / xr-chat-nav) has a
// listener on the home page too: sidebar switches, a first message in a new
// chat, and Home all rewrite the address bar here exactly like they do under
// /c/<id>. (This page used to mount a bridge-less shell and the URL silently
// never moved off "/" — a new chat stayed on https://…/ forever.)
export default function Home() {
  return <GoogleSigninGate><AppShell /></GoogleSigninGate>
}
