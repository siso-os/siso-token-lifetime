import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseConfig } from "../src/config.mjs";
import { ROLLUP_MODEL, accountOf, mergeLedger, profileRollups, readLedger, rowsFrom, sumTokens, writeLedger } from "../src/ledger.mjs";
import { bucket, summary } from "./fake-t3.mjs";

const seenAt = "2026-01-02T00:00:00.000Z";
const laptop = { name: "laptop", rollup: null };
const row = (machine, day, tokens, model = "m") => ({ day, machine, provider: "claude", account: "a", source: "s", model, tokens });

test("an account is the home folder that holds the transcripts", () => {
  assert.equal(accountOf("/home/user/.claude/projects"), ".claude");
  assert.equal(accountOf("/home/user/.codex/sessions/"), ".codex");
  assert.equal(accountOf("/home/user/.codex/archived_sessions"), ".codex");
  assert.equal(accountOf("/home/user/.gemini/conversations"), ".gemini");
  assert.equal(accountOf("/home/user/.t3/userdata/providers/antigravity/abc"), "abc");
  assert.equal(accountOf(undefined), "unknown");
});

test("buckets become one row per day, provider, source and model, with every channel summed", () => {
  const totals = { uncachedInputTokens: 1, cachedInputTokens: 20, cacheCreationTokens: 300, outputTokens: 4000, reasoningTokens: 1500 };
  const rows = rowsFrom(
    summary([
      bucket("2026-01-01", "claude", "opus", "/home/user/.claude/projects", 0, { totals, costUsd: 2, records: 3, sessions: 2 }),
      bucket("2026-01-01", "claude", "opus", "/home/user/.claude/projects", 10),
      bucket("2026-01-01", "codex", "gpt", "/home/user/.codex/sessions", 5),
    ]),
    laptop,
    { seenAt },
  );
  assert.equal(rows.length, 2);
  const opus = rows.find((candidate) => candidate.model === "opus");
  assert.deepEqual(
    { ...opus },
    {
      day: "2026-01-01",
      machine: "laptop",
      provider: "claude",
      account: ".claude",
      source: "/home/user/.claude/projects",
      model: "opus",
      input: 11,
      cachedInput: 20,
      cacheWrite: 300,
      output: 4000,
      reasoning: 1500,
      tokens: 4331,
      costUsd: 2 + 10 / 1_000_000,
      records: 4,
      sessions: 3,
      seenAt,
    },
  );
});

test("a rolled-up source keeps its tokens and names no folder and no model", () => {
  const { rollups } = parseConfig({ rollups: [{ name: "Client A", sourcePath: "client-a" }] });
  const rows = rowsFrom(
    summary([
      bucket("2026-01-01", "claude", "opus", "/home/user/.config/claude-CLIENT-A/projects", 100),
      bucket("2026-01-01", "claude", "haiku", "/home/user/.config/claude-client-a/projects", 50),
      bucket("2026-01-01", "codex", "gpt", "/home/user/.config/codex-client-a/sessions", 7),
      bucket("2026-01-01", "claude", "opus", "/home/user/.claude/projects", 1),
    ]),
    laptop,
    { rollups, seenAt },
  );
  const rolled = rows.filter((candidate) => candidate.account === "Client A");
  assert.deepEqual(rolled.map((candidate) => [candidate.provider, candidate.source, candidate.model, candidate.tokens]).sort(), [
    ["claude", "Client A", ROLLUP_MODEL, 150],
    ["codex", "Client A", ROLLUP_MODEL, 7],
  ]);
  assert.ok(!JSON.stringify(rolled).includes("client-a"), "no folder name survives a rollup");
  assert.equal(rows.length, 3);
});

test("a machine that belongs to a rollup rolls up everything it reports", () => {
  const rows = rowsFrom(summary([bucket("2026-01-01", "claude", "opus", "/home/user/.claude/projects", 9)]), { name: "their-box", rollup: "Client B" }, { seenAt });
  assert.deepEqual([rows[0].account, rows[0].source, rows[0].model, rows[0].machine], ["Client B", "Client B", ROLLUP_MODEL, "their-box"]);
});

test("a rollup can name a T3 provider instance, which T3 files under the hash of its id", () => {
  const t3Home = mkdtempSync(join(tmpdir(), "token-lifetime-t3-"));
  mkdirSync(join(t3Home, "userdata"));
  writeFileSync(
    join(t3Home, "userdata", "settings.json"),
    JSON.stringify({ providerInstances: { geminiClient: { displayName: "CLIENT A · Gemini" }, geminiMine: { displayName: "Mine · Gemini" } } }),
  );
  const { rollups } = parseConfig({ rollups: [{ name: "Client A", instanceName: "^client a\\b" }] });
  const profiles = profileRollups(t3Home, rollups);
  const hash = (id) => createHash("sha256").update(id).digest("hex");
  const rows = rowsFrom(
    summary([
      bucket("2026-01-01", "antigravity", "gemini", `${t3Home}/userdata/providers/antigravity/${hash("geminiClient")}/conversations`, 40),
      bucket("2026-01-01", "antigravity", "gemini", `${t3Home}/userdata/providers/antigravity/${hash("geminiMine")}/conversations`, 2),
    ]),
    laptop,
    { rollups, profiles, seenAt },
  );
  assert.deepEqual(Object.fromEntries(rows.map((candidate) => [candidate.account, candidate.tokens])), {
    "Client A": 40,
    [hash("geminiMine")]: 2,
  });
});

test("a rollup by instance name also matches custom homePath and env directories across machines", () => {
  const t3Home = mkdtempSync(join(tmpdir(), "token-lifetime-t3-homes-"));
  mkdirSync(join(t3Home, "userdata"));
  writeFileSync(
    join(t3Home, "userdata", "settings.json"),
    JSON.stringify({
      providerInstances: {
        claudeClient: {
          displayName: "CLIENT A · Claude Seat",
          config: { homePath: "~/.config/seat-hub/claude-partner" },
        },
        codexClient: {
          displayName: "CLIENT A · Codex Seat",
          environment: [{ name: "CODEX_HOME", value: "/srv/seats/codex-partner" }],
        },
        claudeMine: {
          displayName: "Mine · Claude",
          config: { homePath: "~/.config/seat-hub/claude-mine" },
        },
      },
    }),
  );
  const { rollups } = parseConfig({ rollups: [{ name: "Client A", instanceName: "^client a\\b" }] });
  const profiles = profileRollups(t3Home, rollups);
  const rows = rowsFrom(
    summary([
      bucket("2026-01-01", "claude", "opus", "/home/user/.config/seat-hub/claude-partner/projects", 30),
      bucket("2026-01-01", "codex", "gpt", "/srv/seats/codex-partner/archived_sessions", 15),
      bucket("2026-01-01", "claude", "opus", "/home/user/.config/seat-hub/claude-mine/projects", 5),
    ]),
    laptop,
    { rollups, profiles, seenAt },
  );
  assert.deepEqual(
    rows.map((candidate) => [candidate.provider, candidate.account, candidate.model, candidate.tokens]).sort(),
    [
      ["claude", "Client A", ROLLUP_MODEL, 30],
      ["claude", "claude-mine", "opus", 5],
      ["codex", "Client A", ROLLUP_MODEL, 15],
    ],
  );
  assert.ok(!JSON.stringify(rows).includes("claude-partner"), "no custom partner folder survives a rollup");
  assert.ok(!JSON.stringify(rows).includes("codex-partner"), "no env partner folder survives a rollup");
});

test("a rollup by instance name stops when T3's settings cannot be read, so the wall never fails open", () => {
  const { rollups } = parseConfig({ rollups: [{ name: "Client A", instanceName: "client" }] });
  assert.throws(() => profileRollups(join(tmpdir(), "token-lifetime-no-such-home"), rollups), /needs .*settings\.json/);
  assert.equal(profileRollups(join(tmpdir(), "token-lifetime-no-such-home"), []).size, 0);
});

test("an answer that is not a usage summary never reaches the ledger", () => {
  assert.throws(() => rowsFrom({ contractVersion: 9 }, laptop, { seenAt }), /no usage buckets \(contract version 9\)/);
  assert.throws(() => rowsFrom(summary([bucket("01/02/2026", "claude", "m", "/p", 1)]), laptop, { seenAt }), /bad day/);
  assert.throws(() => rowsFrom(summary([bucket("2026-01-01", "claude", "", "/p", 1)]), laptop, { seenAt }), /no model/);
  for (const bad of [-1, 1.5, Number.NaN, "7", null, undefined]) {
    assert.throws(() => rowsFrom(summary([bucket("2026-01-01", "claude", "m", "/p", bad)]), laptop, { seenAt }), /bad uncachedInputTokens/);
  }
});

test("a day is replaced as a whole, and only by a fetch with at least as many tokens", () => {
  const kept = [row("laptop", "2026-01-01", 100, "old-name"), row("laptop", "2026-01-02", 50), row("mini", "2026-01-01", 7)];
  const fresh = [row("laptop", "2026-01-01", 60, "new-a"), row("laptop", "2026-01-01", 40, "new-b"), row("laptop", "2026-01-02", 49), row("laptop", "2026-01-03", 5)];
  const merged = mergeLedger(kept, fresh);
  assert.equal(merged.changedDays, 1, "only the new day counts as changed");
  assert.equal(merged.keptHigher, 1, "the lower fetch for 2 Jan is refused");
  assert.deepEqual(
    merged.rows.map((candidate) => [candidate.day, candidate.machine, candidate.model, candidate.tokens]),
    [
      ["2026-01-01", "laptop", "new-a", 60],
      ["2026-01-01", "laptop", "new-b", 40],
      ["2026-01-01", "mini", "m", 7],
      ["2026-01-02", "laptop", "m", 50],
      ["2026-01-03", "laptop", "m", 5],
    ],
  );
  assert.equal(sumTokens(merged.rows), 100 + 7 + 50 + 5);
});

test("no sequence of syncs lowers the ledger, and --force is the one way to accept a lower day", () => {
  let rows = [];
  let total = 0;
  for (const tokens of [10, 30, 20, 0, 30, 31, 5]) {
    rows = mergeLedger(rows, [row("laptop", "2026-01-01", tokens)]).rows;
    assert.ok(sumTokens(rows) >= total);
    total = sumTokens(rows);
  }
  assert.equal(total, 31);
  assert.equal(sumTokens(mergeLedger(rows, []).rows), 31, "a fetch with nothing in it changes nothing");
  const forced = mergeLedger(rows, [row("laptop", "2026-01-01", 5)], { force: true });
  assert.deepEqual([sumTokens(forced.rows), forced.changedDays, forced.keptHigher], [5, 1, 0]);
});

test("the ledger reads back what was written, and a damaged line stops the read", () => {
  const dir = mkdtempSync(join(tmpdir(), "token-lifetime-ledger-"));
  const file = join(dir, "daily.jsonl");
  assert.deepEqual(readLedger(file), []);
  const rows = [row("laptop", "2026-01-01", 1), row("laptop", "2026-01-02", 2)];
  writeLedger(file, rows);
  assert.deepEqual(readLedger(file), rows);
  writeFileSync(file, `${JSON.stringify(rows[0])}\n{"day":"2026-01-02","machine":"laptop","tok`);
  assert.throws(() => readLedger(file), /line 2 is not a ledger row/);
  writeFileSync(file, `${JSON.stringify({ ...rows[0], tokens: "many" })}\n`);
  assert.throws(() => readLedger(file), /line 1 is not a ledger row/);
});
