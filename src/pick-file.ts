/**
 * Asking for the file with the desktop's own file dialog.
 *
 * mpv has no native file dialog, and neither does this client. Every mpv script that offers one
 * — zenity-open-files, mpvcontextmenu's gui-dialogs, open-dialog — does the same thing: it shells
 * out to zenity, kdialog or yad. That is the trodden path, so this follows it rather than talking
 * to xdg-desktop-portal directly, whose answer arrives as a D-Bus signal on a request object and
 * is a great deal of protocol to get wrong for the same dialog.
 *
 * When there is no desktop (over SSH, say) or none of these is installed, there is no dialog and
 * the caller falls back to asking on the terminal.
 */
import { spawn } from 'node:child_process';

/** How each dialog is asked for one existing file, with a path to start from. */
interface Picker {
    bin: string;
    args(title: string, suggestion: string | null): string[];
}

const PICKERS: Picker[] = [
    {
        bin: 'zenity',
        args: (title, s) => [ '--file-selection', `--title=${title}`, ...(s ? [ `--filename=${s}` ] : []) ]
    },
    {
        // Qt clone of zenity, same arguments; what KDE users without kdialog tend to have.
        bin: 'qarma',
        args: (title, s) => [ '--file-selection', `--title=${title}`, ...(s ? [ `--filename=${s}` ] : []) ]
    },
    {
        bin: 'kdialog',
        args: (title, s) => [ '--title', title, '--getopenfilename', s ?? '.' ]
    },
    {
        bin: 'yad',
        args: (title, s) => [ '--file', `--title=${title}`, ...(s ? [ `--filename=${s}` ] : []) ]
    }
];

/** Nothing to show a dialog on: no desktop, or no dialog program installed. */
export const NO_DIALOG = 'no-dialog';
export type NoDialog = typeof NO_DIALOG;

export interface PickFileDeps {
    /** Runs the dialog; resolves with its stdout and exit code, or null when the binary is absent. */
    run(bin: string, args: string[]): Promise<{ code: number; stdout: string } | null>;
    /** Is there a desktop to put a window on? */
    hasDisplay(): boolean;
}

export const defaultPickFileDeps: PickFileDeps = {
    run: (bin, args) => new Promise(resolve => {
        let child;
        try {
            child = spawn(bin, args, { stdio: [ 'ignore', 'pipe', 'ignore' ] });
        } catch {
            resolve(null);
            return;
        }
        let stdout = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => { stdout += chunk; });
        child.on('error', () => resolve(null));
        child.on('close', code => resolve({ code: code ?? 1, stdout }));
    }),
    hasDisplay: () => Boolean(process.env.WAYLAND_DISPLAY ?? process.env.DISPLAY)
};

/**
 * Opens the desktop's file dialog, starting at `suggestion`.
 * Returns the chosen path, null when the dialog was cancelled, or NO_DIALOG when there is none.
 */
export async function pickFileWithDialog(
    title: string,
    suggestion: string | null,
    deps: PickFileDeps = defaultPickFileDeps
): Promise<string | null | NoDialog> {
    if (!deps.hasDisplay()) return NO_DIALOG;

    for (const picker of PICKERS) {
        const result = await deps.run(picker.bin, picker.args(title, suggestion));
        if (result === null) continue; // not installed; try the next one

        // Every one of them: 0 with the path on stdout, anything else means cancelled or closed.
        const chosen = result.stdout.split('\n')[0]?.trim();
        if (result.code === 0 && chosen) return chosen;
        return null;
    }
    return NO_DIALOG;
}
