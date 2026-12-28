import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { catalogs, getLang, matchLang, resolveLang, setLang, t, type CatalogValue } from '../src/i18n.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function vars(v: CatalogValue): string[] {
    const texts = typeof v === 'string' ? [v] : [v.one, v.other];
    return [...new Set(texts.flatMap(s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]!)))].sort();
}

test('without initialisation the active language is English', () => {
    assert.equal(getLang(), 'en');
});

test('every catalog has exactly the English keys, no empty values, same {vars}', () => {
    const en = catalogs.en!;
    for (const [code, cat] of Object.entries(catalogs)) {
        assert.deepEqual(Object.keys(cat).sort(), Object.keys(en).sort(), `keys of ${code}`);
        for (const [k, v] of Object.entries(cat)) {
            const texts = typeof v === 'string' ? [v] : [v.one, v.other];
            assert.ok(texts.every(s => s.trim().length > 0), `${code}:${k} is empty`);
            assert.deepEqual(vars(v), vars(en[k]!), `vars of ${code}:${k}`);
        }
        assert.equal(typeof cat['_meta.name'], 'string');
    }
});

async function sourceFiles(dir: string): Promise<string[]> {
    const out: string[] = [];
    for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...await sourceFiles(p));
        else if (p.endsWith('.ts') && !p.endsWith('.d.ts')) out.push(p);
    }
    return out;
}

test('every literal key used in the code exists in the English catalog', async () => {
    const used = new Set<string>();
    for (const f of await sourceFiles(path.join(root, 'src'))) {
        const src = await readFile(f, 'utf8');
        for (const m of src.matchAll(/(?<![\w.])t\(\s*'([^']+)'/g)) used.add(m[1]!);
        for (const m of src.matchAll(/UsageError\(\s*'([^']+)'/g)) used.add(m[1]!);
        // dynamic keys: t(`prefix.${x}`) -> every catalog key with that prefix must exist for known values
        for (const m of src.matchAll(/(?<![\w.])t\(\s*`([\w.]+)\.\$\{/g)) {
            assert.ok(Object.keys(catalogs.en!).some(k => k.startsWith(`${m[1]}.`)), `dynamic prefix ${m[1]}`);
        }
    }
    assert.ok(used.size > 30, 'scanner found keys');
    const missing = [...used].filter(k => !(k in catalogs.en!));
    assert.deepEqual(missing, []);
});

test('lang.origin.* covers every origin', () => {
    for (const o of ['env', 'config', 'system', 'default']) assert.ok(`lang.origin.${o}` in catalogs.en!);
});

test('matchLang', () => {
    assert.equal(matchLang('es_AR.UTF-8'), 'es');
    assert.equal(matchLang('es-MX'), 'es');
    assert.equal(matchLang('ES'), 'es');
    assert.equal(matchLang('en_US'), 'en');
    assert.equal(matchLang('C'), '');
    assert.equal(matchLang('POSIX'), '');
    assert.equal(matchLang('fr_FR'), '');
    assert.equal(matchLang(undefined), '');
});

test('resolveLang priority: env > config > system (first non-empty) > en', () => {
    assert.deepEqual(resolveLang({ SYNCPLAY_MPV_LANG: 'es', LANG: 'en_US' }, 'en'), { code: 'es', origin: 'env' });
    assert.deepEqual(resolveLang({ SYNCPLAY_MPV_LANG: 'xx', LANG: 'en_US' }, 'es'), { code: 'es', origin: 'config' });
    assert.deepEqual(resolveLang({ LC_ALL: '', LC_MESSAGES: 'es_ES.UTF-8', LANG: 'en_US' }), { code: 'es', origin: 'system' });
    assert.deepEqual(resolveLang({ LC_ALL: 'C' }), { code: 'en', origin: 'default' });
    assert.deepEqual(resolveLang({}), { code: 'en', origin: 'default' });
});

test('t replaces only passed vars, falls back to English and then to the key', () => {
    setLang('es');
    try {
        assert.equal(t('osd.member_joined', { name: 'Ana' }), 'Ana se unió');
        assert.equal(t('osd.member_joined'), '{name} se unió');
        assert.equal(t('no.such.key'), 'no.such.key');
        catalogs.es!['test.only_en'] = undefined as unknown as string;
        catalogs.en!['test.only_en'] = 'only {x}';
        assert.equal(t('test.only_en', { x: 1 }), 'only 1');
        catalogs.en!['test.plural'] = { one: '{n} file', other: '{n} files' };
        assert.equal(t('test.plural', { n: 1 }), '1 file');
        assert.equal(t('test.plural', { n: 2 }), '2 files');
    } finally {
        delete catalogs.es!['test.only_en'];
        delete catalogs.en!['test.only_en'];
        delete catalogs.en!['test.plural'];
        setLang('en');
    }
});

test('catalog files on disk are valid JSON in the same key order', async () => {
    const en = JSON.parse(await readFile(path.join(root, 'i18n/en.json'), 'utf8'));
    const es = JSON.parse(await readFile(path.join(root, 'i18n/es.json'), 'utf8'));
    assert.deepEqual(Object.keys(es), Object.keys(en));
});
