// One sync: ask every machine, merge what came back into the ledger, copy it to the mirrors, write status.json.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeLedger, profileRollups, readLedger, rowsFrom, sumTokens, tokensBelow, writeLedger } from "./ledger.mjs";
import { runMirrors } from "./mirror.mjs";
import { tokensText } from "./report.mjs";
import { fetchUsageSummary } from "./t3.mjs";

const DAY_MS = 86_400_000;
const BELOW_LEDGER_SHARE = 0.05;
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const shiftDay = (day, delta) => dayOf(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS);

export function ledgerFiles(dir) {
  return { ledger: join(dir, "daily.jsonl"), status: join(dir, "status.json"), backtrack: join(dir, "backtrack.json") };
}

export function readStatus(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The first day to ask a machine for. Usually the last `windowDays`. After a gap (the collector was off, or the
 * machine was unreachable) it reaches back to the day before the last good sync, and on first contact to everything
 * T3 may still hold; both stop at `catchUpDays`.
 */
export function sinceDayFor(lastOkDay, { today, windowDays, catchUpDays }) {
  const usual = shiftDay(today, 1 - windowDays);
  const oldest = shiftDay(today, 1 - catchUpDays);
  if (!lastOkDay) return oldest < usual ? oldest : usual;
  const resume = shiftDay(lastOkDay, -1);
  if (resume >= usual) return usual;
  return resume < oldest ? oldest : resume;
}

/** A window joins on to the history already held when it starts no later than the day after the last good sync. */
function joinsOn(lastOkDay, sinceDay, { today, catchUpDays }) {
  return lastOkDay ? sinceDay <= shiftDay(lastOkDay, 1) : sinceDay <= shiftDay(today, 1 - catchUpDays);
}

export async function sync(config, { now = Date.now(), since, days, force = false, fetch = fetchUsageSummary } = {}) {
  if (config.machines.length === 0) throw new Error("the config names no machines to ask");
  const files = ledgerFiles(config.ledgerDir);
  mkdirSync(config.ledgerDir, { recursive: true });
  const previous = readStatus(files.status);
  const profiles = profileRollups(config.t3Home, config.rollups);
  const today = dayOf(now);
  const seenAt = new Date(now).toISOString();
  const status = { syncedAt: seenAt, machines: {}, ledger: null, mirrors: [] };
  const fresh = [];

  for (const machine of config.machines) {
    const lastOkDay = previous?.machines?.[machine.name]?.lastOkDay ?? null;
    const sinceDay = since ?? (days ? shiftDay(today, 1 - days) : sinceDayFor(lastOkDay, { today, ...config }));
    try {
      const token = readFileSync(machine.tokenFile, "utf8").trim();
      if (!token) throw new Error(`${machine.tokenFile} is empty`);
      const summary = await fetch({
        url: machine.url,
        token,
        sinceDay,
        untilDay: today,
        timeoutMs: config.timeoutMinutes * 60_000,
      });
      const rows = rowsFrom(summary, machine, { rollups: config.rollups, profiles, seenAt });
      fresh.push(...rows);
      const sources = Array.isArray(summary.sources) ? summary.sources : [];
      status.machines[machine.name] = {
        ok: true,
        sinceDay,
        untilDay: today,
        // A narrow hand-picked window leaves the gap before it open, so the next automatic sync still closes it.
        lastOkDay: joinsOn(lastOkDay, sinceDay, { today, ...config }) ? today : lastOkDay,
        tokens: sumTokens(rows),
        sources: sources.length,
        sourcesOk: sources.filter((source) => source?.status === "ok").length,
        unansweredAccess: (summary.accessRequests ?? []).map((request) => request?.instanceId).filter(Boolean),
        tokenFileOpen: (statSync(machine.tokenFile).mode & 0o077) !== 0,
      };
    } catch (error) {
      status.machines[machine.name] = {
        ok: false,
        sinceDay,
        untilDay: today,
        lastOkDay,
        error: String(error?.message ?? error).slice(0, 300),
      };
    }
  }

  // Everything slow is done; read, merge and write happen together so two syncs cannot interleave their writes.
  const kept = readLedger(files.ledger);
  for (const [name, machine] of Object.entries(status.machines)) {
    if (machine.ok) machine.belowLedger = force ? 0 : tokensBelow(kept, fresh, name, machine.sinceDay);
  }
  const merged = mergeLedger(kept, fresh, { force });
  if (fresh.length > 0) writeLedger(files.ledger, merged.rows);
  const tokens = sumTokens(merged.rows);
  status.ledger = {
    rows: merged.rows.length,
    tokens,
    firstDay: merged.rows[0]?.day ?? null,
    lastDay: merged.rows.at(-1)?.day ?? null,
    changedDays: merged.changedDays,
    keptHigher: merged.keptHigher,
  };
  const copies = [files.ledger, files.backtrack].filter((file) => existsSync(file));
  if (copies.length > 0) {
    status.mirrors = runMirrors(config.mirrors, copies, `ledger ${today}: ${tokens} tokens in ${merged.rows.length} rows`);
  }
  writeFileSync(files.status, JSON.stringify(status, null, 2) + "\n");
  return status;
}

export function problemsIn(status, { now = Date.now(), maxAgeHours = 36 } = {}) {
  if (!status?.syncedAt) return ["no sync has run yet"];
  const problems = [];
  const ageHours = (now - Date.parse(status.syncedAt)) / 3_600_000;
  if (!(ageHours <= maxAgeHours)) problems.push(`the last sync was ${Math.round(ageHours)} hours ago`);
  for (const [name, machine] of Object.entries(status.machines ?? {})) {
    if (!machine.ok) problems.push(`${name}: ${machine.error} (last good day: ${machine.lastOkDay ?? "none"})`);
    else {
      if (machine.tokenFileOpen) problems.push(`${name}: its token file is readable by other users; chmod 600 it`);
      // A few deleted transcripts are normal. A larger drop is an account T3 stopped reading.
      if (machine.belowLedger > BELOW_LEDGER_SHARE * (machine.tokens + machine.belowLedger)) {
        problems.push(
          `${name}: T3 now shows ${tokensText(machine.belowLedger)} less than the ledger holds for ${machine.sinceDay}..${machine.untilDay}; ` +
            "an account was switched off or its folder moved (the ledger keeps the tokens)",
        );
      }
    }
  }
  for (const mirror of status.mirrors ?? []) {
    if (!mirror.ok) problems.push(`${mirror.type} mirror ${mirror.target}: ${mirror.error}`);
  }
  return problems;
}
