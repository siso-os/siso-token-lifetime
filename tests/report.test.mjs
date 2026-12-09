import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildReport, formatReport, readBacktrack, tokensText } from "../src/report.mjs";

const row = (day, machine, provider, tokens, costUsd = 0) => ({ day, machine, provider, account: machine, tokens, costUsd });
const rows = [
  row("2025-12-31", "laptop", "claude", 1_000_000_000, 400),
  row("2026-01-01", "laptop", "claude", 2_000_000_000, 800),
  row("2026-01-01", "studio", "codex", 500_000_000, 100),
];
const backtrack = {
  note: "old transcripts, counted once",
  months: { "2025-11": { tokens: 4_000_000_000, byProvider: { claude: 3_000_000_000, cline: 1_000_000_000 } }, "2024-06": { tokens: 250_000_000 } },
};

test("the lifetime total is the ledger plus the backtrack, split by year, month, machine and provider", () => {
  const report = buildReport(rows, backtrack);
  assert.equal(report.lifetimeTokens, 7_750_000_000);
  assert.deepEqual(report.ledger, { tokens: 3_500_000_000, costUsd: 1300, firstDay: "2025-12-31", lastDay: "2026-01-01" });
  assert.deepEqual(report.backtrack, { tokens: 4_250_000_000, firstMonth: "2024-06", lastMonth: "2025-11", note: "old transcripts, counted once" });
  assert.deepEqual(Object.entries(report.byYear).map(([year, value]) => [year, value.tokens]), [
    ["2024", 250_000_000],
    ["2025", 5_000_000_000],
    ["2026", 2_500_000_000],
  ]);
  assert.deepEqual(Object.keys(report.byMonth), ["2024-06", "2025-11", "2025-12", "2026-01"]);
  assert.deepEqual(Object.entries(report.byMachine).map(([name, value]) => [name, value.tokens]), [
    ["laptop", 3_000_000_000],
    ["studio", 500_000_000],
  ]);
  assert.deepEqual(Object.entries(report.byProvider).map(([name, value]) => [name, value.tokens]), [
    ["claude", 6_000_000_000],
    ["cline", 1_000_000_000],
    ["codex", 500_000_000],
  ]);
  const yearly = Object.values(report.byYear).reduce((sum, value) => sum + value.tokens, 0);
  assert.equal(yearly, report.lifetimeTokens, "the years add up to the lifetime total");
  assert.deepEqual(report.byProvider.claude, { tokens: 6_000_000_000, costUsd: 1200, ledgerTokens: 3_000_000_000 });
  assert.deepEqual(report.byYear["2025"], { tokens: 5_000_000_000, costUsd: 400, ledgerTokens: 1_000_000_000 });
});

test("the text report leads with the lifetime number and says when there is no backtrack", () => {
  const text = formatReport(buildReport(rows, backtrack));
  assert.match(text, /^Lifetime: 7\.75B tokens\n  ledger 2025-12-31 to 2026-01-01: 3\.50B \(~\$1,300 at list price\)\n  backtrack 2024-06 to 2025-11: 4\.25B \(history the ledger does not hold\)\n/);
  assert.match(text, /By machine \(ledger\):\n  laptop\s+3\.00B  ~\$1,200 at list price\n/);
  // A price covers ledger rows only; a row that the backtrack adds to says which part is priced.
  assert.match(text, /By provider:\n  claude\s+6\.00B  ~\$1,200 at list price for the ledger's 3\.00B\n  cline\s+1\.00B\n  codex\s+500\.00M  ~\$100 at list price$/);
  assert.match(text, /Last 12 months:\n  2024-06   250\.00M  █{2}\n  2025-11     4\.00B  █{24}\n  2025-12     1\.00B  █{6}\n  2026-01     2\.50B  █{15}\n/);
  assert.match(formatReport(buildReport(rows)), /no backtrack\.json: only what the ledger holds is counted/);
  assert.match(formatReport(buildReport([])), /^Lifetime: 0 tokens\n  the ledger is empty; run a sync first/);
});

test("token counts read in the largest unit that fits", () => {
  assert.deepEqual([999, 1_500, 2_340_000, 81_790_000_000, 1_234_000_000_000].map(tokensText), ["999", "1.50K", "2.34M", "81.79B", "1.23T"]);
});

test("a backtrack file is optional, and one with a bad month is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "token-lifetime-report-"));
  const file = join(dir, "backtrack.json");
  assert.equal(readBacktrack(file), null);
  writeFileSync(file, JSON.stringify(backtrack));
  assert.deepEqual(readBacktrack(file), backtrack);
  writeFileSync(file, JSON.stringify({ months: { "2025-1": { tokens: 5 } } }));
  assert.throws(() => readBacktrack(file), /month "2025-1" needs/);
  writeFileSync(file, JSON.stringify({ months: { "2025-01": { tokens: "5" } } }));
  assert.throws(() => readBacktrack(file), /month "2025-01" needs/);
});
