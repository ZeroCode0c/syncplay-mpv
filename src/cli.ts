import { main } from './commands.ts';
import { parseInviteUrl, redeemInvite, sharedCore } from './core.ts';

main(process.argv.slice(2), { core: sharedCore, parseInviteUrl, redeemInvite }).then(
    code => process.exit(code),
    err => {
        process.stderr.write(`${(err as Error).stack ?? String(err)}\n`);
        process.exit(1);
    }
);
