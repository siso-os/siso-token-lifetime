import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bucket, fakeT3, success, summary } from "./fake-t3.mjs";

const BIN = fileURLToPath(new URL("../bin/token-lifetime.mjs", import.meta.url));
const today = new Date().toISOString().slice(0, 10);

function run(args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [BIN, ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stdout, stderr }),
    );
  });
}

test("init writes a starter config once; sync, report and status then work from it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "token-lifetime-cli-"));
  const configFile = join(dir, "config", "config.json");
  const env = { TOKEN_LIFETIME_CONFIG: configFile };
  const first = await run(["init"], env);
  assert.equal(first.code, 0);
  assert.match(first.stdout, /t3 auth session issue --scope diagnostics:read/);
  assert.deepEqual(JSON.parse(readFileSync(configFile, "utf8")).machines[0].url, "ws://127.0.0.1:3773");
  assert.match((await run(["init"], env)).stdout, /already exists; nothing written/);

  const server = await fakeT3({ answer: () => success(summary([bucket(today, "claude", "opus", "/home/u/.claude/projects", 2_500_000)])) });
  try {
    const tokenFile = join(dir, "t3.token");
    writeFileSync(tokenFile, "good-token\n", { mode: 0o600 });
    writeFileSync(configFile, JSON.stringify({ ledgerDir: join(dir, "ledger"), t3Home: dir, machines: [{ name: "laptop", url: server.url, tokenFile }] }));

    const synced = await run(["sync"], env);
    assert.equal(synced.code, 0, synced.stderr + synced.stdout);
    assert.match(synced.stdout, / laptop=2\.50M ledger=2\.50M rows=1 changedDays=1 keptHigher=0 mirrors=0\/0\n$/);

    const report = await run(["report", "--json"], env);
    assert.equal(JSON.parse(report.stdout).lifetimeTokens, 2_500_000);
    assert.match((await run(["report"], env)).stdout, /^Lifetime: 2\.50M tokens/);

    const status = await run(["status"], env);
    assert.equal(status.code, 0);
    assert.match(status.stdout, /laptop: ok, 2\.50M for .*, 1\/2 sources read\nProblems: none\n$/);

    // A copy of the ledger folder is enough to report on, with no config at all.
    const copy = join(dir, "copy");
    cpSync(join(dir, "ledger"), copy, { recursive: true });
    const elsewhere = await run(["report", "--json", "--ledger", copy], { TOKEN_LIFETIME_CONFIG: join(dir, "absent.json") });
    assert.equal(JSON.parse(elsewhere.stdout).lifetimeTokens, 2_500_000);
  } finally {
    await server.close();
  }

  // The server is gone: the sync fails loudly, the ledger stays, and status says what is wrong.
  const failed = await run(["sync"], env);
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, / laptop=FAILED ledger=2\.50M /);
  assert.match(failed.stdout, /\n  laptop: .*\(last good day: \d{4}-\d{2}-\d{2}\)\n$/);
  assert.equal((await run(["status"], env)).code, 1);
  assert.equal(JSON.parse((await run(["report", "--json"], env)).stdout).lifetimeTokens, 2_500_000);
});

test("mistakes on the command line exit 2 with one plain line", async () => {
  const none = { TOKEN_LIFETIME_CONFIG: join(tmpdir(), "token-lifetime-no-such-config.json") };
  for (const [args, message] of [
    [["sync", "--since", "yesterday"], /--since must be a YYYY-MM-DD day/],
    [["sync", "--days", "0"], /--days must be a whole number of at least 1/],
    [["sync", "--days"], /--days needs a value/],
    [["sync", "--days", "3", "--since", "2026-01-01"], /give --days or --since, not both/],
    [["sync", "--fast"], /unknown option --fast/],
    [["report", "extra"], /unexpected argument extra/],
    [["compact"], /unknown command compact/],
    [["report"], /no config at .*run "token-lifetime init"/],
  ]) {
    const result = await run(args, none);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.stderr, message);
    assert.equal(result.stderr.trim().split("\n").length, 1);
  }
  assert.match((await run([], none)).stdout, /^token-lifetime: a lifetime ledger/);
  assert.match((await run(["--version"], none)).stdout, /^\d+\.\d+\.\d+\n$/);
  assert.equal(existsSync(none.TOKEN_LIFETIME_CONFIG), false);
});
