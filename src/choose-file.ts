/**
 * Which copy to play.
 *
 * The desktop's own file dialog does the asking whenever there is one, because hunting for a file
 * by typing its path is no way to find a file. The dialog opens on the path the server keeps the
 * item at, so the usual answer is one click — and any other copy, anywhere, is a click away too.
 *
 * Only with no desktop to put a window on (over SSH, say) does it ask on the terminal.
 */
import { t } from './i18n.ts';
import { NO_DIALOG, pickFileWithDialog, type NoDialog } from './pick-file.ts';

export interface ChooseFileDeps {
    /** Where the server keeps the item, when it will say and the file is here. */
    suggest(itemId: string): Promise<string | null>;
    /** Asks a question; null when there is nobody to answer. */
    ask(question: string): Promise<string | null>;
    exists(path: string): boolean;
    /** Where to write what the user needs to read before answering. */
    write(text: string): void;
    /** Opens the desktop's file dialog; injected so the terminal path can be tested on its own. */
    pick?(title: string, suggestion: string | null): Promise<string | null | NoDialog>;
}

/** What the user can type to watch the server's stream rather than a local copy. */
const STREAM_ANSWERS = [ '-', 'stream' ];
const MAX_TRIES = 3;

export interface ChooseFileOptions {
    itemId?: string;
    /** Where this person keeps their own copies: the dialog's second choice of folder. */
    mediaDir?: string;
    /** Already decided on the command line: nothing to ask. */
    file?: string;
    /** Is there a terminal to type into? Only the fallback needs one; a dialog does not. */
    interactive: boolean;
}

/**
 * Returns the local file to play, or null to let the server stream it.
 * Never throws for an answer it does not like: it says why and asks again.
 */
export async function chooseFile(opts: ChooseFileOptions, deps: ChooseFileDeps): Promise<string | null> {
    if (opts.file) return opts.file;

    const suggestion = opts.itemId ? await deps.suggest(opts.itemId).catch(() => null) : null;

    const pick = deps.pick ?? ((title, start) => pickFileWithDialog(title, start));
    const picked = await pick(t('choose.dialog_title'), startAt(opts, suggestion, deps)).catch(() => NO_DIALOG);
    if (picked !== NO_DIALOG) {
        // Cancelling is an answer: no local copy, so the server streams it. Said in the title.
        if (picked === null) deps.write(`${t('choose.cancelled')}\n`);
        return picked;
    }

    // No dialog, so it has to be typed — and only somebody at a terminal can type.
    if (!opts.interactive) return null;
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

/**
 * Where the dialog opens, best first: the very file the server keeps, so accepting is one click;
 * failing that the folder this person keeps their own copies in; failing that, wherever the
 * dialog would open on its own. A folder is handed over with a trailing slash, which is what
 * tells these dialogs to open *inside* it rather than to select it.
 */
function startAt(opts: ChooseFileOptions, suggestion: string | null, deps: ChooseFileDeps): string | null {
    if (suggestion) return suggestion;
    const mine = opts.mediaDir?.trim();
    if (mine && deps.exists(mine)) return mine.endsWith('/') ? mine : `${mine}/`;
    return null;
}
