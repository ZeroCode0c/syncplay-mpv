/**
 * Which copy to play.
 *
 * The server knows where *it* keeps the item, and on a machine that is also the server that is
 * almost always the right answer — so it is offered as a suggestion. It is only a suggestion:
 * anybody can point this at a copy of their own, wherever they keep it, and anybody can decline
 * a local copy altogether and watch the server's stream.
 */
import { t } from './i18n.ts';

export interface ChooseFileDeps {
    /** Where the server keeps the item, when it will say and the file is here. */
    suggest(itemId: string): Promise<string | null>;
    /** Asks a question; null when there is nobody to answer. */
    ask(question: string): Promise<string | null>;
    exists(path: string): boolean;
    /** Where to write what the user needs to read before answering. */
    write(text: string): void;
}

/** What the user can type to watch the server's stream rather than a local copy. */
const STREAM_ANSWERS = [ '-', 'stream' ];
const MAX_TRIES = 3;

export interface ChooseFileOptions {
    itemId?: string;
    /** Already decided on the command line: nothing to ask. */
    file?: string;
    interactive: boolean;
}

/**
 * Returns the local file to play, or null to let the server stream it.
 * Never throws for an answer it does not like: it says why and asks again.
 */
export async function chooseFile(opts: ChooseFileOptions, deps: ChooseFileDeps): Promise<string | null> {
    if (opts.file) return opts.file;
    if (!opts.interactive) return null;

    const suggestion = opts.itemId ? await deps.suggest(opts.itemId).catch(() => null) : null;
    if (suggestion) deps.write(`${t('choose.suggestion', { path: suggestion })}\n`);

    for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
        const answer = (await deps.ask(t(suggestion ? 'choose.prompt_with_suggestion' : 'choose.prompt')))?.trim();
        if (answer === null || answer === undefined) return suggestion ?? null;
        if (!answer) return suggestion ?? null;
        if (STREAM_ANSWERS.includes(answer.toLowerCase())) return null;

        const path = answer.replace(/^~(?=\/)/, process.env.HOME ?? '~');
        if (deps.exists(path)) return path;
        deps.write(`${t('choose.not_found', { path })}\n`);
    }
    // Out of tries: the stream always works, and the group is better joined than not.
    deps.write(`${t('choose.giving_up')}\n`);
    return null;
}
