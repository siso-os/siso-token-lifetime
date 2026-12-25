import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseConfig } from "../src/config.mjs";
import { readLedger, sumTokens } from "../src/ledger.mjs";
import { ledgerFiles, problemsIn, readStatus, sinceDayFor, sync } from "../src/sync.mjs";
import { bucket, fakeT3, success, summary } from "./fake-t3.mjs";

const NOON = (day) => Date.parse(`${day}T12:00:00Z`);

function setup(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "token-lifetime-sync-"));
  const tokenFile = join(dir, "t3.token");
  writeFileSync(tokenFile, "good-token\n", { mode: 0o600 });
  const config = (machines) => parseConfig({ ledgerDir: join(dir, "ledger"), t3Home: join(dir, "no-t3"), machines, ...extra });
  return { dir, tokenFile, config };
}

function git(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
}

test("the usual window is the last 14 days; a gap or a first contact reaches further back, up to the catch-up limit", () => {
  const span = { today: "2026-03-31", windowDays: 14, catchUpDays: 92 };
  assert.equal(sinceDayFor("2026-03-30", span), "2026-03-18");
  assert.equal(sinceDayFor("2026-03-19", span), "2026-03-18");
  assert.equal(sinceDayFor("2026-03-01", span), "2026-02-28", "a month off: from the day before the last good sync");
  assert.equal(sinceDayFor("2025-06-01", span), "2025-12-30", "a year off: T3 holds no more than the catch-up limit");
  assert.equal(sinceDayFor(null, span), "2025-12-30", "first contact: everything T3 may hold");
});

test("a sync writes the ledger and its status, and later syncs only ever add", async () => {
  const { tokenFile, config } = setup();
  let reply = summary([bucket("2026-03-30", "claude", "opus", "/home/u/.claude/projects", 100), bucket("2026-03-31", "claude", "opus", "/home/u/.claude/projects", 10)]);
  const server = await fakeT3({ answer: () => success(reply) });
  try {
    const cfg = config([{ name: "laptop", url: server.url, tokenFile }]);
    const files = ledgerFiles(cfg.ledgerDir);
    const first = await sync(cfg, { now: NOON("2026-03-31") });
    assert.deepEqual(server.seen.requests[0].payload, { sinceDay: "2025-12-30", untilDay: "2026-03-31", timeZone: "UTC", awaitRefresh: true });
    assert.deepEqual(first.machines.laptop, {
      ok: true,
      sinceDay: "2025-12-30",
      untilDay: "2026-03-31",
      lastOkDay: "2026-03-31",
      tokens: 110,
      sources: 2,
      sourcesOk: 1,
      unansweredAccess: [],
      tokenFileOpen: false,
      belowLedger: 0,
    });
    assert.deepEqual(first.ledger, { rows: 2, tokens: 110, firstDay: "2026-03-30", lastDay: "2026-03-31", changedDays: 2, keptHigher: 0 });
    assert.deepEqual(readStatus(files.status), first);
    assert.deepEqual(problemsIn(first, { now: NOON("2026-03-31") }), []);

    // Next day: the 30th has lost its transcript, the 31st grew, the 1st is new.
    reply = summary([bucket("2026-03-31", "claude", "opus", "/home/u/.claude/projects", 25), bucket("2026-04-01", "claude", "opus", "/home/u/.claude/projects", 3)]);
    const second = await sync(cfg, { now: NOON("2026-04-01") });
    assert.equal(server.seen.requests[1].payload.sinceDay, "2026-03-19", "back to the usual window");
    assert.deepEqual(second.ledger, { rows: 3, tokens: 128, firstDay: "2026-03-30", lastDay: "2026-04-01", changedDays: 2, keptHigher: 0 });
    assert.equal(sumTokens(readLedger(files.ledger)), 128);
    assert.equal(second.machines.laptop.belowLedger, 100, "a day T3 no longer reports at all counts too");
    assert.deepEqual(problemsIn(second, { now: NOON("2026-04-01") }), [
      "laptop: T3 now shows 100 less than the ledger holds for 2026-03-19..2026-04-01; an account was switched off or its folder moved (the ledger keeps the tokens)",
    ]);
    second.machines.laptop.tokens = 1_900;
    assert.deepEqual(problemsIn(second, { now: NOON("2026-04-01") }), [], "5% or less is a few deleted transcripts, not an account");

    // A fetch that is lower for a recorded day is refused, and said so.
    reply = summary([bucket("2026-03-31", "claude", "opus", "/home/u/.claude/projects", 1)]);
    const third = await sync(cfg, { now: NOON("2026-04-01") });
    assert.deepEqual([third.ledger.tokens, third.ledger.keptHigher, third.ledger.changedDays], [128, 1, 0]);
    const forced = await sync(cfg, { now: NOON("2026-04-01"), force: true });
    assert.deepEqual([forced.ledger.tokens, forced.machines.laptop.belowLedger], [104, 0]);
  } finally {
    await server.close();
  }
});

test("one machine failing leaves the others in the ledger, keeps its last good day and is reported", async () => {
  const { tokenFile, config, dir } = setup();
  const server = await fakeT3({ answer: () => success(summary([bucket("2026-03-31", "claude", "opus", "/home/u/.claude/projects", 5)])) });
  const staleToken = join(dir, "stale.token");
  writeFileSync(staleToken, "stale-token\n", { mode: 0o600 });
  try {
    const good = { name: "laptop", url: server.url, tokenFile };
    const both = config([good, { name: "studio", url: server.url, tokenFile }]);
    await sync(both, { now: NOON("2026-03-31") });
    const broken = config([good, { name: "studio", url: server.url, tokenFile: staleToken }, { name: "ghost", url: server.url, tokenFile: join(dir, "missing.token") }]);
    const status = await sync(broken, { now: NOON("2026-04-20") });
    assert.equal(status.machines.laptop.ok, true);
    assert.deepEqual([status.machines.studio.ok, status.machines.studio.lastOkDay], [false, "2026-03-31"]);
    assert.deepEqual([status.machines.ghost.ok, status.machines.ghost.lastOkDay], [false, null]);
    assert.match(status.machines.ghost.error, /ENOENT/);
    assert.equal(status.ledger.tokens, 10, "studio's day from the first sync is still there");
    const problems = problemsIn(status, { now: NOON("2026-04-20") });
    assert.equal(problems.length, 2);
    assert.match(problems[0], /^studio: .*\(last good day: 2026-03-31\)$/);

    // When studio comes back, it is asked from the day before its last good sync, not just the usual window.
    const requestsBefore = server.seen.requests.length;
    const healed = await sync(both, { now: NOON("2026-05-10") });
    const asked = server.seen.requests.slice(requestsBefore).map((request) => request.payload.sinceDay);
    assert.deepEqual(asked, ["2026-04-19", "2026-03-30"]);
    assert.equal(healed.machines.studio.lastOkDay, "2026-05-10");
  } finally {
    await server.close();
  }
});

test("a narrow hand-picked window does not mark the gap before it as closed", async () => {
  const { tokenFile, config } = setup();
  const server = await fakeT3({ answer: () => success(summary([])) });
  try {
    const cfg = config([{ name: "laptop", url: server.url, tokenFile }]);
    const narrowFirst = await sync(cfg, { now: NOON("2026-03-31"), days: 2 });
    assert.equal(server.seen.requests[0].payload.sinceDay, "2026-03-30");
    assert.equal(narrowFirst.machines.laptop.lastOkDay, null);
    const full = await sync(cfg, { now: NOON("2026-03-31") });
    assert.equal(full.machines.laptop.lastOkDay, "2026-03-31");
    const narrowLater = await sync(cfg, { now: NOON("2026-06-30"), since: "2026-06-29" });
    assert.equal(narrowLater.machines.laptop.lastOkDay, "2026-03-31", "three months are still unasked");
  } finally {
    await server.close();
  }
});

test("a damaged ledger stops the sync before anything is written", async () => {
  const { tokenFile, config } = setup();
  const server = await fakeT3({ answer: () => success(summary([bucket("2026-03-31", "claude", "opus", "/p", 5)])) });
  try {
    const cfg = config([{ name: "laptop", url: server.url, tokenFile }]);
    await sync(cfg, { now: NOON("2026-03-31") });
    const files = ledgerFiles(cfg.ledgerDir);
    const damaged = `${readFileSync(files.ledger, "utf8")}{"day":"2026-0`;
    writeFileSync(files.ledger, damaged);
    await assert.rejects(sync(cfg, { now: NOON("2026-04-01") }), /line 2 is not a ledger row/);
    assert.equal(readFileSync(files.ledger, "utf8"), damaged);
  } finally {
    await server.close();
  }
});

test("a token file other users can read is reported, and a sync that is too old is a problem", async () => {
  const { tokenFile, config } = setup();
  chmodSync(tokenFile, 0o644);
  const server = await fakeT3({ answer: () => success(summary([], { accessRequests: [{ instanceId: "codexWork" }] })) });
  try {
    const status = await sync(config([{ name: "laptop", url: server.url, tokenFile }]), { now: NOON("2026-03-31") });
    assert.deepEqual(status.machines.laptop.unansweredAccess, ["codexWork"]);
    assert.deepEqual(problemsIn(status, { now: NOON("2026-03-31") }), ["laptop: its token file is readable by other users; chmod 600 it"]);
    assert.match(problemsIn(status, { now: NOON("2026-04-02") })[0], /the last sync was 48 hours ago/);
    assert.deepEqual(problemsIn(null), ["no sync has run yet"]);
  } finally {
    await server.close();
  }
});

test("a git mirror commits each change to the ledger and pushes it; a mirror that fails is reported, not fatal", async () => {
  const { dir, tokenFile } = setup();
  const [remote, checkout] = [join(dir, "remote.git"), join(dir, "mirror")];
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", "-q", remote, checkout], { stdio: "ignore" });
  // The checkout's own settings, so the machine's git config (signing, hooks, push rules) cannot change the result.
  const settings = { "user.name": "Ledger", "user.email": "ledger@example.invalid", "commit.gpgsign": "false", "core.hooksPath": "/dev/null", "push.default": "current" };
  for (const [key, value] of Object.entries(settings)) git(checkout, "config", key, value);
  git(checkout, "symbolic-ref", "HEAD", "refs/heads/main");
  writeFileSync(join(checkout, "notes.txt"), "someone else's unstaged work\n");
  let tokens = 5;
  const server = await fakeT3({ answer: () => success(summary([bucket("2026-03-31", "claude", "opus", "/p", tokens)])) });
  try {
    const cfg = parseConfig({
      ledgerDir: join(dir, "ledger"),
      t3Home: join(dir, "no-t3"),
      machines: [{ name: "laptop", url: server.url, tokenFile }],
      mirrors: [
        { type: "git", dir: checkout },
        { type: "git", dir: join(dir, "not-a-checkout") },
      ],
    });
    const first = await sync(cfg, { now: NOON("2026-03-31") });
    assert.deepEqual(first.mirrors[0], { type: "git", target: checkout, ok: true, changed: true });
    assert.equal(first.mirrors[1].ok, false);
    assert.match(first.mirrors[1].error, /is not a git checkout/);
    assert.match(problemsIn(first, { now: NOON("2026-03-31") })[0], /^git mirror .*not-a-checkout/);
    assert.equal(git(remote, "show", "main:daily.jsonl"), readFileSync(join(dir, "ledger", "daily.jsonl"), "utf8").trim());
    assert.equal(git(remote, "log", "--format=%s", "main"), "ledger 2026-03-31: 5 tokens in 1 rows");
    assert.equal(git(remote, "ls-tree", "--name-only", "main"), "daily.jsonl", "only the ledger's own files are committed");

    const same = await sync(cfg, { now: NOON("2026-03-31") });
    assert.equal(same.mirrors[0].changed, false);
    tokens = 9;
    writeFileSync(join(dir, "ledger", "backtrack.json"), JSON.stringify({ months: { "2025-01": { tokens: 1 } } }));
    await sync(cfg, { now: NOON("2026-03-31") });
    assert.equal(git(remote, "rev-list", "--count", "main"), "2");
    assert.equal(git(remote, "ls-tree", "--name-only", "main"), "backtrack.json\ndaily.jsonl");
  } finally {
    await server.close();
  }
});
