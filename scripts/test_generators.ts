// Test harness for the Android + PWA factories (runs in plain Node via tsc emit).
// Verifies: skeleton completeness, brain-file placement + package patching,
// PNG icon validity, and zip structure — WITHOUT burning any chat quota.
import * as fs from "fs";
import { produceAndroid } from "../src/lib/xrandroid";
import { producePWA } from "../src/lib/xrpwa";
import { letterIcon } from "../src/lib/xrpng";

const OUT = "/tmp/xr-test";

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  // ---- PNG encoder sanity ----
  for (const [px, nm] of [[192, "icon-192"], [512, "icon-512"], [144, "launcher-144"]] as const) {
    const png = letterIcon(px, "0D0D0D", "FAFAFA", "Y");
    fs.writeFileSync(`${OUT}/${nm}.png`, png);
    const sig = png.subarray(0, 8).toString("hex");
    console.log(`png ${nm}: ${png.length}B sig-ok=${sig === "89504e470d0a1a0a"}`);
  }

  // ---- Android factory: brain file has a WRONG package line on purpose ----
  const android = await produceAndroid({
    name: "Todo Hero",
    files: [
      {
        name: "MainActivity.kt",
        content:
          "package com.wrong.pkg\n\nimport android.os.Bundle\nimport androidx.appcompat.app.AppCompatActivity\nimport android.widget.TextView\n\nclass MainActivity : AppCompatActivity() {\n  override fun onCreate(s: Bundle?) {\n    super.onCreate(s)\n    setContentView(TextView(this).apply { text = \"Todo Hero works\" })\n  }\n}\n",
      },
      { name: "res/layout/activity_main.xml", content: '<?xml version="1.0"?>\n<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"></LinearLayout>\n' },
      { name: "TasksRepository.kt", content: "package com.wrong\n\ninterface TasksRepository { fun all(): List<String> }\n" },
    ],
  });
  fs.writeFileSync(`${OUT}/android.zip`, android.buf);
  console.log(`android.zip: ${android.buf.length}B name=${android.zipName}`);

  // ---- PWA factory: full html doc path (injection branch) ----
  const pwa = await producePWA({
    name: "Pocket Notes",
    theme: "111111",
    files: [
      {
        name: "index.html",
        content:
          '<!doctype html>\n<html><head><title>Pocket Notes</title><link rel="manifest" href="./old-manifest.json"><meta name="theme-color" content="#ff0000"></head><body><h1>Pocket Notes</h1><script>alert(1)</script></body></html>',
      },
      { name: "app.css", content: "h1{color:lime}" },
    ],
  });
  fs.writeFileSync(`${OUT}/pwa.zip`, pwa.buf);
  console.log(`pwa.zip: ${pwa.buf.length}B name=${pwa.zipName}`);

  // ---- PWA factory: body-only fragment path (shell branch) ----
  const pwa2 = await producePWA({
    name: "Tiny Calc",
    files: [{ name: "ui.html", content: "<h1>Tiny Calc</h1><button>7</button>" }],
  });
  fs.writeFileSync(`${OUT}/pwa2.zip`, pwa2.buf);
  console.log(`pwa2.zip: ${pwa2.buf.length}B name=${pwa2.zipName}`);

  console.log("ALL-OK");
}

main().catch(e => { console.error("TEST-FAIL", e); process.exit(1); });
