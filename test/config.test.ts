import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile, mkdir, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { configDir, configPath, ensureDeviceId, loadConfig, saveConfig, updateConfig } from '../src/config.ts';

let root: string;
let env: NodeJS.ProcessEnv;
before(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'spmpv-cfg-'));
    env = { XDG_CONFIG_HOME: path.join(root, 'xdg'), HOME: path.join(root, 'home') };
});
after(async () => { await rm(root, { recursive: true, force: true }); });

test('uses $XDG_CONFIG_HOME, falls back to ~/.config for missing or relative values', () => {
    assert.equal(configPath(env), path.join(root, 'xdg', 'syncplay-mpv', 'config.json'));
    assert.equal(configDir({ HOME: '/h', XDG_CONFIG_HOME: 'relative' }), path.join('/h', '.config', 'syncplay-mpv'));
    assert.equal(configDir({ HOME: '/h' }), path.join('/h', '.config', 'syncplay-mpv'));
});

test('missing config loads as empty', async () => {
    assert.deepEqual(await loadConfig({ XDG_CONFIG_HOME: path.join(root, 'nothing') }), {});
});

test('config file is mode 600 and its directory 700', async () => {
    await saveConfig({ server: 'http://media.example', token: 'secret' }, env);
    assert.equal((await stat(configPath(env))).mode & 0o777, 0o600);
    assert.equal((await stat(configDir(env))).mode & 0o777, 0o700);
});

test('an existing file with loose permissions is tightened on save', async () => {
    const e = { XDG_CONFIG_HOME: path.join(root, 'loose') };
    await mkdir(configDir(e), { recursive: true });
    await writeFile(configPath(e), '{}');
    await chmod(configPath(e), 0o644);
    await updateConfig({ token: 't' }, e);
    assert.equal((await stat(configPath(e))).mode & 0o777, 0o600);
});

test('updateConfig merges and removes undefined keys', async () => {
    await updateConfig({ lang: 'es', userId: 'u' }, env);
    await updateConfig({ userId: undefined }, env);
    const cfg = JSON.parse(await readFile(configPath(env), 'utf8'));
    assert.deepEqual(cfg, { server: 'http://media.example', token: 'secret', lang: 'es' });
});

test('device id is random, stable once saved', async () => {
    const a = await ensureDeviceId(env);
    const b = await ensureDeviceId(env);
    assert.match(a, /^[0-9a-f]{32}$/);
    assert.equal(a, b);
    const other = await ensureDeviceId({ XDG_CONFIG_HOME: path.join(root, 'other') });
    assert.notEqual(a, other);
});

test('garbage config is treated as empty object only when it is not an object', async () => {
    const e = { XDG_CONFIG_HOME: path.join(root, 'arr') };
    await mkdir(configDir(e), { recursive: true });
    await writeFile(configPath(e), '[1,2]');
    assert.deepEqual(await loadConfig(e), {});
    await writeFile(configPath(e), '{broken');
    await assert.rejects(loadConfig(e));
});
