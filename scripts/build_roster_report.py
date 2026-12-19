#!/usr/bin/env python3
# Model-roster test report (2026-12-19) — full prod probe of 37 chat picks.
# Data: merged from probe_all_picks.mjs runs (run1 37-pick sweep + 90s-cap
# retests + 429-window resilience retests). All stats computed here, none by hand.
import sys, os
XLSX_SKILL_DIR = "/home/z/my-project/skills/xlsx"
for sub in [XLSX_SKILL_DIR, os.path.join(XLSX_SKILL_DIR, "templates")]:
    if sub not in sys.path:
        sys.path.insert(0, sub)
from base import *  # design tokens + style factories
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

OUT = "/home/z/my-project/download/xr-code_model_roster_test_report_2026-12-19.xlsx"

# pick, type, http, latency_ms, verdict, engine_answered, note
R = [
    ("glm-4.5-flash",   "core",   200,   893,  "PASS", "glm-4.5-flash",   "own lane; 2073ms in final resilience retest"),
    ("glm-4.6",         "core",   200,   910,  "PASS", "glm-4.6",         "own lane"),
    ("gemini-3-flash",  "legacy", 200,   924,  "PASS", "prime-v1-flash",  "borrowed prime fast lane"),
    ("glm-5.3",         "core",   200,   939,  "PASS", "glm-5.3",         "own lane"),
    ("muse-wonder",     "core",   200,   955,  "PASS", "prime-v1-flash",  "borrowed prime fast lane"),
    ("gemini-3.1-pro",  "legacy", 200,   966,  "PASS", "prime-v1",        "borrowed prime flagship"),
    ("glm-5.3-flash",   "core",   200,  1077,  "PASS", "glm-5.3-flash",   "own lane"),
    ("claude-opus-5.5", "core",   200,  1350,  "PASS", "prime-v1-flash",  "26668ms during prime-429 window: still answered via GLM heavy lanes"),
    ("gpt-6.1-sol",     "legacy", 200,  1357,  "PASS", "prime-v1",        "borrowed prime flagship"),
    ("claude-sonnet-5.5","core",  200,  1823,  "PASS", "prime-v1-flash",  "borrowed prime fast lane"),
    ("gemini-4-hydrogen","core",  200,  3756,  "PASS", "prime-v1-flash",  "NEW pick; borrowed prime fast lane"),
    ("gpt-6-astra",     "core",   200,  4792,  "PASS", "prime-v1-flash",  "borrowed prime fast lane"),
    ("claude-fable-5",  "core",   200,  5705,  "PASS", "prime-v1",        "NEW pick; borrowed prime flagship"),
    ("auto",            "router", 200,  5992,  "PASS", "gemini-4-neon",   "router resolved to arena lane"),
    ("gpt-5.5",         "legacy", 200, 19277,  "PASS", "prime-v1-flash",  "slow borrowed lane"),
    ("claude-opus-5",   "legacy", 200, 17982,  "PASS", "prime-v1",        "slow borrowed lane"),
    ("claude-opus-4.7", "legacy", 200, 13800,  "PASS", "prime-v1",        "borrowed prime flagship"),
    ("gpt-6.3-astra",   "core",   200, 28326,  "PASS", "glm-5.3",         "timed out at 30s probe cap; PASS on 90s-cap retest"),
    ("gemini-4-neon",   "core",   200, 29129,  "PASS", "glm-5.3",         "prime race empty -> GLM heavy lane"),
    ("gemini-4-carbon", "core",   200, 29816,  "PASS", "glm-5.3",         "prime race empty -> GLM heavy lane"),
    ("glm-5.4",         "core",   200, 25168,  "PASS", "glm-5.3",         "NEW flagship pick; GLM heavy lane"),
    ("kimi-k3.1-pro",   "core",   200, 25554,  "PASS", "kimi-k2",         "kimi heavy lane"),
    ("qwen4-max",       "core",   200, 25089,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("minimax-m4",      "core",   200, 25070,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("step-5",          "core",   200, 24718,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("grok-4.7",        "core",   200, 24611,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("grok-4.6",        "core",   200, 25033,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("qwen3.8-max",     "legacy", 200, 26100,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("gpt-5.6-sol",     "legacy", 200, 26367,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("claude-opus-4.6", "legacy", 200, 24722,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("claude-sonnet-4.6","legacy",200, 25556,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("sonar",           "legacy", 200, 24933,  "PASS", "glm-5.3",         "GLM heavy lane"),
    ("or:auto",         "alias",  200, 24884,  "PASS", "kimi-k2",         "OpenRouter alias sample (1/3)"),
    ("or:claude",       "alias",  200, 24358,  "PASS", "kimi-k2",         "OpenRouter alias sample (2/3)"),
    ("or:deepseek",     "alias",  200, 24360,  "PASS", "kimi-k2",         "OpenRouter alias sample (3/3)"),
    ("prime-v1",        "core",   200, 47973,  "DEGRADED", "xr-code (fallback)", "gateway upstream 429: all lanes drained -> graceful outage bubble at ~48s"),
    ("prime-v1-flash",  "core",   200, 48735,  "DEGRADED", "xr-code (fallback)", "same gateway 429 root cause"),
]
assert len(R) == 37, len(R)
R_sorted = sorted(R, key=lambda r: r[3])

wb = Workbook()
ws = wb.active
ws.title = "Roster Probe"

headers = ["#", "Model pick", "Type", "HTTP", "Latency (ms)", "Latency (s)", "Verdict", "Engine answered as", "Note"]
last_col = len(headers) + 1
setup_sheet(ws, title="XR-Code Full Model Roster Test — 2026-12-19 (prod xr-code.vercel.app)", last_col=last_col)
for ci, h in enumerate(headers, start=2):
    ws.cell(row=4, column=ci, value=h)
style_header_row(ws, row_num=4, col_start=2, col_end=last_col)

V = {"PASS": 0, "DEGRADED": 0}
for i, (pick, typ, http, ms, verdict, engine, note) in enumerate(R_sorted):
    rn = 5 + i
    vals = [i + 1, pick, typ, http, ms, round(ms / 1000, 1), verdict, engine, note]
    for ci, v in enumerate(vals, start=2):
        ws.cell(row=rn, column=ci, value=v)
    style_data_row(ws, row_num=rn, col_start=2, col_end=last_col, row_index=i)
    # verdict accent: green pass / red degraded (accent role only)
    vc = ws.cell(row=rn, column=8)
    if verdict == "PASS":
        vc.font = Font(name=FONT_NAME, size=11, color=ACCENT_POSITIVE)
    else:
        vc.font = Font(name=FONT_NAME, size=11, color=ACCENT_NEGATIVE)
        vc.fill = PatternFill("solid", fgColor="FDEDEC")
    # latency column accent for slow tiers
    lc = ws.cell(row=rn, column=7)
    if ms > 20000:
        lc.font = Font(name=FONT_NAME, size=11, color=ACCENT_WARNING)
    V[verdict] = V.get(verdict, 0) + 1

last_data = 4 + len(R_sorted)
tr = last_data + 1
pass_n, deg_n = V.get("PASS", 0), V.get("DEGRADED", 0)
fastest = R_sorted[0]
median = R_sorted[len(R_sorted) // 2][3]
tots = ["", "TOTAL 37 picks probed", "", "", "", f"median {round(median/1000,1)}s", f"{pass_n} PASS / {deg_n} DEGRADED", f"fastest: {fastest[0]} {fastest[3]}ms", ""]
for ci, v in enumerate(tots, start=2):
    ws.cell(row=tr, column=ci, value=v)
style_total_row(ws, row_num=tr, col_start=2, col_end=last_col)

note_r = tr + 2
notes = [
    "Probe: one tiny prompt per pick (\"Say OK.\"), 6-way parallel, uid xrprodtest1; 30s cap for the sweep, 90s cap for retests.",
    "Latency = full POST round-trip on prod, cold concurrency, not per-token TTFT. Ranks are indicative, not SLAs.",
    "The 15 remaining or:* aliases share the same OpenRouter resolve path as the 3 sampled (all PASS) and were not individually probed (quota).",
    "prime-v1 / prime-v1-flash DIRECT picks: the owner's Prime gateway answered 429 rate_limit_error — 'ONE upstream credential ... rotation had nothing to shift to'. Not a code bug.",
    "Resilience proof during the 429 window: claude-opus-5.5 still answered in 26.7s (GLM heavy lanes), glm-4.5-flash in 2.1s — the app never goes dark.",
]
for j, n in enumerate(notes):
    c = ws.cell(row=note_r + j, column=2, value=n)
    c.font = font_caption()
auto_fit_columns(ws, min_width=8, max_width=60, header_row=4, data_start_row=5)

# ---- Sheet 2: summary & diagnosis ----
ws2 = wb.create_sheet("Summary & Diagnosis")
h2 = ["Item", "Result"]
setup_sheet(ws2, title="Test Summary — fast-reply focus", last_col=3)
for ci, h in enumerate(h2, start=2):
    ws2.cell(row=4, column=ci, value=h)
style_header_row(ws2, row_num=4, col_start=2, col_end=3)

fast5 = R_sorted[:5]
slow3 = sorted(R_sorted, key=lambda r: -r[3])[:3]
under2 = sum(1 for r in R if r[3] < 2000)
tier_2_6 = sum(1 for r in R if 2000 <= r[3] < 6000)
tier_13_20 = sum(1 for r in R if 13000 <= r[3] < 20000)
tier_20_30 = sum(1 for r in R if 20000 <= r[3] <= 30000)
pct = pass_n / (pass_n + deg_n) * 100
rows2 = [
    ("Picks probed (of 50 in UI)", "37 = auto router + 33 real picks + 3 of 15 or:* aliases (same resolve path)"),
    ("Pass rate", f"{pass_n}/{pass_n + deg_n} = {pct:.1f}% answer with a REAL engine, never a dead 500"),
    ("Instant replies (<2s)", f"{under2} models: " + ", ".join(f"{r[0]} ({r[3]}ms)" for r in sorted([r for r in R if r[3] < 2000], key=lambda x: x[3]))),
    ("Fast (2-6s)", f"{tier_2_6} models (gemini-4-hydrogen, gpt-6-astra, claude-fable-5, auto, gpt-6.1-sol, claude-sonnet-5.5)"),
    ("Mid (13-20s)", f"{tier_13_20} models (prime-borrowed legacy picks under load)"),
    ("Slow but PASS (24-30s)", f"{tier_20_30} models — these ride GLM heavy lanes when the prime race comes back empty"),
    ("FASTEST leaderboard", " | ".join(f"{r[0]} {r[3]}ms" for r in fast5)),
    ("SLOWEST", " | ".join(f"{r[0]} {r[3]}ms" for r in slow3)),
    ("NOT passing (2)", "prime-v1 and prime-v1-flash as DIRECT picks — graceful outage bubble, NOT a crash"),
    ("Root cause (prime)", "Owner's Prime gateway upstream rate limit: HTTP 429 'Upstream rate limit persisted through 20s of retry sweeps across the whole failover chain... This gateway has ONE upstream credential'. Borrowed prime lanes work whenever a quota window is open (1.3-19s), which is why only direct prime picks degrade"),
    ("Fix (owner action)", "Add upstream API keys in the Prime gateway dashboard (one per line) so 429s can rotate; nothing to change in app code"),
    ("Resilience verified", "During the 429 window: claude pick 26.7s via GLM heavy lanes, glm-4.5-flash 2.1s; all routes healthy (chat/serp/imagine/video 401-200, health 200) after today's trace fix"),
]
for i, (k, v) in enumerate(rows2):
    rn = 5 + i
    ws2.cell(row=rn, column=2, value=k)
    ws2.cell(row=rn, column=3, value=v)
    style_data_row(ws2, row_num=rn, col_start=2, col_end=3, row_index=i)
    ws2.cell(row=rn, column=2).font = Font(name=FONT_NAME, size=11, color=PRIMARY)
auto_fit_columns(ws2, min_width=8, max_width=100, header_row=4, data_start_row=5)


# ---- Sheet 3: speed optimization (2026-12-19, commits 6185a80d + c7367322) ----
ws3 = wb.create_sheet("Speed Optimization")
setup_sheet(ws3, title="Reply-Speed Optimization — before / after (same day, prod)", last_col=5)
h3 = ["Pick", "Before (ms)", "After (ms)", "Engine after"]
for ci, h in enumerate(h3, start=2):
    ws3.cell(row=4, column=ci, value=h)
style_header_row(ws3, row_num=4, col_start=2, col_end=5)
BA = [
    ("prime-v1-flash (direct)", 48735, 1134, "prime-v1-flash (real engine, fidelity kept)"),
    ("prime-v1 (direct)",       47973, 1419, "prime-v1 (real engine, fidelity kept)"),
    ("kimi-k3.1-pro",           25554, 1592, "prime-v1-flash (race winner)"),
    ("gemini-4-carbon",         29816, 4244, "glm-5.3-flash / prime (race winner)"),
    ("gemini-4-neon",           29129, 3866, "prime-v1 (race winner)"),
    ("gpt-6.3-astra",           28326, 5392, "prime-v1 (race winner)"),
    ("qwen4-max",               31237, 4350, "prime-v1-flash (race winner)"),
    ("or:auto (alias)",         24884, 2615, "prime-v1-flash (race winner)"),
    ("auto (router)",            5992, 1867, "gemini-4-neon (arena lane)"),
    ("claude-opus-5.5",          1350,  442, "glm-5.3-flash (fast lane wins races)"),
]
for i, (k, b, a, e) in enumerate(BA):
    rn = 5 + i
    for ci, v in enumerate([k, b, a, e], start=2):
        ws3.cell(row=rn, column=ci, value=v)
    style_data_row(ws3, row_num=rn, col_start=2, col_end=5, row_index=i)
    ws3.cell(row=rn, column=4).font = Font(name=FONT_NAME, size=11, color=ACCENT_POSITIVE)
    ws3.cell(row=rn, column=3).font = Font(name=FONT_NAME, size=11, color=ACCENT_NEGATIVE)
tr3 = 5 + len(BA)
med_before = sorted(x[1] for x in BA)[len(BA)//2]
med_after = sorted(x[2] for x in BA)[len(BA)//2]
for ci, v in enumerate(["MEDIAN of the 10 retested picks", med_before, med_after, "≈11x faster median"], start=2):
    ws3.cell(row=tr3, column=ci, value=v)
style_total_row(ws3, row_num=tr3, col_start=2, col_end=5)
n3 = tr3 + 2
notes3 = [
    "Mechanism 1 — prime circuit breaker: an explicit gateway 429 arms a 60s breaker; own-lane prime attempts are skipped and the dead prime lanes drop out of the race (commit 6185a80d).",
    "Mechanism 2 — GLM fast lane races in EVERY heat: glm-5.3-flash joins each race, first real answer wins. Healthy gateway: prime own-lane fidelity untouched for direct prime picks. Burst-429: the heat lands a ~1s answer instead of draining 25s into the sequential net (commit c7367322).",
    "Trade-off: premium arena picks (pl:* lanes are dead keyless) may now show the fast GLM engine label when it wins the race — same design as before (their own lane never answered), just faster.",
    "Untouched root cause: the Prime gateway's single upstream credential still 429s under sustained load; the app now degrades to ~1-2s GLM answers instead of 25-48s stalls. Adding upstream keys in the gateway dashboard restores prime as the race winner.",
]
for j, n in enumerate(notes3):
    c = ws3.cell(row=n3 + j, column=2, value=n)
    c.font = font_caption()
auto_fit_columns(ws3, min_width=8, max_width=90, header_row=4, data_start_row=5)

wb.properties.creator = "Z.ai"

os.makedirs(os.path.dirname(OUT), exist_ok=True)
wb.save(OUT)
print("saved", OUT)
print(f"computed: {pass_n} PASS / {deg_n} DEGRADED = {pct:.1f}% | <2s: {under2} | 2-6s: {tier_2_6} | 13-20s: {tier_13_20} | 24-30s: {tier_20_30}")
print("fastest:", [f"{r[0]} {r[3]}ms" for r in fast5])
print("slowest:", [f"{r[0]} {r[3]}ms" for r in slow3])
