import { expoSource, readWebSpec, type WebSpec } from "./webStudioSpec";

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

/** Tiny deterministic STORE ZIP, limited to the fixed-size human-readable Expo source bundle. */
function sourceZip(files: Record<string, string>): ArrayBuffer {
  const enc = new TextEncoder();
  const entries = Object.entries(files).map(([name, content]) => ({ name: enc.encode(name), bytes: enc.encode(content) }));
  const centralOffset = entries.reduce((sum, e) => sum + 30 + e.name.length + e.bytes.length, 0);
  const centralSize = entries.reduce((sum, e) => sum + 46 + e.name.length, 0);
  const buf = new ArrayBuffer(centralOffset + centralSize + 22);
  const bytes = new Uint8Array(buf), view = new DataView(buf);
  const w16 = (at: number, n: number) => view.setUint16(at, n, true);
  const w32 = (at: number, n: number) => view.setUint32(at, n, true);
  let local = 0, central = centralOffset;
  for (const e of entries) {
    const crc = crc32(e.bytes);
    w32(local, 0x04034b50); w16(local + 4, 20); w16(local + 12, 0x21);
    w32(local + 14, crc); w32(local + 18, e.bytes.length); w32(local + 22, e.bytes.length); w16(local + 26, e.name.length);
    bytes.set(e.name, local + 30); bytes.set(e.bytes, local + 30 + e.name.length);
    w32(central, 0x02014b50); w16(central + 4, 20); w16(central + 6, 20); w16(central + 14, 0x21);
    w32(central + 16, crc); w32(central + 20, e.bytes.length); w32(central + 24, e.bytes.length); w16(central + 28, e.name.length);
    w32(central + 42, local); bytes.set(e.name, central + 46);
    local += 30 + e.name.length + e.bytes.length;
    central += 46 + e.name.length;
  }
  w32(central, 0x06054b50); w16(central + 8, entries.length); w16(central + 10, entries.length);
  w32(central + 12, centralSize); w32(central + 16, centralOffset);
  return buf;
}

export function exportExpoProject(value: WebSpec): ArrayBuffer {
  const spec = readWebSpec(value);
  const title = spec.title.trim() || "LEAH Studio App";
  const slug = title.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 44).replace(/-+$/g, "");
  const name = slug ? `leah-${slug}` : "leah-studio-app";
  const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
  return sourceZip({
    "App.js": expoSource(spec),
    "index.js": "import { registerRootComponent } from 'expo';\nimport App from './App';\nregisterRootComponent(App);\n",
    // Exact compatible versions from the published Expo blank template 58.0.39.
    "package.json": json({ name, version: "1.0.0", private: true, main: "index.js",
      scripts: { start: "expo start", android: "expo run:android", ios: "expo run:ios", "build:android": "expo export --platform android", "build:ios": "expo export --platform ios" },
      dependencies: { expo: "58.1.3", react: "19.3.0", "react-native": "0.88.2" } }),
    "app.json": json({ expo: { name: title, slug: name, version: "1.0.0", orientation: "portrait", platforms: ["android", "ios"] } }),
    "README.md": `# LEAH Studio mobile project

Install a Node.js version supported by Expo SDK 58. Unzip into a new folder, open a terminal there, then run:

    npm install
    npm start

Open the bundler QR in a compatible version of Expo Go, or choose a simulator. For native local builds, install Android Studio for Android or Xcode on macOS for iOS before using:

    npm run android
    npm run ios

To check that the release JavaScript bundles export without producing a signed app:

    npm run build:android
    npm run build:ios

Before standalone distribution, choose unique application identifiers in app.json and configure native platform signing. This source archive is not a signed app or a store submission.

Expo SDK: https://docs.expo.dev/versions/
Blank template versions: https://www.npmjs.com/package/expo-template-blank/v/58.0.39
`,
  });
}
