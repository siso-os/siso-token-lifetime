import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchUsageSummary } from "../src/t3.mjs";
import { fakeT3, success } from "./fake-t3.mjs";

const span = { sinceDay: "2026-01-01", untilDay: "2026-01-14" };

test("asks for UTC days with the bearer token, answers the ping and returns the summary", async () => {
  const server = await fakeT3({ answer: () => success({ buckets: [], marker: 7 }) });
  try {
    const value = await fetchUsageSummary({ url: server.url, token: "good-token", ...span });
    assert.deepEqual(value, { buckets: [], marker: 7 });
    // The pong leaves before the answer is handled, and reaches the server a moment after.
    await server.firstPong;
    assert.equal(server.seen.pongs, 1);
    assert.equal(server.seen.requests.length, 1);
    assert.equal(server.seen.requests[0].tag, "server.getUsageSummary");
    assert.deepEqual(server.seen.requests[0].payload, { ...span, timeZone: "UTC", awaitRefresh: true });
  } finally {
    await server.close();
  }
});

test("a refusal from T3 is an error that carries T3's reason", async () => {
  const exit = { _tag: "Failure", cause: { _tag: "Fail", error: { message: "scope diagnostics:read is required" } } };
  const server = await fakeT3({ answer: () => [{ _tag: "Exit", requestId: "1", exit }] });
  try {
    await assert.rejects(fetchUsageSummary({ url: server.url, token: "good-token", ...span }), /T3 refused the request: .*diagnostics:read/);
  } finally {
    await server.close();
  }
});

test("a token the server does not know never gets an answer", async () => {
  const server = await fakeT3({ answer: () => success({ buckets: [] }) });
  try {
    await assert.rejects(fetchUsageSummary({ url: server.url, token: "stale-token", ...span }), /could not connect|connection closed/);
    assert.equal(server.seen.refused, 1);
    assert.equal(server.seen.requests.length, 0);
  } finally {
    await server.close();
  }
});

test("a connection dropped before the answer is an error, not an empty summary", async () => {
  const server = await fakeT3({ answer: () => "close" });
  try {
    await assert.rejects(fetchUsageSummary({ url: server.url, token: "good-token", ...span }), /could not connect|connection closed/);
  } finally {
    await server.close();
  }
});

test("a server that never answers times out", async () => {
  const server = await fakeT3({ answer: () => "silence" });
  try {
    await assert.rejects(fetchUsageSummary({ url: server.url, token: "good-token", ...span, timeoutMs: 150 }), /no answer after/);
  } finally {
    await server.close();
  }
});

test("a machine that accepts the connection and then says nothing is given up on quickly", async () => {
  const server = await fakeT3({ stall: true });
  const started = Date.now();
  try {
    await assert.rejects(fetchUsageSummary({ url: server.url, token: "good-token", ...span, connectTimeoutMs: 150 }), /no connection after 0 seconds; is the machine awake\?/);
    assert.ok(Date.now() - started < 5_000, "the connect limit applies, not the long wait for an answer");
  } finally {
    await server.close();
  }
});

test("an answer for another request is ignored", async () => {
  const other = { _tag: "Exit", requestId: "99", exit: { _tag: "Success", value: { buckets: "wrong" } } };
  const mine = { _tag: "Exit", requestId: "1", exit: { _tag: "Success", value: { buckets: [] } } };
  const server = await fakeT3({ answer: () => [other, mine] });
  try {
    assert.deepEqual(await fetchUsageSummary({ url: server.url, token: "good-token", ...span }), { buckets: [] });
  } finally {
    await server.close();
  }
});
