import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.CI || process.env.CF_PAGES || process.env.WORKERS_CI) {
  console.log('CI environment detected: skipping version bump.');
  process.exit(0);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const pkgPath = path.join(rootDir, 'package.json');
const otaPath = path.join(rootDir, 'plexfin-ota.json');
const appPath = path.join(rootDir, 'src', 'App.jsx');

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const currentVersion = String(pkg.version || '1.2.2').replace(/^v/i, '');
const parts = currentVersion.split('.').map((n) => Number.parseInt(n, 10));
if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
  throw new Error(`Invalid semver in package.json: "${pkg.version}"`);
}

const nextVersion = `${parts[0]}.${parts[1]}.${parts[2] + 1}`;

// 1. Update package.json
pkg.version = nextVersion;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

// 2. Update plexfin-ota.json
if (fs.existsSync(otaPath)) {
  const ota = JSON.parse(fs.readFileSync(otaPath, 'utf8'));
  ota.version = nextVersion;
  ota.bundleUrl = 'https://plexfin.rashidirogers.workers.dev/plexfin-bundle.zip';
  fs.writeFileSync(otaPath, `${JSON.stringify(ota, null, 2)}\n`, 'utf8');
}

// 3. Update CURRENT_APP_VERSION in src/App.jsx
const appSrc = fs.readFileSync(appPath, 'utf8');
const versionRegex = /(const\s+CURRENT_APP_VERSION\s*=\s*['"])([^'"]+)(['"]\s*;)/;
if (!versionRegex.test(appSrc)) {
  throw new Error('Could not find CURRENT_APP_VERSION in src/App.jsx');
}
const updatedAppSrc = appSrc.replace(versionRegex, `$1${nextVersion}$3`);
fs.writeFileSync(appPath, updatedAppSrc, 'utf8');

console.log(`Bumped Plexfin version: ${currentVersion} -> ${nextVersion}`);
