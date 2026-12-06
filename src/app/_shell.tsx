'use client'

import { useEffect, useRef } from 'react'

// Shared app shell for / and /c/[chatId]: fetches the decrypted private build
// (the cipher key never leaves the server) into a same-origin iframe and
// bridges the iframe with the address bar — chat.z.ai-style per-chat URLs:
//   iframe -> shell : xr-hello (boot) · xr-chat-nav {id} (open chat changed)
//                     · xr-chat-url-req (share button wants the real origin)
//   shell  -> iframe: xr-chat-open {id} (deep link / back button)
//                     · xr-chat-url {origin} · xr-chat-home (back to home)
// The sidebar list inside the app carries no ids, so the payload patch stamps
// data-xr-id on each item and opens chats by clicking its own UI.
function AppShell({ initialChat = '' }: { initialChat?: string }) {
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const f = frame.current
    if (!f) return
    let dead = false
    const load = async () => {
      for (let attempt = 0; attempt < 2 && !dead; attempt++) {
        try {
          const res = await fetch('/api/shell', { cache: 'no-store' })
          if (!res.ok) throw new Error('shell HTTP ' + res.status)
          const html = await res.text()
          if (!html.includes('XR-Code')) throw new Error('shell sanity failed')
          f.srcdoc = html
          return
        } catch {
          if (attempt < 1) await new Promise(r => setTimeout(r, 1500))
        }
      }
    }
    load()

    const chatFromUrl = () => {
      const m = window.location.pathname.match(/^\/c\/([A-Za-z0-9_-]{1,80})\/?$/)
      return m ? m[1] : ''
    }
    const post = (msg: Record<string, unknown>) => {
      // the app frame is srcdoc: some embedders (headless chromium, sandboxed
      // hosts) give it an opaque origin, where a concrete targetOrigin drops
      // silently - probe the frame's origin, fall back to '*'
      try {
        let target = '*'
        try {
          const o = f.contentWindow?.location.origin
          if (o && o !== 'null') target = o
        } catch { /* cross-origin frame - keep '*' */ }
        f.contentWindow?.postMessage(msg, target)
      } catch { /* frame navigating */ }
    }
    const onMessage = (ev: MessageEvent) => {
      // sender pin is the load-bearing check; 'null' covers opaque-origin
      // srcdoc embeds (headless chromium) where the app cannot inherit ours
      if (ev.source !== f.contentWindow) return
      if (ev.origin !== window.location.origin && ev.origin !== 'null') return
      const d = ev.data as { type?: string; id?: unknown } | null
      if (!d || typeof d.type !== 'string') return
      if (d.type === 'xr-hello') {
        const id = chatFromUrl() || initialChat
        if (id) post({ type: 'xr-chat-open', id })
        post({ type: 'xr-chat-url', origin: window.location.origin })
      } else if (d.type === 'xr-chat-nav') {
        // the open chat changed — /c/<id>, or "/" for the home canvas
        const id = typeof d.id === 'string' && d.id ? d.id : ''
        const path = id ? `/c/${encodeURIComponent(id)}` : '/'
        if (window.location.pathname !== path) {
          try { window.history.pushState(null, '', path) } catch { /* sandboxed */ }
        }
      } else if (d.type === 'xr-chat-url-req') {
        post({ type: 'xr-chat-url', origin: window.location.origin })
      }
    }
    const onPop = () => {
      // back/forward: walk the chat like chat.z.ai does
      const id = chatFromUrl()
      if (id) post({ type: 'xr-chat-open', id })
      else post({ type: 'xr-chat-home' })
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('popstate', onPop)
    return () => {
      dead = true
      window.removeEventListener('message', onMessage)
      window.removeEventListener('popstate', onPop)
    }
  }, [initialChat])

  return (
    <main style={{ position: 'fixed', inset: 0, background: '#000' }}>
      <iframe
        ref={frame}
        title="XR-Code"
        allow="clipboard-read; clipboard-write"
        style={{ width: '100%', height: '100%', border: '0', background: '#000', display: 'block' }}
      />
    </main>
  )
}

export default AppShell
