import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const outZip = path.join(rootDir, 'plexfin-bundle.zip');

const collectFiles = (dir, base = dir) => {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, base));
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).split(path.sep).join('/');
      results.push({ full, rel });
    }
  }
  return results;
};

const files = collectFiles(distDir);
const localParts = [];
const centralParts = [];
let offset = 0;

for (const { full, rel } of files) {
  const data = fs.readFileSync(full);
  const compressed = zlib.deflateRawSync(data);
  const crc = zlib.crc32(data) >>> 0;
  const nameBuf = Buffer.from(rel, 'utf8');

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0x5421, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(compressed.length, 18);
  localHeader.writeUInt32LE(data.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  localParts.push(localHeader, nameBuf, compressed);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(0x031e, 4); // Unix creator for POSIX paths
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename
  centralHeader.writeUInt16LE(8, 10); // deflate
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0x5421, 14);
  centralHeader.writeUInt32LE(crc, 16);
  centralHeader.writeUInt32LE(compressed.length, 20);
  centralHeader.writeUInt32LE(data.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(offset, 42);

  centralParts.push(centralHeader, nameBuf);
  offset += localHeader.length + nameBuf.length + compressed.length;
}

const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
const endRecord = Buffer.alloc(22);
endRecord.writeUInt32LE(0x06054b50, 0);
endRecord.writeUInt16LE(0, 4);
endRecord.writeUInt16LE(0, 6);
endRecord.writeUInt16LE(files.length, 8);
endRecord.writeUInt16LE(files.length, 10);
endRecord.writeUInt32LE(centralSize, 12);
endRecord.writeUInt32LE(offset, 16);
endRecord.writeUInt16LE(0, 20);

const zipBuffer = Buffer.concat([...localParts, ...centralParts, endRecord]);
fs.writeFileSync(outZip, zipBuffer);

const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
const otaPath = path.join(rootDir, 'plexfin-ota.json');
if (fs.existsSync(otaPath)) {
  const ota = JSON.parse(fs.readFileSync(otaPath, 'utf8'));
  ota.checksum = sha256;
  fs.writeFileSync(otaPath, `${JSON.stringify(ota, null, 2)}\n`, 'utf8');
  fs.copyFileSync(otaPath, path.join(distDir, 'plexfin-ota.json'));
}
fs.copyFileSync(outZip, path.join(distDir, 'plexfin-bundle.zip'));

console.log(`Packaged ${files.length} files into ${path.basename(outZip)} with POSIX paths (sha256: ${sha256})`);
