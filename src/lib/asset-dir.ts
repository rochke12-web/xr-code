import fs from "fs";
import os from "os";
import path from "path";

// Stable asset dir OUTSIDE .next — survives rebuilds.
// Hosted standalone build: cwd is .next/standalone → ../../db/assets.
// Local `next dev`: cwd is the project root → ./db/assets.
// XR_ASSET_DIR always wins when set.
export function assetDir(): string {
  if (process.env.XR_ASSET_DIR) return process.env.XR_ASSET_DIR;
  const cwd = process.cwd();
  // probe = create + prove writable; a dir that can't be written is a
  // trapdoor (every later save 500s the route) — skip it.
  const probe = (d: string): boolean => {
    try {
      fs.mkdirSync(d, { recursive: true });
      fs.accessSync(d, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  };
  // hosted standalone CHDIRS into .next/standalone at boot — assets must
  // survive rebuilds, so always resolve to the project-root db/ from in there
  if (cwd.includes(`${path.sep}.next`)) {
    const up = path.resolve(cwd, "../../db/assets");
    if (fs.existsSync(path.dirname(up)) && probe(up)) return up;
  }
  const local = path.resolve(cwd, "db/assets");
  if (fs.existsSync(path.dirname(local)) && probe(local)) return local;
  if (probe(path.resolve(cwd, "../../db/assets"))) return path.resolve(cwd, "../../db/assets");
  // read-only platform FS (Aliyun FC / serverless) — degrade to /tmp so the
  // asset route answers instead of raw-500-ing every save.
  const alt = path.join(os.tmpdir(), "xr-assets");
  probe(alt);
  return alt;
}
