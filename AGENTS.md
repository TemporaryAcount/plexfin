# Plexfin Agent Rules

Whenever making app changes or deploying an update, always run `npm run build` (which bumps the version, rebuilds `dist/` + `plexfin-bundle.zip`, and saves a backup in `backups/v<version>/` and `C:\Users\Rashi\Downloads\`), rebuild `Plexfin.apk` when native/Android files change, run `node scripts/backup.js` after updating `Plexfin.apk`, commit all changes, and push to `origin main`.
