# token-lifetime

**In one line:** a lifetime ledger of the tokens coding agents use: `sync` asks every machine's T3 Code server for its
daily usage and merges it into one file that only grows; `report` gives the lifetime total.

| Door | |
|---|---|
| Run it | `bin/token-lifetime.mjs init \| sync \| report \| status` ([README](README.md)) |
| Check | `npm test` (`node --test tests/*.test.mjs`): offline, against the stand-in server in `tests/fake-t3.mjs` |
| Needs | Node.js 22 or newer and git; no packages |
| Public copy | `siso-os/siso-token-lifetime`, made from this folder by the release desk; never edited there |

## The rules the code keeps

Change one only with its test, and say so in the README's "How the ledger stays true".

1. A machine's day is replaced as a whole, and only by a fetch with at least as many tokens (`mergeLedger`). `--force`
   is the one exception.
2. Days are UTC days. The time zone is not a setting: a ledger that changed zone would count a boundary twice.
3. A ledger line that cannot be read stops the sync before anything is written (`readLedger`).
4. A token count that is not a whole, non-negative number stops that machine's sync (`rowsFrom`).
5. A rollup records the rollup's name, the provider and the totals, and nothing else. It fails closed.
6. A mirror commits only the ledger's own files and never stops the sync.
7. No prompt, reply, file path inside a project or credential is read, printed or stored. Token files are read and
   sent to their own server only.

## Where things are

- `src/t3.mjs` is the only code that talks to T3 Code (`server.getUsageSummary` over its WebSocket). When T3 changes
  that API, fix it here and in `tests/fake-t3.mjs` together.
- `src/ledger.mjs` holds the row shape, `src/merge.mjs` the merge (the product page runs it in the browser); `src/sync.mjs` the windows and `status.json`;
  `src/mirror.mjs` scp and git; `src/report.mjs` the totals and the text; `src/config.mjs` every config check.
- `assets/hero.svg` is drawn from the real `report` output on sample data. Redraw it when the report's text changes.
- `site/` is the product page: words in `page.json`, moving pictures in `scenes.js`, made by `packages/labs-frame/page.mjs`.
  `wrangler deploy` there prints and publishes it. Its numbers are made up and say so. `examples/` holds a full config and the daily units.

Keep this folder free of anyone's real machine names, addresses, seat names and numbers: a private install is a
config file and a token file, and both live outside it.
