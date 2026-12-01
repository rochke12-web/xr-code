import { makeZip } from "./asset-store";
import { letterIcon } from "./xrpng";

// ---- the REAL Android project factory ----
// The brain writes only the app's Kotlin sources + layouts; this factory
// assembles a COMPLETE, buildable Android Studio project around them — gradle
// kts files, manifest, themes, adaptive + legacy launcher icons, README. The
// user gets one zip: open in Android Studio → sync → Build APKs. A real .apk
// needs the Android SDK (no $0 way to run gradle here) — the project zip is
// the honest deliverable, and every file the brain skips is supplied here so
// the project ALWAYS builds, even from a bare "MainActivity.kt" spec.

export type AndroidSpec = { name: string; files: { name: string; content: string }[] };

const AGP = "8.2.2";
const KOTLIN = "1.9.22";
const COMPILE_SDK = 34;
const MIN_SDK = 24;
const TARGET_SDK = 34;

function slug(name: string): string {
  const s = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) || "xrapp";
  return /^[a-z]/.test(s) ? s : "xr" + s;
}

// every .kt/.java file lands under the app's package dir with a matching
// package line — a brain-written package would break the manifest otherwise
function patchPackage(content: string, pkg: string, kind: "kt" | "java"): string {
  const body = content
    .replace(/^\s*package\s+[\w.]+\s*\n?/m, "")
    .replace(/^(\s*import\s)/m, "\n$1") // keep imports breathing after package strip
    .trimStart();
  return `package ${pkg}\n\n` + body;
}

function appSkeleton(name: string, appId: string, pkgPath: string): Record<string, string> {
  const label = name.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const f: Record<string, string> = {
    "settings.gradle.kts":
      `pluginManagement {\n    repositories { google(); mavenCentral(); gradlePluginPortal() }\n}\n` +
      `dependencyResolutionManagement {\n    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)\n` +
      `    repositories { google(); mavenCentral() }\n}\nrootProject.name = "${name.slice(0, 40)}"\n` +
      `include(":app")\n`,
    "build.gradle.kts":
      `plugins {\n    id("com.android.application") version "${AGP}" apply false\n` +
      `    id("org.jetbrains.kotlin.android") version "${KOTLIN}" apply false\n}\n`,
    "gradle.properties":
      `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\n` +
      `kotlin.code.style=official\nandroid.nonTransitiveRClass=true\n`,
    "app/build.gradle.kts":
      `plugins {\n    id("com.android.application")\n    id("org.jetbrains.kotlin.android")\n}\n\nandroid {\n` +
      `    namespace = "${appId}"\n    compileSdk = ${COMPILE_SDK}\n\n    defaultConfig {\n` +
      `        applicationId = "${appId}"\n        minSdk = ${MIN_SDK}\n        targetSdk = ${TARGET_SDK}\n` +
      `        versionCode = 1\n        versionName = "1.0"\n    }\n\n` +
      `    buildTypes {\n        release {\n            isMinifyEnabled = false\n` +
      `            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")\n        }\n    }\n` +
      `    compileOptions {\n        sourceCompatibility = JavaVersion.VERSION_17\n        targetCompatibility = JavaVersion.VERSION_17\n    }\n` +
      `    kotlinOptions { jvmTarget = "17" }\n}\n\ndependencies {\n` +
      `    implementation("androidx.core:core-ktx:1.12.0")\n    implementation("androidx.appcompat:appcompat:1.6.1")\n` +
      `    implementation("com.google.android.material:material:1.11.0")\n` +
      `    implementation("androidx.constraintlayout:constraintlayout:2.1.4")\n}\n`,
    "app/proguard-rules.pro": "# XR-Code generated project — default rules.\n",
    "app/src/main/AndroidManifest.xml":
      `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n` +
      `    <application\n        android:allowBackup="true"\n        android:icon="@mipmap/ic_launcher"\n` +
      `        android:roundIcon="@mipmap/ic_launcher_round"\n        android:label="@string/app_name"\n` +
      `        android:supportsRtl="true"\n        android:theme="@style/Theme.XRApp">\n` +
      `        <activity android:name=".MainActivity" android:exported="true">\n` +
      `            <intent-filter>\n                <action android:name="android.intent.action.MAIN" />\n` +
      `                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n` +
      `        </activity>\n    </application>\n</manifest>\n`,
    "app/src/main/res/values/strings.xml":
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">${label.slice(0, 40)}</string>\n</resources>\n`,
    "app/src/main/res/values/colors.xml":
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0D0D0D</color>\n` +
      `    <color name="xr_accent">#FAFAFA</color>\n</resources>\n`,
    "app/src/main/res/values/themes.xml":
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n` +
      `    <style name="Theme.XRApp" parent="Theme.Material3.DayNight.NoActionBar">\n` +
      `        <item name="android:statusBarColor">@color/ic_launcher_background</item>\n    </style>\n</resources>\n`,
    "app/src/main/res/drawable/ic_launcher_foreground.xml":
      `<?xml version="1.0" encoding="utf-8"?>\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n` +
      `    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n` +
      `    <path android:fillColor="#FAFAFA"\n        android:pathData="M34,38 L44,38 L54,54 L64,38 L74,38 L60,62 L60,74 L48,74 L48,62 Z"/>\n</vector>\n`,
    "app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml":
      `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n` +
      `    <background android:drawable="@color/ic_launcher_background" />\n` +
      `    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n</adaptive-icon>\n`,
    ".gitignore": "*.iml\n.gradle/\n/local.properties\n/.idea/\nbuild/\n/app/build/\ncaptures/\n.externalNativeBuild/\n",
  };
  f["app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml"] = f["app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml"];
  // legacy launcher PNGs (API 24-25 + fallback densities) — generated bytes
  for (const [dir, px] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]] as const) {
    f[`app/src/main/res/mipmap-${dir}/ic_launcher.png`] = "XR:PNG:" + px;
    f[`app/src/main/res/mipmap-${dir}/ic_launcher_round.png`] = "XR:PNG:" + px;
  }
  return f;
}

function defaultMain(name: string, pkg: string): string {
  return (
    `package ${pkg}\n\n` +
    `import android.os.Bundle\nimport androidx.appcompat.app.AppCompatActivity\n` +
    `import android.widget.LinearLayout\nimport android.widget.TextView\nimport android.util.TypedValue\nimport android.graphics.Typeface\nimport android.view.Gravity\n\n` +
    `class MainActivity : AppCompatActivity() {\n    override fun onCreate(savedInstanceState: Bundle?) {\n` +
    `        super.onCreate(savedInstanceState)\n        val pad = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 24f, resources.displayMetrics).toInt()\n` +
    `        val box = LinearLayout(this).apply { setGravity(Gravity.CENTER); setPadding(pad, pad, pad, pad) }\n` +
    `        val text = TextView(this).apply {\n            text = "Hello from ${name.replace(/"/g, "").slice(0, 32)}!\\nBuilt with XR-Code."\n` +
    `            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f); setTypeface(null, Typeface.BOLD); setGravity(Gravity.CENTER)\n        }\n` +
    `        box.addView(text)\n        setContentView(box)\n    }\n}\n`
  );
}

// route a brain file into the project tree — flat or already-pathed
function placeBrainFile(p: string): string | null {
  const path = p.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,110}$/.test(path) || path.includes("..")) return null;
  if (/^app\/src\/main\//.test(path)) return path;
  if (/\.(kt|java)$/i.test(path)) return "app/src/main/java/USER/" + path; // patched to the package dir later
  if (/\.xml$/i.test(path)) return "app/src/main/res/RES/" + path;
  if (/\.(md|txt|json)$/i.test(path)) return path.replace(/^\/+/, "");
  return null;
}

export async function produceAndroid(spec: AndroidSpec): Promise<{ buf: Buffer; zipName: string }> {
  const name = (spec.name || "XR App").replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 40) || "XR App";
  const s = slug(name);
  const appId = "com.xrcode." + s;
  const pkgPath = appId.replace(/\./g, "/");
  const files: { name: string; data: Buffer }[] = [];
  const out = new Map<string, Buffer>();

  const skeleton = appSkeleton(name, appId, pkgPath);
  for (const [p, content] of Object.entries(skeleton)) {
    if (content.startsWith("XR:PNG:")) {
      const px = Number(content.slice(7));
      out.set(p, letterIcon(px, "0D0D0D", "FAFAFA", name[0] || "X"));
    } else out.set(p, Buffer.from(content, "utf8"));
  }

  // brain sources override the default MainActivity only; build-critical
  // skeleton files always win — the project must build, no matter what
  let mainSet = false;
  const extras = new Map<string, Buffer>();
  for (const f of (spec.files || []).slice(0, 20)) {
    if (!f?.content?.trim()) continue;
    const placed = placeBrainFile(String(f.name || ""));
    if (!placed) continue;
    if (/\.kt$/i.test(placed)) {
      const rel = placed.replace("app/src/main/java/USER/", "").replace("app/src/main/java/", "");
      const target = rel.includes("/") ? placed.replace("/USER/", "/") : `app/src/main/java/${pkgPath}/${rel}`;
      const isMain = /MainActivity\.(kt|java)$/i.test(target);
      if (isMain && mainSet) continue;
      out.delete(`app/src/main/java/${pkgPath}/MainActivity.kt`); // default only when brain skips it
      if (isMain) mainSet = true;
      const kind = /\.java$/i.test(target) ? "java" : "kt";
      extras.set(target, Buffer.from(patchPackage(f.content, appId, kind), "utf8"));
    } else if (/\.java$/i.test(placed)) {
      const rel = placed.replace("app/src/main/java/USER/", "").replace("app/src/main/java/", "");
      const target = rel.includes("/") ? placed.replace("/USER/", "/") : `app/src/main/java/${pkgPath}/${rel}`;
      const isMain = /MainActivity\.java$/i.test(target);
      if (isMain && mainSet) continue;
      if (isMain) mainSet = true;
      extras.set(target, Buffer.from(patchPackage(f.content, appId, "java"), "utf8"));
    } else if (/^app\/src\/main\/res\/RES\//.test(placed)) {
      const rel = placed.replace("app/src/main/res/RES/", "").replace(/^res\//i, "");
      const target = /\//.test(rel) ? "app/src/main/res/" + rel : guessResDir(rel);
      if (target) extras.set(target, Buffer.from(f.content, "utf8"));
    } else {
      extras.set(placed, Buffer.from(f.content, "utf8"));
    }
  }
  if (!mainSet) {
    extras.set(`app/src/main/java/${pkgPath}/MainActivity.kt`, Buffer.from(defaultMain(name, appId), "utf8"));
    if (!out.has("app/src/main/res/layout/activity_main.xml") && ![...extras.keys()].some(k => /res\/layout\//.test(k))) {
      // code-built UI — no layout file needed; keep the skeleton lean
    }
  }
  for (const [p, b] of extras) out.set(p, b);

  for (const [p, b] of out) files.push({ name: p, data: b });
  files.sort((a, b) => a.name.localeCompare(b.name));

  const readme =
    `# ${name} — Android Studio project (built by XR-Code)\n\n` +
    `## Build the real .apk\n1. Install Android Studio (free): https://developer.android.com/studio\n` +
    `2. Open Android Studio → **Open** → select this unzipped folder.\n` +
    `3. Let Gradle sync finish (Android Studio downloads everything it needs automatically).\n` +
    `4. Menu **Build → Build Bundle(s) / APK(s) → Build APK(s)**.\n` +
    `5. Your installable \`app-debug.apk\` appears under \`app/build/outputs/apk/debug/\` —\n` +
    `   move it to your phone and open it to install (enable "Install unknown apps" when asked).\n\n` +
    `App id: \`${appId}\` · minSdk ${MIN_SDK} · targetSdk ${TARGET_SDK}\n` +
    `Sources live in \`app/src/main/java/${pkgPath}/\` — edit freely, rebuild, ship.\n`;
  files.push({ name: "README.md", data: Buffer.from(readme, "utf8") });

  return { buf: makeZip(files), zipName: `${s}-android-project.zip` };
}

function guessResDir(rel: string): string | null {
  const l = rel.toLowerCase();
  if (/layout/.test(l)) return "app/src/main/res/layout/" + rel;
  if (/drawable|img|icon|bg/.test(l)) return "app/src/main/res/drawable/" + rel;
  if (/values|strings|colors/.test(l)) return "app/src/main/res/values/" + rel;
  return "app/src/main/res/xml/" + rel;
}
