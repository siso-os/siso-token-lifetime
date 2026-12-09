// A stand-in for a T3 Code server: one WebSocket endpoint that checks the bearer token and answers a usage request.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const HANDSHAKE_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function textFrame(text) {
  const payload = Buffer.from(text);
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  if (payload.length < 65_536) {
    return Buffer.concat([Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff]), payload]);
  }
  const head = Buffer.alloc(10);
  head[0] = 0x81;
  head[1] = 127;
  head.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([head, payload]);
}

/** Splits whole client frames (always masked) off the front of the buffer; returns what is left over. */
function readFrames(buffer, onFrame) {
  for (;;) {
    if (buffer.length < 2) return buffer;
    let length = buffer[1] & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buffer.length < 4) return buffer;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) return buffer;
      length = Number(buffer.readBigUInt64BE(2));
      offset = 10;
    }
    if (buffer.length < offset + 4 + length) return buffer;
    const mask = buffer.subarray(offset, offset + 4);
    const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
    for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4];
    onFrame(buffer[0] & 0x0f, payload);
    buffer = buffer.subarray(offset + 4 + length);
  }
}

/**
 * `answer(request)` returns the messages to send back, or "close" to drop the connection, or "silence" to say nothing.
 * With `stall`, it accepts the connection and never answers the upgrade, as a hung machine does.
 * Resolves with the server's ws:// address, what it received, a promise for the first pong and a close function.
 */
export function fakeT3({ token = "good-token", answer, stall = false }) {
  const seen = { requests: [], pongs: 0, refused: 0 };
  let gotPong;
  const firstPong = new Promise((resolve) => {
    gotPong = resolve;
  });
  const sockets = new Set();
  const server = createServer();
  server.on("upgrade", (request, socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    if (stall) return;
    if (!request.url.startsWith("/ws?orchestrationProtocol=2") || request.headers.authorization !== `Bearer ${token}`) {
      seen.refused += 1;
      socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    const accept = createHash("sha1").update(request.headers["sec-websocket-key"] + HANDSHAKE_GUID).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = readFrames(Buffer.concat([pending, chunk]), (opcode, payload) => {
        if (opcode === 0x8) {
          socket.end(Buffer.from([0x88, 0x00]));
          return;
        }
        if (opcode !== 0x1) return;
        const message = JSON.parse(payload.toString("utf8"));
        if (message._tag === "Pong") {
          seen.pongs += 1;
          gotPong();
        }
        if (message._tag !== "Request") return;
        seen.requests.push(message);
        const reply = answer(message);
        if (reply === "close") socket.destroy();
        else if (reply !== "silence") for (const part of reply) socket.write(textFrame(JSON.stringify(part)));
      });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `ws://127.0.0.1:${server.address().port}`,
        seen,
        firstPong,
        close: () =>
          new Promise((done) => {
            for (const socket of sockets) socket.destroy();
            server.close(done);
          }),
      });
    });
  });
}

export const success = (value) => [{ _tag: "Ping" }, [{ _tag: "Exit", requestId: "1", exit: { _tag: "Success", value } }]];

export function bucket(day, provider, model, sourcePath, tokens, extra = {}) {
  return {
    day,
    provider,
    model,
    sourcePath,
    totals: { uncachedInputTokens: tokens, cachedInputTokens: 0, cacheCreationTokens: 0, outputTokens: 0, reasoningTokens: 0 },
    costUsd: tokens / 1_000_000,
    cacheSavingsUsd: 0,
    costSource: "modelPriced",
    records: 1,
    unpricedRecords: 0,
    sessions: 1,
    ...extra,
  };
}

export function summary(buckets, extra = {}) {
  return {
    contractVersion: 6,
    buckets,
    sources: [{ status: "ok" }, { status: "missing" }],
    accessRequests: [],
    ...extra,
  };
}
