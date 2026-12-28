// Bundles src/cli.ts and the shared Hybrid SyncPlay core into dist/syncplay-mpv.mjs.
// The shared core lives in the jellyfin-web fork; point SYNCPLAY_SHARED_DIR at another checkout if needed.
import { build } from 'esbuild';
import { existsSync, readFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharedDir = path.resolve(root, process.env.SYNCPLAY_SHARED_DIR ?? '../jellyfin-web/src/plugins/syncPlay/shared');

if (!existsSync(path.join(sharedDir, 'contracts.ts'))) {
    console.error(`shared core not found at ${sharedDir} (set SYNCPLAY_SHARED_DIR)`);
    process.exit(1);
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const outfile = path.join(root, 'dist/syncplay-mpv.mjs');

await build({
    entryPoints: [path.join(root, 'src/cli.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    sourcemap: 'linked',
    alias: { '@syncplay/shared': sharedDir },
    define: { __SYNCPLAY_MPV_VERSION__: JSON.stringify(pkg.version) },
    banner: { js: '#!/usr/bin/env node' },
    logLevel: 'info'
});
chmodSync(outfile, 0o755);
console.log(`shared core: ${path.relative(root, sharedDir)}`);
