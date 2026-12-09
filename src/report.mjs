// The lifetime numbers: the ledger, plus an optional backtrack of history the ledger does not hold.
import { existsSync, readFileSync } from "node:fs";

const MONTH = /^\d{4}-\d{2}$/;

/**
 * backtrack.json holds months of usage the ledger cannot see (old or archived transcripts, counted once by whoever
 * measured them):
 * { "note": "...", "months": { "2025-07": { "tokens": 1200000, "costUsd": 0, "byProvider": { "claude": 1200000 } } } }
 */
export function readBacktrack(file) {
  if (!existsSync(file)) return null;
  const backtrack = JSON.parse(readFileSync(file, "utf8"));
  for (const [month, value] of Object.entries(backtrack.months ?? {})) {
    if (!MONTH.test(month) || !Number.isFinite(value?.tokens) || value.tokens < 0) {
      throw new Error(`${file}: month "${month}" needs a YYYY-MM name and a tokens number`);
    }
  }
  return backtrack;
}

/** `ledgerTokens` is the part of `tokens` that came from ledger rows, which is the part `costUsd` prices. */
function tally() {
  const totals = new Map();
  const add = (key, tokens, costUsd = 0, fromLedger = true) => {
    const value = totals.get(key) ?? { tokens: 0, costUsd: 0, ledgerTokens: 0 };
    value.tokens += tokens;
    value.costUsd += costUsd;
    if (fromLedger) value.ledgerTokens += tokens;
    totals.set(key, value);
  };
  return { add, sorted: () => Object.fromEntries([...totals].sort()), ranked: () => Object.fromEntries([...totals].sort((a, b) => b[1].tokens - a[1].tokens)) };
}

export function buildReport(rows, backtrack = null) {
  const [byMonth, byYear, byMachine, byProvider, byAccount] = [tally(), tally(), tally(), tally(), tally()];
  let ledgerTokens = 0;
  let ledgerCost = 0;
  for (const row of rows) {
    ledgerTokens += row.tokens;
    ledgerCost += row.costUsd ?? 0;
    byMonth.add(row.day.slice(0, 7), row.tokens, row.costUsd);
    byMachine.add(row.machine, row.tokens, row.costUsd);
    byProvider.add(row.provider, row.tokens, row.costUsd);
    byAccount.add(row.account, row.tokens, row.costUsd);
  }
  let backtrackTokens = 0;
  const months = Object.entries(backtrack?.months ?? {}).sort();
  for (const [month, value] of months) {
    backtrackTokens += value.tokens;
    byMonth.add(month, value.tokens, value.costUsd ?? 0, false);
    for (const [provider, tokens] of Object.entries(value.byProvider ?? {})) byProvider.add(provider, tokens, 0, false);
  }
  for (const [month, value] of Object.entries(byMonth.sorted())) {
    byYear.add(month.slice(0, 4), value.ledgerTokens, value.costUsd);
    byYear.add(month.slice(0, 4), value.tokens - value.ledgerTokens, 0, false);
  }
  const days = rows.map((row) => row.day).sort();
  return {
    lifetimeTokens: ledgerTokens + backtrackTokens,
    ledger: { tokens: ledgerTokens, costUsd: ledgerCost, firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null },
    backtrack: backtrack
      ? { tokens: backtrackTokens, firstMonth: months[0]?.[0] ?? null, lastMonth: months.at(-1)?.[0] ?? null, note: backtrack.note ?? null }
      : null,
    byYear: byYear.sorted(),
    byMonth: byMonth.sorted(),
    byMachine: byMachine.ranked(),
    byProvider: byProvider.ranked(),
    byAccount: byAccount.ranked(),
  };
}

export function tokensText(count) {
  for (const [size, unit] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) {
    if (count >= size) return `${(count / size).toFixed(2)}${unit}`;
  }
  return String(Math.round(count));
}

const dollars = (amount) => `$${Math.round(amount).toLocaleString("en-US")}`;

const BAR_WIDTH = 24;

/** `tail` is "cost" for a list-price note or "bar" for a bar scaled to the largest row. */
function table(entries, tail) {
  const width = Math.max(...entries.map(([name]) => name.length), 0);
  const largest = Math.max(...entries.map(([, value]) => value.tokens), 0);
  return entries.map(([name, value]) => {
    let end = "";
    if (tail === "cost" && value.costUsd > 0) {
      // A backtrack carries no price by provider, so say which part of the row the price covers.
      const part = value.ledgerTokens < value.tokens ? ` for the ledger's ${tokensText(value.ledgerTokens)}` : "";
      end = `  ~${dollars(value.costUsd)} at list price${part}`;
    }
    if (tail === "bar" && value.tokens > 0) end = `  ${"█".repeat(Math.max(1, Math.round((BAR_WIDTH * value.tokens) / largest)))}`;
    return `  ${name.padEnd(width)}  ${tokensText(value.tokens).padStart(8)}${end}`;
  });
}

export function formatReport(report) {
  const lines = [`Lifetime: ${tokensText(report.lifetimeTokens)} tokens`];
  lines.push(
    report.ledger.firstDay
      ? `  ledger ${report.ledger.firstDay} to ${report.ledger.lastDay}: ${tokensText(report.ledger.tokens)} (~${dollars(report.ledger.costUsd)} at list price)`
      : "  the ledger is empty; run a sync first",
  );
  lines.push(
    report.backtrack
      ? `  backtrack ${report.backtrack.firstMonth ?? "-"} to ${report.backtrack.lastMonth ?? "-"}: ${tokensText(report.backtrack.tokens)} (history the ledger does not hold)`
      : "  no backtrack.json: only what the ledger holds is counted",
  );
  lines.push("By year:", ...table(Object.entries(report.byYear)));
  lines.push("Last 12 months:", ...table(Object.entries(report.byMonth).slice(-12), "bar"));
  lines.push("By machine (ledger):", ...table(Object.entries(report.byMachine), "cost"));
  lines.push("By provider:", ...table(Object.entries(report.byProvider), "cost"));
  return lines.join("\n");
}
