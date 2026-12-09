// The config file: which T3 Code servers to ask, where the ledger lives, what to roll up and where to copy it.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export class ConfigError extends Error {}

export function expandHome(path) {
  if (path === "~") return homedir();
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path);
}

export function defaultConfigPath(env = process.env) {
  if (env.TOKEN_LIFETIME_CONFIG) return expandHome(env.TOKEN_LIFETIME_CONFIG);
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "token-lifetime", "config.json");
}

const fail = (message) => {
  throw new ConfigError(message);
};

function text(value, field) {
  if (typeof value !== "string" || value.trim() === "") fail(`${field} must be a non-empty string`);
  return value.trim();
}

function wholeNumber(value, field, fallback, min = 1) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min) fail(`${field} must be a whole number of at least ${min}`);
  return value;
}

function pattern(value, field) {
  if (value === undefined) return null;
  try {
    return new RegExp(text(value, field), "i");
  } catch (error) {
    return fail(`${field} is not a valid regular expression: ${error.message}`);
  }
}

function list(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${field} must be a list`);
  return value;
}

function parseMirror(mirror, field) {
  if (mirror?.type === "scp") {
    const target = text(mirror.target, `${field}.target`);
    if (!/^[^:\s]+:.+/.test(target)) fail(`${field}.target must look like host:/folder`);
    return { type: "scp", target };
  }
  if (mirror?.type === "git") {
    return { type: "git", dir: expandHome(text(mirror.dir, `${field}.dir`)), push: mirror.push !== false };
  }
  return fail(`${field}.type must be "scp" or "git"`);
}

/** Turns the parsed JSON into a checked config; every problem names its field. */
export function parseConfig(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("the config must be a JSON object");

  const rollups = list(raw.rollups, "rollups").map((rollup, index) => {
    const field = `rollups[${index}]`;
    const parsed = {
      name: text(rollup?.name, `${field}.name`),
      sourcePath: pattern(rollup.sourcePath, `${field}.sourcePath`),
      instanceName: pattern(rollup.instanceName, `${field}.instanceName`),
    };
    if (!parsed.sourcePath && !parsed.instanceName) fail(`${field} needs sourcePath or instanceName`);
    return parsed;
  });

  const names = new Set();
  const machines = list(raw.machines, "machines").map((machine, index) => {
    const field = `machines[${index}]`;
    const name = text(machine?.name, `${field}.name`);
    if (names.has(name)) fail(`${field}.name "${name}" is used twice`);
    names.add(name);
    const url = text(machine.url, `${field}.url`).replace(/\/+$/, "");
    if (!/^wss?:\/\/[^/\s]+$/.test(url)) fail(`${field}.url must look like ws://host:port or wss://host:port`);
    return {
      name,
      url,
      tokenFile: expandHome(text(machine.tokenFile, `${field}.tokenFile`)),
      rollup: machine.rollup === undefined ? null : text(machine.rollup, `${field}.rollup`),
    };
  });

  return {
    ledgerDir: expandHome(raw.ledgerDir === undefined ? "~/.local/share/token-lifetime" : text(raw.ledgerDir, "ledgerDir")),
    t3Home: expandHome(raw.t3Home === undefined ? "~/.t3" : text(raw.t3Home, "t3Home")),
    machines,
    rollups,
    mirrors: list(raw.mirrors, "mirrors").map((mirror, index) => parseMirror(mirror, `mirrors[${index}]`)),
    windowDays: wholeNumber(raw.windowDays, "windowDays", 14),
    catchUpDays: wholeNumber(raw.catchUpDays, "catchUpDays", 92),
    timeoutMinutes: wholeNumber(raw.timeoutMinutes, "timeoutMinutes", 20),
  };
}

export function loadConfig(path = defaultConfigPath()) {
  let source;
  try {
    source = readFileSync(path, "utf8");
  } catch {
    fail(`no config at ${path}; run "token-lifetime init" to write a starter`);
  }
  try {
    return parseConfig(JSON.parse(source));
  } catch (error) {
    if (error instanceof ConfigError) fail(`${path}: ${error.message}`);
    return fail(`${path} is not valid JSON: ${error.message}`);
  }
}
