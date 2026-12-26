> [!IMPORTANT]
> **Moved to [siso-os/agent-os](https://github.com/siso-os/agent-os)** (MIT).
> This repository has been consolidated into [`work/token-meter/`](https://github.com/siso-os/agent-os/tree/main/work/token-meter).
> Consolidated commit pinned in [`SOURCES.json`](https://github.com/siso-os/agent-os/blob/main/SOURCES.json): [`ead382ed4c`](https://github.com/siso-os/siso-token-lifetime/commit/ead382ed4c0868ad5cc9cc0f64d7fa263a283b20).
> Active development, issues, and pull requests now live in `siso-os/agent-os`; this legacy repository is frozen for archival.

<p align="center">
  <a href="https://token-lifetime.sisolabs.space/"><img src="./assets/banner.webp" width="820" alt="SISO Token Lifetime: every token your agents ever used, in one ledger that only grows."></a>
</p>

# SISO Token Lifetime (`token-lifetime`)

![token-lifetime sync and report in a terminal, on sample data](./assets/hero.svg)

**A lifetime ledger of the tokens your coding agents use. Every machine's daily T3 Code usage goes into one file that only grows.**

[T3 Code](https://github.com/pingdotgg/t3code) already counts what Claude Code, Codex and its other agents use: it reads their transcripts, counts each call once and prices it. Its Usage page shows one machine, and by default the last 92 days. `token-lifetime` asks each of your machines for those daily numbers and keeps them for good.

No dependencies beyond Node.js 22. It reads token counts and costs only, never a prompt or a reply.

<!-- siso-bigger:start siso-token-lifetime. Written by bigger.py from bigger.json in SISO's platform repo. Edit it there, not here. -->
## The bigger picture

<a href="https://www.sisolabs.space/ecosystem/zoom/#siso-token-lifetime"><picture><source media="(max-width: 600px)" srcset="https://www.sisolabs.space/ecosystem/zoom/siso-token-lifetime-phone.svg"><img src="https://www.sisolabs.space/ecosystem/zoom/siso-token-lifetime.svg" width="820" alt="A slow zoom out from Token Lifetime, to the part of SISO it belongs to, to all seven parts, to every kind of business."></picture></a>

Agents are going to run a lot of the world's businesses. They'll need software that's right, tools they can trust, and somewhere to look things up. We build those parts, in the open where we can, and each one makes the others better. The aim: any business says how it works, and gets a system of its own.

| | Token Lifetime |
|---|---|
| **Where it fits** | One of eight tools in Agent Kit, which makes the agents good. |
| **Today** | One count of every token your agents have used, on every machine, in a file that only grows. |
| **At 100 times the size** | Any company can see what its agents cost, and what it got for the money, job by job. |
| **The impossible job** | You know what a job will cost before it starts, and it costs less every month. |

The last two rows are where we're heading, not what it does yet. [See how all the parts fit together](https://www.sisolabs.space/ecosystem/).
<!-- siso-bigger:end -->

## Why keep a ledger

- **History disappears.** Agent tools delete old transcripts, and T3 Code's own history lives in a cache that a reset empties. A number that was true last month can be gone today.
- **Usage is spread out.** A laptop, a desktop and a build server each know only their own share.
- **A total needs one rule.** Here it is: one row per day, machine, provider, account and model, and a day is never lowered.

## Quickstart

```bash
git clone https://github.com/siso-os/siso-token-lifetime.git
cd siso-token-lifetime
./bin/token-lifetime.mjs init          # writes ~/.config/token-lifetime/config.json
```

On every machine that runs T3 Code, issue a read-only session and keep it in a file only you can read:

```bash
umask 077
t3 auth session issue --scope diagnostics:read --ttl 3650d --label token-lifetime --token-only \
  > ~/.config/token-lifetime/this-machine.token
```

Then:

```bash
./bin/token-lifetime.mjs sync          # ask every machine, merge, copy to the mirrors
./bin/token-lifetime.mjs report        # lifetime, by year, last 12 months, by machine and provider
./bin/token-lifetime.mjs status        # the last sync and anything wrong with it
```

The first sync asks for everything T3 Code still holds. Run the sync every day after that; [Run it daily](#run-it-daily) has the units.

## Commands

| Command | What it does |
|---|---|
| `init` | Writes a starter config and prints the steps above. Never overwrites one. |
| `sync [--days N \| --since YYYY-MM-DD] [--force]` | Asks each machine's T3 Code server for its daily usage, merges it into the ledger, copies the ledger to the mirrors and writes `status.json`. Exits 1 when a machine or a mirror failed; the ledger is still written. |
| `report [--json]` | Lifetime total, by year, the last 12 months, by machine and by provider. A price covers ledger rows only. |
| `status [--json] [--max-age-hours N]` | The last sync, per machine and mirror. Exits 1 when something failed, the last sync is older than 36 hours, or T3 Code shows over 5% less than the ledger holds for a machine. |

`--config FILE` names another config (or set `TOKEN_LIFETIME_CONFIG`). `--ledger DIR` runs `report` or `status` on any copy of the ledger folder with no config at all, which is how another machine reads a mirror.

## The config

`~/.config/token-lifetime/config.json`. A full example is in [`examples/config.example.json`](examples/config.example.json).

```json
{
  "ledgerDir": "~/.local/share/token-lifetime",
  "machines": [
    { "name": "laptop", "url": "ws://127.0.0.1:3773", "tokenFile": "~/.config/token-lifetime/laptop.token" },
    { "name": "studio", "url": "wss://studio.example.ts.net:3773", "tokenFile": "~/.config/token-lifetime/studio.token" }
  ],
  "rollups": [{ "name": "Client A", "sourcePath": "client-a" }],
  "mirrors": [
    { "type": "git", "dir": "~/code/token-ledger-data" },
    { "type": "scp", "target": "nas:/volume1/backups/token-ledger" }
  ]
}
```

| Key | Meaning |
|---|---|
| `ledgerDir` | Where `daily.jsonl`, `status.json` and the optional `backtrack.json` live. |
| `machines[]` | `name` (yours to choose, used in every row), `url` (the T3 Code server, `ws://` or `wss://`), `tokenFile` (the session from the step above). Optional `rollup`: everything this machine reports belongs to that rollup. |
| `rollups[]` | See [Rollups](#rollups). |
| `mirrors[]` | See [Mirrors](#mirrors). |
| `windowDays` | Days each daily sync re-reads. Default 14. |
| `catchUpDays` | How far back a first sync, or a sync after a long gap, reaches. Default 92, T3 Code's default history. |
| `timeoutMinutes` | How long to wait for one machine's answer. Default 20; a cold T3 Code cache takes a while. A machine that does not accept the connection within 60 seconds is given up on at once. |
| `t3Home` | This machine's T3 Code folder, for rollups by `instanceName`. Default `~/.t3`. |

One machine can collect for all of them, as long as it can reach each T3 Code server. A private network such as Tailscale, or an SSH tunnel to `127.0.0.1`, both work.

## How the ledger stays true

- **A machine's day is replaced as a whole, and only by a fetch with at least as many tokens.** A renamed model or folder cannot count twice. A transcript deleted later cannot lower a day already recorded. `status.json` counts the lower fetches it refused as `keptHigher`.
- **An account that drops out is reported.** T3 Code reads only the accounts that are switched on, at the folder they use today. Switch one off or move it and its history leaves T3's Usage page; the ledger keeps it. `belowLedger` in `status.json` is how much a machine no longer shows. To bring a moved folder back to the page, link it into the `projects` folder of an account that is on.
- **Days are UTC days**, on every machine, so a row means the same thing wherever it was collected.
- **A gap closes by itself.** Each machine's window reaches back to the day before its last good sync, up to `catchUpDays`. A collector that was off for a month asks for that month.
- **A damaged ledger stops the sync.** If a line of `daily.jsonl` cannot be read, nothing is written, so a short history never replaces a long one. Restore the file from a mirror.
- **A bad answer never gets in.** Token counts that are not whole, non-negative numbers stop that machine's sync.
- **`--force` is the one way down.** `sync --force --since DAY` accepts a lower fetch, for a day you know was recorded wrong.

Each row is one JSON line:

```json
{"day":"2026-03-31","machine":"laptop","provider":"claude","account":".claude","source":"/home/you/.claude/projects","model":"claude-opus-5","input":1200,"cachedInput":880000,"cacheWrite":41000,"output":9000,"reasoning":2100,"tokens":931200,"costUsd":1.42,"records":57,"sessions":3,"seenAt":"2026-04-01T06:40:02.118Z"}
```

`tokens` is input, cached input, cache writes and output added together. `reasoning` is already inside `output`. `costUsd` is T3 Code's price at list rates, not a bill.

## Rollups

Some seats belong to a client or a partner. A rollup keeps their tokens in your lifetime total and records nothing else about them: one row per day and provider, with no folder and no model.

```json
"rollups": [
  { "name": "Client A", "sourcePath": "client-a" },
  { "name": "Client B", "instanceName": "^CLIENT B\\b" }
]
```

- `sourcePath` is a regular expression, matched without regard to case against the folder T3 Code read (for example `~/.config/claude-client-a/projects`).
- `instanceName` matches the display name of a provider instance in this machine's T3 Code settings, covering both T3's hashed profile folders and any custom `homePath` or provider environment directory (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GROK_HOME`).
- `"rollup": "Client C"` on a machine rolls up everything that machine reports.

A rollup is a wall, so it fails closed: if `instanceName` is used and T3 Code's settings cannot be read, the sync stops.

## Mirrors

After every sync the ledger (and `backtrack.json`, when present) is copied to each mirror.

- **`git`**: `dir` is a clone of a repository you can push to. The sync commits the ledger's own files there, nothing else in the checkout, and pushes. A private repository gives you an off-machine copy and a history of every change. Set `"push": false` to commit only.
- **`scp`**: `target` is `host:/folder`, reached with your SSH config.

A mirror that fails is reported and does not stop the sync or the other mirrors.

## History the ledger does not hold

The ledger starts on the day of your first sync, minus what T3 Code still held. Usage it cannot reach, such as transcripts archived before that day or kept from a machine that is gone, can be added as `backtrack.json` in the ledger folder:

```json
{
  "note": "Counted from archived transcripts; each call once.",
  "months": {
    "2025-07": { "tokens": 1250000000, "byProvider": { "claude": 1000000000, "codex": 250000000 } }
  }
}
```

`report` adds these months to the ledger's. Measuring them is your job, and two rules decide whether the number is true:

- **Only what the ledger does not hold.** A month in the backtrack that repeats ledger usage is counted twice.
- **Each request once.** Transcripts repeat themselves. A resumed or forked session carries its parent's history, and a Codex rollout reports running totals that a fork inherits. Count each request's own usage, as T3 Code's reader does, and not the growth of a running total.

## Run it daily

- **Linux:** copy [`examples/systemd/`](examples/systemd) to `~/.config/systemd/user/`, set the path in the service, then `systemctl --user enable --now token-lifetime.timer`. The timer is persistent, so a machine that was off runs the sync when it wakes.
- **macOS:** copy [`examples/launchd/dev.token-lifetime.plist`](examples/launchd/dev.token-lifetime.plist) to `~/Library/LaunchAgents/`, set the path, then `launchctl load` it.

Once a day is the least it needs. A sync also makes T3 Code read each machine's transcripts, so a timer that runs more often, `OnCalendar=hourly` for instance, reads a Codex session before it is archived (see below). Syncing often is safe: a day is replaced only by a fetch with at least as many tokens.

`token-lifetime status` exits 1 when a sync failed or went stale, so it fits any monitor.

## What it cannot see

- Usage that never reached a machine with T3 Code: chat apps, a phone, API keys used from a server.
- Transcripts deleted before the first sync, unless you add them as a backtrack.
- Codex sessions archived before T3 Code read them. T3 Code reads Codex's `sessions` folder, not `archived_sessions`. What it has read it keeps, and so does the ledger, so only a session archived between two reads is lost: an hourly sync loses less than a daily one.
- Anything T3 Code has not been allowed to read. `status` names the providers it is waiting on.

It speaks to T3 Code's own WebSocket API (`server.getUsageSummary`, usage contract 6). That API is T3 Code's to change; when it does, the sync fails with T3's answer instead of writing a guess.

## Develop

```bash
node --test tests/*.test.mjs
```

The tests run offline against a stand-in T3 Code server in `tests/fake-t3.mjs`.

## Licence

MIT. Part of [SISO OS](https://github.com/siso-os).

<!-- siso-os:ask -->
---

Want this set up for your business? [Talk to us](https://www.sisolabs.space/book-demo/?for=software&from=siso-token-lifetime)
<!-- /siso-os:ask -->
