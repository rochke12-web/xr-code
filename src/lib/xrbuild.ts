import fs from "fs";
import path from "path";
import os from "os";
import { execFile } from "child_process";
import { saveAssetBytes } from "./asset-store";

// XR-Code binary factory — the brain can ship REAL Windows executables.
// A zig toolchain (zig cc is a drop-in C/C++ cross-compiler with Windows
// targets built in) lives in <repo>/toolchain. The tarball is committed;
// the extracted tree is created lazily on first use, exactly like db/ is
// created lazily on the runner. The user's code is only ever COMPILED here —
// produced binaries are stored and served for download, never executed.
//   exe  → zig cc   -target x86_64-windows-gnu  (console subsystem, main())
//   dll  → zig cc -shared -target x86_64-windows-gnu (__declspec(dllexport))
// stdlib-only sources; the factory stores the result as <hex20>__<name>.exe
// in the shared asset dir so /api/asset serves it like every other artifact.

const SAFE_STORE = /^[A-Za-z0-9._-]{1,100}$/;
const SRC_RE = /\.(c|cpp|cc|cxx|h|hpp)$/i;

// brains emit names like "src/my tool.c", "Windows Optimizer.c" or
// "main.c?v=2" — REJECTING them nulled every exe/zip ask (the user got a
// "ready" bubble with no file). Sanitize instead: basename, unsafe chars →
// "_", collapse, cap, guarantee a C/C++ extension for sources.
function sanitizeSrcName(name: string): string {
  const base = String(name || "").split(/[\\/]/).pop() || "";
  let s = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_{2,}/g, "_").replace(/^[._-]+/, "").slice(0, 96);
  if (!/\.(c|cpp|cc|cxx|h|hpp)$/i.test(s)) s += (cppHint(name) ? ".cpp" : ".c");
  return s || "main.c";
}
function cppHint(name: string): boolean {
  return /\.(cpp|cc|cxx|hpp)$/i.test(String(name || ""));
}

// mingw guard — brains keep writing MSVC-isms that zig's mingw target cannot
// build (the tchar.h include alone turned a "Windows Optimizer exe" ask back
// into a source zip). Mechanical, provably-safe rewrites before compiling:
//   · #include <tchar.h>  — the header does not exist in mingw
//   · _T("…") → ("…")     — its macro wrapper, plain literals work the same
//   · _tprintf( → printf( · _stprintf_s( → snprintf(  — same signatures
//   · _getch()/_gettch() → getchar()  — "press any key" pause, close enough
// WinMain is left alone: the prompt now demands main(), and a WinMain link
// failure still degrades honestly to the source zip.
function mingwGuard(src: string): string {
  return src
    .replace(/^[ \t]*#include[ \t]*<tchar\.h>[ \t]*\r?\n?/gim, "")
    .replace(/(?<![A-Za-z0-9_])_T\s*\(/g, "(")
    .replace(/(?<![A-Za-z0-9_])_stprintf_s\s*\(/g, "snprintf(")
    .replace(/(?<![A-Za-z0-9_])_tprintf\s*\(/g, "printf(")
    .replace(/(?<![A-Za-z0-9_])_get(?:t)?ch\s*\(\s*\)/g, "getchar()")
    // the whole _tcs*/_tf* family collapses to its CRT twin when UNICODE is
    // off (_tcscmp→strcmp, _tcslen→strlen, _tfopen→fopen, …) — one generic
    // map instead of enumerating the pair list forever
    .replace(/(?<![A-Za-z0-9_])_tcs([a-z]+)\s*\(/g, "str$1(")
    .replace(/(?<![A-Za-z0-9_])_tf([a-z]+)\s*\(/g, "f$1(");
}

// compiler error tail — the repair round in the chat route feeds these lines
// back to the brain so the SECOND compile usually lands the real binary
function errTail(s: string): string {
  const t = String(s || "").trim();
  return t.length > 2400 ? t.slice(-2400) : t;
}

// project root from any cwd: dev runs at the root, the hosted standalone
// server chdirs into .next/standalone — two levels up is the repo root
// (same resolution the asset-dir helper uses for db/).
function repoRoot(): string {
  const cwd = process.cwd();
  if (cwd.includes(`${path.sep}.next`)) return path.resolve(cwd, "..", "..");
  return cwd;
}

function zigBin(): string | null {
  const root = path.join(repoRoot(), "toolchain");
  // the tarball extracts to zig-x86_64-linux-<ver>/zig — the old code only
  // ever looked for toolchain/zig/zig, missed the real path, and EVERY exe/dll
  // ask silently degraded to a source zip
  const direct = path.join(root, "zig", "zig");
  if (fs.existsSync(direct)) return direct;
  try {
    for (const e of fs.readdirSync(root)) {
      if (/^zig-.*linux/i.test(e)) {
        const z = path.join(root, e, "zig");
        if (fs.existsSync(z)) return z;
      }
    }
  } catch { /* no toolchain dir */ }
  return null;
}

// one-time bootstrap: extract the committed tarball into toolchain/ (~3s),
// then the plain binary is there for every later call.
async function ensureZig(): Promise<string | null> {
  const z = zigBin();
  if (z) return z;
  const tar = path.join(repoRoot(), "toolchain", "zig.tar.xz");
  if (!fs.existsSync(tar)) return null;
  await new Promise<void>((res, rej) =>
    execFile("tar", ["xf", tar, "-C", path.join(repoRoot(), "toolchain")], (e) => (e ? rej(e) : res()))
  );
  return zigBin();
}

export type BinaryResult =
  | { url: string; name: string; size: number; kind: "file"; ms: number; buf?: Buffer }
  | { errors: string } // compile failed — the tail feeds the brain repair round
  | null;

export async function produceBinary(
  act: { action: string; name?: string; lang?: string; files: { name: string; content: string }[] }
): Promise<BinaryResult> {
  const t0 = Date.now();
  try {
    const wantDll = act.action === "dll";
    const cpp =
      act.lang === "cpp" || act.files.some((f) => /\.(cpp|cc|cxx|hpp)$/i.test(f.name));
    // sanitize every source name first — a raw filter REJECTED messy names and
    // with them the whole build (source-zip fallback that also null'd on the
    // same names, leaving nothing)
    const srcs = act.files
      .filter((f) => SRC_RE.test(f.name) && typeof f.content === "string" && f.content.length > 0)
      .map((f) => ({ ...f, name: sanitizeSrcName(f.name) }));
    if (!srcs.length) return null;
    const base = (SAFE_STORE.test(act.name || "") ? (act.name as string) : "")
      .replace(/\.(exe|dll)$/i, "")
      .slice(0, 60);
    const outName = (base || "xr-code-app") + (wantDll ? ".dll" : ".exe");
    const zig = await ensureZig();
    if (!zig) {
      console.error("[binary-factory] zig toolchain unavailable — source zip fallback");
      return null;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xrbuild-"));
    try {
      for (const f of srcs) fs.writeFileSync(path.join(dir, f.name), mingwGuard(f.content), "utf8");
      const out = path.join(dir, outName);
      const args = [
        ...(cpp ? ["c++"] : ["cc"]),
        "-target",
        "x86_64-windows-gnu",
        "-O2",
        "-s", // strip — the default binary carries debug bloat
        ...(wantDll ? ["-shared"] : []),
        "-o",
        out,
        ...srcs.map((f) => f.name),
      ];
      const { code, err } = await new Promise<{ code: number; err: string }>((res) =>
        execFile(zig, args, { cwd: dir, timeout: 120000, maxBuffer: 8 * 1024 * 1024 }, (e, _so, se) =>
          res({ code: e ? ((e as { code?: number }).code ?? 1) : 0, err: String(se || "") })
        )
      );
      if (code !== 0 || !fs.existsSync(out)) {
        const tail = errTail(err);
        console.error("[binary-factory] compile failed:", tail.slice(-400).replace(/\s+/g, " "));
        return { errors: tail };
      }
      const bin = fs.readFileSync(out);
      const url = await saveAssetBytes(bin, "application/octet-stream", outName);
      return {
        url,
        name: outName,
        size: bin.length,
        kind: "file",
        ms: Date.now() - t0,
        buf: bin,
      };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch (e) {
    console.error("[binary-factory] failed:", String((e as Error)?.message || e).slice(0, 200));
    return null;
  }
}
