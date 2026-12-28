import en from '../i18n/en.json' with { type: 'json' };
import es from '../i18n/es.json' with { type: 'json' };

export type CatalogValue = string | { one: string; other: string };
export type Catalog = Record<string, CatalogValue>;
export type LangOrigin = 'env' | 'config' | 'system' | 'default';

export const catalogs: Record<string, Catalog> = { en, es };
export const BASE_LANG = 'en';

let current = BASE_LANG;

export function available(): string[] {
    return Object.keys(catalogs);
}

export function languageName(code: string): string {
    const name = catalogs[code]?.['_meta.name'];
    return typeof name === 'string' ? name : code;
}

/** "es_AR.UTF-8", "es-MX", "ES" -> "es"; "C", "POSIX", unknown -> "". */
export function matchLang(tag: string | undefined | null): string {
    if (!tag) return '';
    const code = tag.trim().toLowerCase().split(/[._@-]/)[0] ?? '';
    if (code === 'c' || code === 'posix') return '';
    return code in catalogs ? code : '';
}

/** Priority: SYNCPLAY_MPV_LANG -> saved config -> LC_ALL/LC_MESSAGES/LANG (first non-empty) -> en. */
export function resolveLang(env: NodeJS.ProcessEnv, saved?: string): { code: string; origin: LangOrigin } {
    const fromEnv = matchLang(env.SYNCPLAY_MPV_LANG);
    if (fromEnv) return { code: fromEnv, origin: 'env' };
    const fromCfg = matchLang(saved);
    if (fromCfg) return { code: fromCfg, origin: 'config' };
    const sys = [env.LC_ALL, env.LC_MESSAGES, env.LANG].find(v => v && v.length > 0);
    const fromSys = matchLang(sys);
    if (fromSys) return { code: fromSys, origin: 'system' };
    return { code: BASE_LANG, origin: 'default' };
}

export function setLang(code: string): void {
    current = code in catalogs ? code : BASE_LANG;
}

export function getLang(): string {
    return current;
}

function lookup(key: string, vars: Record<string, unknown>): string | undefined {
    for (const code of [current, BASE_LANG]) {
        const v = catalogs[code]?.[key];
        if (typeof v === 'string') return v;
        if (v && typeof v === 'object') return Number(vars.n) === 1 ? v.one : v.other;
    }
    return undefined;
}

/** Translates `key`, replacing only the {vars} that are passed. Missing keys fall back to English, then to the key. */
export function t(key: string, vars: Record<string, unknown> = {}): string {
    const text = lookup(key, vars) ?? key;
    return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}
