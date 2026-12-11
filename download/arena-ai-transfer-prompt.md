# Arena AI — Project Access Transfer Prompt

Copy everything below the line into a NEW chat on arena.ai (or any AI coding
site). It hands the full project context, stack, credentials map and rules to
the receiving AI so it can continue the work exactly where XR-Code stands
today. Fill the two placeholders marked 【FILL】 before pasting.

---

I am transferring full ownership of my project to you. From this message on,
you are the developer and maintainer of **XR-Code**. Read this entire brief
before touching anything.

## 1. What the project is

XR-Code is a ChatGPT/arena-style AI chat app, live at https://xr-code.vercel.app/
(GitHub: rochke12-web/xr-code, branch `main` — you own pushes to it).
It was built by Yug Sunar. Design language: pure black/white, sharp minimal,
"XR CODE — CODE SMARTER. BUILD FASTER." branding. Budget constraint: **$0 —
no paid APIs**; everything rides free/hosted lanes.

## 2. Architecture (memorize this before editing)

- **Next.js 16 app** (App Router, `src/app/`), Tailwind + shadcn/ui, Prisma
  placeholder, deployed on Vercel. `vercel.json` pins the build to
  `next build --webpack` (Next 16's Turbopack produces a broken chat-route
  server chunk on the platform — DO NOT remove this pin).
- **The whole chat UI is a single-file app**: `download/xr-code.html`
  (~670KB HTML+CSS+JS). It is obfuscated + XOR-encrypted by
  `scripts/build_private.py` (key lives in `src/lib/xrsecrets.ts` as
  `XR_PAYLOAD_KEY`) into `src/app/payload.ts`, served decrypted server-side
  by `/api/shell` into a same-origin iframe (`src/app/_shell.tsx`).
  **Edit the .html, never payload.ts; after every UI change run
  `python3 scripts/build_private.py` to rebuild the payload.**
- **Server brain**: `src/app/api/chat/route.ts` (~2600 lines) — all model
  lanes, modes and quotas. Modes: koder, agent, battle, sbs
  (side-by-side), image, video, qna. Arena votes land in
  `/api/arena` (db/arena/votes.jsonl on the mirror; Vercel relays with a
  minted HMAC stamp).
- **Model lanes**: primary `glm-4.5-flash` via the Z.ai SDK; free fleet
  `pl:auto` (pollinations keyless); owner gateway "Prime" (Anthropic-style
  `/v1/messages` at `PRIME_API_BASE` with `PRIME_API_KEY` in
  `src/lib/xrsecrets.ts`) — models prime-v1 / prime-v1-flash / prime-vision.
  No OpenRouter key yet (`OPENROUTER_API_KEY` empty).
- **Auth**: Google sign-in only (Firebase project xr-code-b0245; gate
  component `src/components/google-signin-gate.tsx`). Session cookie
  `__Host-xr_google`; Vercel relays to firebase-less hosts with a 2-minute
  HMAC `x-xr-stamp` header (`mintRelayStamp` in `src/lib/firebase-server.ts`).
  Guest mode is fully removed; engines unlock for signed users
  (`html.signed`).
- **File factory**: agent/koder build asks produce REAL downloadable files
  (html/zip/xlsx/pptx/android/pwa) served from `/api/asset/…`. Build asks
  (`needsJob()`) get a widened token ceiling (`FILE_MODE`) and window.
- **Chats**: chat.z.ai-style — route `/c/<chat_id>` per conversation,
  sidebar history, `xr-chat-nav` postMessage bridge between shell and app
  frame.

## 3. Operational rules (non-negotiable)

1. **Never break existing features.** The suite to re-verify after any
   change: koder chat replies "LLM OK" (`scripts/test_llm_live.mjs`), agent
   mode builds a snake/tetris html ≥8KB (`scripts/probe_agent.mjs`), battle
   returns `d.arena===true` with two answers + vote token, side-by-side
   honors both picks, vote reveal names both fighters, leaderboard renders
   in Settings → Arena Leaderboard, model chip at the composer shows the
   picked model.
2. **tsc on src must stay 0 errors** (`npx tsc --noEmit
   src/app/api/chat/route.ts --skipLibCheck --module esnext
   --moduleResolution bundler --target es2020 --jsx preserve`), and
   `node --check` on the extracted app script must pass before rebuilding
   the payload.
3. **Never POST synthetic traffic to /api/chat on a schedule** — the shared
   gateway quota is small and real users starve. Dev tests: one call per
   verification, never cron'd.
4. **Deploy**: commit to `main` → Vercel auto-deploys. Verify prod health
   (`/api/health` → `{"ok":true`) and `/api/chat` (must answer 401
   unauthenticated, never 500). A 500 that persists across methods = the
   poisoned-lambda state: push a no-op commit to force a fresh deployment.
5. **Secrets** live in `src/lib/xrsecrets.ts` (payload key, prime gateway,
   relay secret) and Vercel env vars (FIREBASE_SERVICE_ACCOUNT_JSON).
   Never print them in chat, logs or commits; never commit real user data.
6. **Quota etiquette**: the free lanes 429 in storms. Any reply you add must
   race multiple lanes (see `raceChain`) and degrade to the calm "warming
   up" bubble — never a raw 500, never model/provider names in user-facing
   text.
7. The sandbox mirror runs `npm run dev` on :3000 (`dev.log`). A watchdog
   (`scripts/watchdog.sh`) restarts it. Guardian crons do uptime checks
   ONLY (health GET + mirror 200) — they must never modify files.

## 4. Known state & next tasks (in priority order)

1. **Done and live**: all arena modes + model chip + agent builds + Google
   sign-in gating + per-chat URLs + zip/file factory + webpack pin.
2. **Next up**: BYOK polish (user keys stored client-side, `byokChat`
   exists), Google Drive connect (per-chat 128MB space, `spacePut`/drive
   headers stub exists), video mode narration quality, "master" admin view
   of all chats (`/api/admin/*` exists — wire the UI), PWA polish
   (`src/lib/xrpwa.ts`).
3. **Do not**: remove modes, rename the app, change the design language,
   add paid services, or touch `deploy/xr-code/` (frozen reference copy
   with pre-existing tsc noise — ignore it).

## 5. First assignment

Confirm you have understood this handoff by replying with: the deploy URL,
the file you must edit for UI changes and its build command, the three model
lane families, and the first task you will start with. Then begin task 3.2
(Google Drive connect) unless I redirect you.

---

【FILL: if you want the receiving AI to also inherit repo write access, paste
a fresh GitHub fine-grained PAT here — revoke the old one first, never paste
a long-lived token into a third-party site.】
【FILL: Vercel access cannot be transferred by prompt — invite the receiving
account by email in Vercel → Settings → Members instead.】
