declare const __SYNCPLAY_MPV_VERSION__: string | undefined;

/** Replaced at build time by esbuild; "0.0.0-dev" when running from source (tests). */
export const VERSION: string = typeof __SYNCPLAY_MPV_VERSION__ === 'string' ? __SYNCPLAY_MPV_VERSION__ : '0.0.0-dev';
export const CLIENT_NAME = 'syncplay-mpv';
export const TICKS_PER_MS = 10_000;
