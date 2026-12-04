import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const downloadsDir = path.resolve(rootDir, '..');

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = String(pkg.version || '0.0.0').replace(/^v/i, '');
const versionBackupDir = path.join(rootDir, 'backups', `v${version}`);

fs.mkdirSync(versionBackupDir, { recursive: true });

const filesToBackup = ['Plexfin.apk', 'plexfin-bundle.zip', 'plexfin-ota.json'];
for (const file of filesToBackup) {
  const src = path.join(rootDir, file);
  if (!fs.existsSync(src)) continue;
  fs.copyFileSync(src, path.join(versionBackupDir, file));
  fs.copyFileSync(src, path.join(downloadsDir, file));
}

console.log(`Saved Plexfin v${version} backups to ${versionBackupDir} and ${downloadsDir}`);
