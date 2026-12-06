import 'server-only';
import crypto from 'crypto';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { policyId } from './daily-message-policy.mjs';
import { XR_SECRETS } from './xrsecrets';

// Set the service account JSON as a sensitive server-only Vercel environment
// variable. Never commit its private key and never send it to the browser.
function firebaseApp() {
  const existing = getApps().find(app => app.name === 'xr-firebase');
  if (existing) return existing;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not configured');
  const credential = JSON.parse(raw);
  if (credential.project_id !== 'xr-code-b0245') throw new Error('Firebase project mismatch');
  return initializeApp({ credential: cert(credential), projectId: 'xr-code-b0245' }, 'xr-firebase');
}
export function firebaseAuth() { return getAuth(firebaseApp()); }
export function firebaseDb() { return getFirestore(firebaseApp()); }
// true when credentials exist — callers use it to fail-open (skip quota)
// instead of 503-ing every request when only the env var is missing.
export function firebaseConfigured() {
  try { return !!JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || ""); }
  catch { return false; }
}

// ---- relay stamp: Vercel's verification, carried to firebase-less hosts ----
// The mirror space has no FIREBASE_SERVICE_ACCOUNT_JSON, so firebaseAuth()
// threw on EVERY relayed chat there → verifiedGoogleSession returned null →
// 401 → prod answered from its weakest lanes ("models are down"). Vercel
// DOES verify every session fully (firebase + email policy both live there),
// so it mints a short-lived HMAC stamp over the verified user and relays it;
// hosts without admin creds trust the stamp instead of re-verifying with
// Google. Two-minute window, secret is server-only on both sides, and a
// forged header without the secret fails the HMAC check.
type StampUser = { uid: string; email?: string; name?: string | null };
export function mintRelayStamp(u: StampUser): string {
  const body = Buffer.from(
    JSON.stringify({ uid: u.uid, email: u.email || '', name: u.name || '', ts: Date.now() })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', XR_SECRETS.XR_AUTH_SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
export function verifyRelayStamp(stamp: string | null | undefined): StampUser | null {
  if (!stamp) return null;
  const dot = stamp.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = stamp.slice(0, dot), sig = stamp.slice(dot + 1);
  try {
    const expect = crypto.createHmac('sha256', XR_SECRETS.XR_AUTH_SECRET).update(body).digest('base64url');
    if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { uid?: string; email?: string; name?: string; ts?: number };
    if (!p || typeof p.uid !== 'string' || !p.uid || Date.now() - (p.ts || 0) > 120_000) return null;
    return { uid: p.uid, email: p.email || undefined, name: p.name || null };
  } catch { return null; }
}

export async function verifiedGoogleSession(req: Request) {
  // a fresh relay stamp IS the verification — Vercel checked the firebase
  // session and the email policy at mint time, seconds before relaying
  const stamped = verifyRelayStamp(req.headers.get('x-xr-stamp'));
  if (stamped) return stamped;
  const token = (req.headers.get('cookie') || '').split(/;\s*/)
    .find(part => part.startsWith('__Host-xr_google='))?.slice('__Host-xr_google='.length);
  if (!token) return null;
  try {
    const claims = await firebaseAuth().verifySessionCookie(decodeURIComponent(token), true);
    if (claims.firebase?.sign_in_provider !== 'google.com' || !claims.email_verified || !claims.email) return null;
    const policy = await firebaseDb().collection('xrEmailPolicies').doc(policyId(claims.email)).get();
    if (policy.exists && policy.data()?.disabled === true) return null;
    // name rides along for the top-bar status pill (display name from Google)
    return { uid: claims.uid, email: claims.email, name: typeof claims.name === 'string' ? claims.name : null };
  } catch {
    // firebase-less host with a relayed request: the stamp was the only door,
    // and it already failed above — stay closed
    return null;
  }
}
