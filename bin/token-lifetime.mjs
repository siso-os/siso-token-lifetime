#!/usr/bin/env node
// token-lifetime: a lifetime ledger of the tokens your coding agents use, from every machine's T3 Code server.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ConfigError, defaultConfigPath, expandHome, loadConfig } from "../src/config.mjs";
import { readLedger } from "../src/ledger.mjs";
import { buildReport, formatReport, readBacktrack, tokensText } from "../src/report.mjs";
import { ledgerFiles, problemsIn, readStatus, sync } from "../src/sync.mjs";

const USAGE = `token-lifetime: a lifetime ledger of the tokens your coding agents use

  token-lifetime init                               write a starter config and say what to fill in
  token-lifetime sync [--days N | --since YYYY-MM-DD] [--force]
                                                    ask every machine's T3 Code server, merge, copy to the mirrors
  token-lifetime report [--json]                    lifetime, by year, last 12 months, by machine and provider
  token-lifetime status [--json] [--max-age-hours N]
                                                    the last sync and anything wrong with it (exit 1 when there is)

  --config FILE   the config (default: $TOKEN_LIFETIME_CONFIG, else ~/.config/token-lifetime/config.json)
  --ledger DIR    report or status on a copy of the ledger, with no config (a mirror, another machine)
  --force         sync only: accept a fetch lower than what the ledger holds for a day
`;

const STARTER = {
  ledgerDir: "~/.local/share/token-lifetime",
  machines: [{ name: "this-machine", url: "ws://127.0.0.1:3773", tokenFile: "~/.config/token-lifetime/this-machine.token" }],
  rollups: [],
  mirrors: [],
};

function parseArgs(argv) {
  const takesValue = new Set(["--config", "--ledger", "--days", "--since", "--max-age-hours"]);
  const flags = new Set(["--json", "--force", "--help", "-h", "--version"]);
  const options = { positional: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (takesValue.has(arg)) {
      if (argv[index + 1] === undefined) throw new ConfigError(`${arg} needs a value`);
      options[arg.slice(2)] = argv[(index += 1)];
    } else if (flags.has(arg)) options[arg.replace(/^-+/, "")] = true;
    else if (arg.startsWith("-")) throw new ConfigError(`unknown option ${arg}`);
    else options.positional.push(arg);
  }
  return options;
}

function wholeNumber(value, name) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) < 1) throw new ConfigError(`${name} must be a whole number of at least 1`);
  return Number(value);
}

function ledgerDirFor(options) {
  return options.ledger ? expandHome(options.ledger) : loadConfig(options.config ? expandHome(options.config) : undefined).ledgerDir;
}

function init(options) {
  const path = options.config ? expandHome(options.config) : defaultConfigPath();
  if (existsSync(path)) {
    console.log(`${path} already exists; nothing written.`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(STARTER, null, 2) + "\n");
  console.log(`Wrote ${path}. Next:
  1. On each machine that runs T3 Code, issue a read-only session and save it where "tokenFile" points:
       umask 077; t3 auth session issue --scope diagnostics:read --ttl 3650d --label token-lifetime --token-only > ~/.config/token-lifetime/this-machine.token
  2. Name each machine in the config with its T3 Code address (ws://127.0.0.1:3773 for this one).
  3. token-lifetime sync, then token-lifetime report. Schedule the sync daily (examples/ has systemd and launchd units).`);
}

async function runSync(options) {
  if (options.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(options.since)) throw new ConfigError("--since must be a YYYY-MM-DD day");
  const days = wholeNumber(options.days, "--days");
  if (days !== undefined && options.since !== undefined) throw new ConfigError("give --days or --since, not both");
  const config = loadConfig(options.config ? expandHome(options.config) : undefined);
  const status = await sync(config, { since: options.since, days, force: Boolean(options.force) });
  const machines = Object.entries(status.machines);
  const mirrorsFailed = status.mirrors.filter((mirror) => !mirror.ok);
  console.log(
    `${status.syncedAt} ${machines.map(([name, machine]) => `${name}=${machine.ok ? tokensText(machine.tokens) : "FAILED"}`).join(" ")}` +
      ` ledger=${tokensText(status.ledger.tokens)} rows=${status.ledger.rows} changedDays=${status.ledger.changedDays}` +
      ` keptHigher=${status.ledger.keptHigher} mirrors=${status.mirrors.length - mirrorsFailed.length}/${status.mirrors.length}`,
  );
  const problems = problemsIn(status);
  for (const problem of problems) console.log(`  ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
}

function report(options) {
  const files = ledgerFiles(ledgerDirFor(options));
  const result = buildReport(readLedger(files.ledger), readBacktrack(files.backtrack));
  console.log(options.json ? JSON.stringify(result, null, 2) : formatReport(result));
}

function status(options) {
  const dir = ledgerDirFor(options);
  const files = ledgerFiles(dir);
  const last = readStatus(files.status);
  const maxAgeHours = wholeNumber(options["max-age-hours"], "--max-age-hours") ?? 36;
  const problems = problemsIn(last, { maxAgeHours });
  if (options.json) console.log(JSON.stringify({ ledgerDir: dir, problems, status: last }, null, 2));
  else {
    const ledger = last?.ledger;
    console.log(`Ledger: ${dir}`);
    if (ledger) console.log(`  ${tokensText(ledger.tokens)} tokens in ${ledger.rows} rows, ${ledger.firstDay ?? "-"} to ${ledger.lastDay ?? "-"}`);
    if (last?.syncedAt) console.log(`Last sync: ${last.syncedAt}`);
    for (const [name, machine] of Object.entries(last?.machines ?? {})) {
      console.log(
        machine.ok
          ? `  ${name}: ok, ${tokensText(machine.tokens)} for ${machine.sinceDay}..${machine.untilDay}, ${machine.sourcesOk}/${machine.sources} sources read` +
              (machine.unansweredAccess?.length ? `, T3 is waiting for leave to read ${machine.unansweredAccess.join(", ")}` : "")
          : `  ${name}: FAILED`,
      );
    }
    for (const mirror of last?.mirrors ?? []) console.log(`  ${mirror.type} mirror ${mirror.target}: ${mirror.ok ? "ok" : "FAILED"}`);
    console.log(problems.length ? `Problems:\n${problems.map((problem) => `  ${problem}`).join("\n")}` : "Problems: none");
  }
  if (problems.length > 0) process.exitCode = 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const [command, ...rest] = options.positional;
  if (options.version) {
    console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
    return;
  }
  if (options.help || options.h || command === undefined || command === "help") {
    console.log(USAGE);
    return;
  }
  if (rest.length > 0) throw new ConfigError(`unexpected argument ${rest[0]}`);
  if (command === "init") init(options);
  else if (command === "sync") await runSync(options);
  else if (command === "report") report(options);
  else if (command === "status") status(options);
  else throw new ConfigError(`unknown command ${command}; try --help`);
}

try {
  await main();
} catch (error) {
  console.error(`token-lifetime: ${error instanceof ConfigError ? error.message : (error?.message ?? error)}`);
  process.exitCode = 2;
}
