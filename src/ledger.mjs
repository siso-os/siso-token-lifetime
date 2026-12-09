// The ledger: one JSON line per day, machine, provider, account and model. It only grows.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const ROLLUP_MODEL = "(rollup)";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "<home>/projects", "<home>/sessions", "<home>/archived_sessions" and "<home>/conversations" are named by their home folder. */
export function accountOf(sourcePath) {
  if (!sourcePath) return "unknown";
  const parts = sourcePath.replace(/\/+$/, "").split("/");
  const last = parts.at(-1);
  return (["projects", "sessions", "archived_sessions", "conversations"].includes(last) ? parts.at(-2) : last) || sourcePath;
}

/**
 * T3 keeps a provider instance's own profile under providers/<driver>/<sha256(instance id)>/, so an instance a rollup
 * names by its display name is known by that folder. A rollup is a wall, so settings that cannot be read stop the sync.
 */
export function profileRollups(t3Home, rollups) {
  const profiles = new Map();
  const named = rollups.filter((rollup) => rollup.instanceName);
  if (named.length === 0) return profiles;
  const file = join(t3Home, "userdata", "settings.json");
  let settings;
  try {
    settings = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`rollup "${named[0].name}" matches by instanceName, which needs ${file}: ${error.message}`);
  }
  for (const [id, instance] of Object.entries(settings.providerInstances ?? {})) {
    const rollup = named.find((candidate) => candidate.instanceName.test(instance?.displayName ?? ""));
    if (rollup) profiles.set(createHash("sha256").update(id).digest("hex"), rollup.name);
  }
  return profiles;
}

export function rollupOf(sourcePath = "", rollups = [], profiles = new Map()) {
  const byPath = rollups.find((rollup) => rollup.sourcePath?.test(sourcePath));
  if (byPath) return byPath.name;
  const profile = /\/providers\/[^/]+\/([0-9a-f]{64})(?:\/|$)/.exec(sourcePath);
  return profile ? (profiles.get(profile[1]) ?? null) : null;
}

function count(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`T3's answer has a bad ${field}: ${JSON.stringify(value)}`);
  return value;
}

/**
 * T3's usage buckets for one machine as ledger rows. A rolled-up source keeps its tokens and loses everything else:
 * one row per day and provider, naming no folder and no model.
 */
export function rowsFrom(summary, machine, { rollups = [], profiles = new Map(), seenAt }) {
  if (!Array.isArray(summary?.buckets)) {
    throw new Error(`T3's answer has no usage buckets (contract version ${summary?.contractVersion ?? "unknown"})`);
  }
  const rows = new Map();
  for (const bucket of summary.buckets) {
    if (!DAY.test(bucket?.day ?? "")) throw new Error(`T3's answer has a bad day: ${JSON.stringify(bucket?.day)}`);
    for (const field of ["provider", "model"]) {
      if (typeof bucket[field] !== "string" || bucket[field] === "") throw new Error(`T3's answer has a bucket with no ${field}`);
    }
    const rollup = machine.rollup ?? rollupOf(bucket.sourcePath, rollups, profiles);
    const source = rollup ?? bucket.sourcePath ?? "unknown";
    const model = rollup ? ROLLUP_MODEL : bucket.model;
    const key = [bucket.day, bucket.provider, source, model].join("\u0000");
    const row = rows.get(key) ?? {
      day: bucket.day,
      machine: machine.name,
      provider: bucket.provider,
      account: rollup ?? accountOf(bucket.sourcePath),
      source,
      model,
      input: 0,
      cachedInput: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      tokens: 0,
      costUsd: 0,
      records: 0,
      sessions: 0,
      seenAt,
    };
    const totals = bucket.totals ?? {};
    const input = count(totals.uncachedInputTokens, "uncachedInputTokens");
    const cachedInput = count(totals.cachedInputTokens, "cachedInputTokens");
    const cacheWrite = count(totals.cacheCreationTokens, "cacheCreationTokens");
    const output = count(totals.outputTokens, "outputTokens");
    row.input += input;
    row.cachedInput += cachedInput;
    row.cacheWrite += cacheWrite;
    row.output += output;
    // Reasoning is already inside output; servers that predate the field leave it at 0.
    row.reasoning += count(totals.reasoningTokens ?? 0, "reasoningTokens");
    row.tokens += input + cachedInput + cacheWrite + output;
    row.costUsd += Number.isFinite(bucket.costUsd) && bucket.costUsd > 0 ? bucket.costUsd : 0;
    row.records += count(bucket.records ?? 0, "records");
    row.sessions += count(bucket.sessions ?? 0, "sessions");
    rows.set(key, row);
  }
  return [...rows.values()];
}

export const sumTokens = (rows) => rows.reduce((sum, row) => sum + row.tokens, 0);

function byMachineDay(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.machine}\u0000${row.day}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const orderOf = (row) => [row.day, row.machine, row.provider, row.account, row.source, row.model].join("\u0000");

/**
 * A machine's day is replaced as a whole, and only by a fetch with at least as many tokens. A renamed model or folder
 * therefore cannot count twice, and a transcript deleted later cannot lower a day already recorded. `force` accepts a
 * lower fetch, for a day whose recorded figure is known to be wrong.
 */
export function mergeLedger(kept, fresh, { force = false } = {}) {
  const days = byMachineDay(kept);
  let changedDays = 0;
  let keptHigher = 0;
  for (const [key, rows] of byMachineDay(fresh)) {
    const old = days.get(key);
    const before = old ? sumTokens(old) : -1;
    const after = sumTokens(rows);
    if (after < before && !force) {
      keptHigher += 1;
      continue;
    }
    if (after !== before) changedDays += 1;
    days.set(key, rows);
  }
  // Plain code-unit order, so every machine writes the same file and a mirror's diff shows only real changes.
  const rows = [...days.values()].flat().sort((a, b) => {
    const [left, right] = [orderOf(a), orderOf(b)];
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return { rows, changedDays, keptHigher };
}

/** A line that cannot be read stops everything: a sync must never write a shorter history over a damaged one. */
export function readLedger(file) {
  if (!existsSync(file)) return [];
  const rows = [];
  for (const [index, line] of readFileSync(file, "utf8").split("\n").entries()) {
    if (line.trim() === "") continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      row = null;
    }
    if (!row || !DAY.test(row.day ?? "") || typeof row.machine !== "string" || !Number.isFinite(row.tokens)) {
      throw new Error(`${file} line ${index + 1} is not a ledger row; repair the file or restore it from a mirror`);
    }
    rows.push(row);
  }
  return rows;
}

export function writeLedger(file, rows) {
  writeFileSync(`${file}.tmp`, rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
  renameSync(`${file}.tmp`, file);
}
