#!/usr/bin/env python3
"""Real Google SERP via headless chromium — the QnA paste's source of truth.

google.com is JS-walled to plain server fetches (they serve an "enable JS"
shell) and datacenter IPs sometimes draw the "unusual traffic" wall, but when
chromium gets through, the render is the EXACT page a human sees. This script
extracts what Google itself chose to show, verbatim, in Google's own order:

  aiov      — the AI Overview block: Google's own answer for the query
              (the text users compare against — shipped first in QnA)
  featured  — featured snippet / answer box, when Google picked one
  items     — organic results: title, snippet, url in Google's ranking order

stdout is ONE json line:
  {"ok":true,"aiov":"...","featured":"...","items":[{name,snippet,url},...]}
Failures (wall, no results, no chromium) print {"ok":false,"error":...} and
exit 0 — the caller falls back. The wall is reported as error:"google wall"
so the caller can cooldown instead of hammering a flagged IP.

Usage: python3 google_serp.py "<query>" [--dump]
"""
import json
import re
import sys
from urllib.parse import quote_plus

EXTRACT_JS = r"""
() => {
  const out = { aiov: "", featured: "", items: [] };
  const root = document.querySelector("#search") || document.querySelector("#rso") || document.querySelector("#main") || document;
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  // ---- AI Overview: Google's own answer block ----
  // find candidates whose text starts with the label, keep the SMALLEST one
  // with real content (tight container, not the whole page)
  let best = null;
  for (const d of document.querySelectorAll("div")) {
    const t = (d.innerText || "").trim();
    if (!t.startsWith("AI Overview") || t.length < 130 || t.length > 4000) continue;
    if (!best || t.length < best.length) best = t;
  }
  if (best) {
    let t = best
      .replace(/^\s*AI Overview\s*/, "")
      .replace(/\[Highlight (start|end)\]/gi, "")
      .replace(/\+\d+\s*(?=[A-Z(]|Wikipedia|britannica|$)/g, "")
      .replace(/\b(Learn more|Show more|Show less|AI Mode replied|Feedback|Export|Copy|Copied|Share|Regenerate|Report a problem|See all|Read more)\b\s*$/gi, "")
      .replace(/\s*\|\s*/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
    // UI chrome that rides along with the answer block (follow-up prompts,
    // knowledge-panel chips, disclaimers) lives AFTER the answer — cut at the earliest one
    const junk = ["Would you like", "Know The Science", "Generate image", "Show all", "· YouTube", "AI Mode replied", "AI responses may include", "For a list of", " - Wikipedia", "The native form"];
    let cutAt = t.length;
    for (const j of junk) {
      const i = t.indexOf(j);
      if (i > 80 && i < cutAt) cutAt = i; // keep at least the first answer sentence
    }
    t = t.slice(0, cutAt).trim();
    // ". . " seams — the answer ended, panel junk follows the doubled period
    const dp = t.search(/\.\s+\./);
    if (dp > 80) t = t.slice(0, dp + 1).trim();
    // citation chips rendered inline between answer sentences ("... 2025. Wikipedia She leads ...")
    t = t.replace(/\.?\s*(Wikipedia|Britannica|YouTube|Google Arts)\s+(?=[A-Z("“])/g, ". ");
    // never ship a space before a period ("sea level . Official" → "sea level. Official")
    t = t.replace(/\s+\./g, ".").replace(/\.\.+/g, ".").trim();
    // trailing chip debris ("... over time. YouTube ·Know The Science") — chips
    // stack, so strip them from the end one at a time until none is left
    const tailChip = /\s*(YouTube|Wikipedia|Britannica|Know The Science|·Know|·|„|”)\s*$/i;
    while (tailChip.test(t)) t = t.replace(tailChip, "").trim();
    t = t.replace(/\s*[·.]\s*$/, m => (m.trim() === "." ? "." : "")).trim();
    out.aiov = t;
  }

  // ---- featured snippet / answer box (classic holders) ----
  const featSels = [
    "div.xpc ul li",
    "div.xpc div.yDINcf",
    "div.xpc",
    "div.IZ6rdc",
    "div[data-attrid='wa:/description']",
    "div.kno-rdesc span",
    "div#mwiki div.BNeawe",
  ];
  for (const sel of featSels) {
    const el = root.querySelector(sel);
    if (!el) continue;
    const t = clean(el.innerText || "");
    if (t.length >= 40) { out.featured = t; break; }
  }

  // ---- organic results, DOM order = Google's order ----
  // 2026 layouts often take h3 out of the anchor — climb ancestors and take
  // the first EXTERNAL link found, decoding google redirect wrappers
  const resolve = (href) => {
    if (!href) return "";
    const m = href.match(/[?&](?:q|uddg|url|u)=([^&]+)/);
    if (m && !/^https?:\/\//.test(m[1])) {
      try {
        const raw = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
        const u = raw.match(/https?:\/\/[^\x00-\x1f\x7f"' ]+/);
        if (u) return u[0];
      } catch (e) {}
      try { return decodeURIComponent(m[1]); } catch (e) { return ""; }
    }
    return m ? m[1] : href;
  };
  const isJunk = (h) =>
    !/^https?:\/\//.test(h) ||
    /^https?:\/\/[^/]*\.?google\.[a-z.]+\/(goto|url|link|imgres)\?/.test(h) ||
    /\.google\.[a-z.]+\/(search|imgres|intl|preferences|settings|accounts|webhp|shell)/.test(h.replace(/[?#].*$/, "")) ||
    /^https?:\/\/[^/]*\.?google\.[a-z.]+\/?$/.test(h.replace(/[?#].*$/, ""));

  const seenUrl = new Set();
  for (const h3 of document.querySelectorAll("h3")) {
    const title = clean(h3.innerText || "");
    if (!title || /^AI Mode/.test(title)) continue; // AI-Overview chrome, not a result
    let href = "";
    let el = h3;
    for (let i = 0; i < 10 && el && !href; i++) {
      el = el.parentElement;
      if (!el) break;
      for (const a of el.querySelectorAll("a[href]")) {
        const r = resolve(a.href || "");
        if (r && !isJunk(r)) { href = r; break; }
      }
    }
    if (href && /support\.google\.com|accounts\.google\.com|google\.[a-z.]+\/websearch/i.test(href)) href = "";
    const key = (href || title).replace(/[?#].*$/, "");
    if (seenUrl.has(key)) continue;
    // snippet: classic holder first, else the longest text block near the title
    let snip = "";
    const cont = h3.closest("[data-sokoban-container], div.g, div.tF2Cxc, div.MjjYud") ||
                 h3.closest("div")?.parentElement || null;
    if (cont) {
      const vw = cont.querySelector(".VwiC3b, .yDINcf, [data-sncf], .wPT6Le");
      if (vw) snip = clean(vw.innerText || "");
      if (!snip || snip === title) {
        let bestTxt = "";
        for (const d of cont.querySelectorAll("div, span, p")) {
          if (d.querySelector("h3")) continue;
          const t = clean(d.innerText || "");
          if (t.length > bestTxt.length && t !== title && !d.querySelector("a h3")) bestTxt = t;
        }
        snip = bestTxt;
      }
    }
    if (snip === title) snip = "";
    snip = snip.replace(/\[Highlight (start|end)\]/gi, "").replace(/\s{2,}/g, " ").replace(/\s*(Read more|…Read more)\s*$/i, "").trim();
    seenUrl.add(key);
    out.items.push({ name: title.slice(0, 300), snippet: snip.slice(0, 600), url: (href || "").slice(0, 500) });
    if (out.items.length >= 8) break;
  }
  return out;
}
"""


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dump = "--dump" in sys.argv
    q = " ".join(args).strip()
    if not q:
        print(json.dumps({"ok": False, "error": "no query"}))
        return
    try:
        from playwright.sync_api import sync_playwright

        url = "https://www.google.com/search?q=" + quote_plus(q) + "&hl=en&gl=us&num=10&pws=0"
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-blink-features=AutomationControlled",
                    "--force-color-profile=srgb",
                ],
            )
            ctx = browser.new_context(
                user_agent=(
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
                ),
                locale="en-US",
                viewport={"width": 1366, "height": 900},
            )
            ctx.add_init_script("Object.defineProperty(navigator,'webdriver',{get:()=>undefined});")
            page = ctx.new_page()
            page.goto(url, timeout=14000, wait_until="domcontentloaded")
            page.wait_for_timeout(1800)  # let the JS paint settle
            body = page.evaluate("() => (document.body ? document.body.innerText : '')")
            if "unusual traffic" in body or body.count("recaptcha") > 0:
                if dump:
                    print("wall hit (unusual traffic)", file=sys.stderr)
                browser.close()
                print(json.dumps({"ok": False, "error": "google wall"}))
                return
            try:
                page.wait_for_selector("#search a h3, #rso a h3, h3", timeout=5000)
            except Exception:
                pass
            page.wait_for_timeout(1200)  # ranker paints results a beat later sometimes
            data = page.evaluate(EXTRACT_JS) or {}
            # thin extraction but the page is real? one settle + re-extract
            if len(data.get("items") or []) < 2 and not data.get("aiov") and not data.get("featured"):
                page.wait_for_timeout(1600)
                data = page.evaluate(EXTRACT_JS) or {}
            browser.close()
            aiov = (data.get("aiov") or "")[:1500]
            featured = (data.get("featured") or "")[:600]
            items = data.get("items") or []
            if dump:
                print(f"aiov={len(aiov)} featured={len(featured)} items={len(items)} "
                      f"body={len(body)}", file=sys.stderr)
            if not aiov and not featured and not items:
                print(json.dumps({"ok": False, "error": "empty serp"}))
                return
            print(json.dumps({"ok": True, "aiov": aiov, "featured": featured, "items": items}))
    except Exception as e:  # noqa: BLE001 — caller only needs the JSON verdict
        print(json.dumps({"ok": False, "error": str(e)[:200]}))


if __name__ == "__main__":
    main()
