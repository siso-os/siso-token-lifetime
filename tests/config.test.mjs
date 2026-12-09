import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ConfigError, defaultConfigPath, loadConfig, parseConfig } from "../src/config.mjs";

const machine = { name: "laptop", url: "ws://127.0.0.1:3773", tokenFile: "~/.config/token-lifetime/laptop.token" };

test("a small config gets the defaults, with ~ opened to the home folder", () => {
  const config = parseConfig({ machines: [machine] });
  assert.deepEqual(config, {
    ledgerDir: join(homedir(), ".local/share/token-lifetime"),
    t3Home: join(homedir(), ".t3"),
    machines: [{ name: "laptop", url: "ws://127.0.0.1:3773", tokenFile: join(homedir(), ".config/token-lifetime/laptop.token"), rollup: null }],
    rollups: [],
    mirrors: [],
    windowDays: 14,
    catchUpDays: 92,
    timeoutMinutes: 20,
  });
});

test("the full config: rollups match without regard to case, mirrors are scp or git", () => {
  const config = parseConfig({
    ledgerDir: "/data/ledger",
    machines: [machine, { name: "their-box", url: "wss://box.example.ts.net:3773/", tokenFile: "/keys/box.token", rollup: "Client B" }],
    rollups: [{ name: "Client A", sourcePath: "client-a", instanceName: "^CLIENT A\\b" }],
    mirrors: [{ type: "scp", target: "nas:/volume1/ledger" }, { type: "git", dir: "~/ledger-data", push: false }],
    windowDays: 7,
  });
  assert.equal(config.machines[1].url, "wss://box.example.ts.net:3773");
  assert.equal(config.machines[1].rollup, "Client B");
  assert.ok(config.rollups[0].sourcePath.test("/home/u/.config/claude-CLIENT-A/projects"));
  assert.ok(config.rollups[0].instanceName.test("client a · Claude"));
  assert.deepEqual(config.mirrors, [{ type: "scp", target: "nas:/volume1/ledger" }, { type: "git", dir: join(homedir(), "ledger-data"), push: false }]);
  assert.equal(config.windowDays, 7);
});

test("every mistake is refused with the name of its field", () => {
  const bad = (raw, message) => assert.throws(() => parseConfig(raw), (error) => error instanceof ConfigError && message.test(error.message), JSON.stringify(raw));
  bad([], /must be a JSON object/);
  bad({ machines: "laptop" }, /machines must be a list/);
  bad({ machines: [{ ...machine, name: "" }] }, /machines\[0\]\.name must be a non-empty string/);
  bad({ machines: [machine, machine] }, /machines\[1\]\.name "laptop" is used twice/);
  bad({ machines: [{ ...machine, url: "http://127.0.0.1:3773" }] }, /machines\[0\]\.url must look like ws:\/\/host:port/);
  bad({ machines: [{ ...machine, url: "ws://127.0.0.1:3773/ws" }] }, /machines\[0\]\.url/);
  bad({ machines: [{ name: "laptop", url: machine.url }] }, /machines\[0\]\.tokenFile/);
  bad({ rollups: [{ name: "Client A" }] }, /rollups\[0\] needs sourcePath or instanceName/);
  bad({ rollups: [{ name: "Client A", sourcePath: "(" }] }, /rollups\[0\]\.sourcePath is not a valid regular expression/);
  bad({ mirrors: [{ type: "ftp", target: "x" }] }, /mirrors\[0\]\.type must be "scp" or "git"/);
  bad({ mirrors: [{ type: "scp", target: "/local/only" }] }, /mirrors\[0\]\.target must look like host:\/folder/);
  bad({ windowDays: 0 }, /windowDays must be a whole number of at least 1/);
  bad({ catchUpDays: "90" }, /catchUpDays must be a whole number/);
});

test("the config is found by flag, by environment, then in the usual place; a missing or broken file says what to do", () => {
  assert.equal(defaultConfigPath({ TOKEN_LIFETIME_CONFIG: "/etc/tl.json" }), "/etc/tl.json");
  assert.equal(defaultConfigPath({ XDG_CONFIG_HOME: "/xdg" }), "/xdg/token-lifetime/config.json");
  assert.equal(defaultConfigPath({}), join(homedir(), ".config/token-lifetime/config.json"));
  const dir = mkdtempSync(join(tmpdir(), "token-lifetime-config-"));
  assert.throws(() => loadConfig(join(dir, "none.json")), /no config at .*none\.json; run "token-lifetime init"/);
  writeFileSync(join(dir, "broken.json"), "{ not json");
  assert.throws(() => loadConfig(join(dir, "broken.json")), /broken\.json is not valid JSON/);
  writeFileSync(join(dir, "wrong.json"), JSON.stringify({ machines: [{ name: "x" }] }));
  assert.throws(() => loadConfig(join(dir, "wrong.json")), /wrong\.json: machines\[0\]\.url must be a non-empty string/);
  writeFileSync(join(dir, "good.json"), JSON.stringify({ machines: [machine] }));
  assert.equal(loadConfig(join(dir, "good.json")).machines[0].name, "laptop");
});
