// One question to one T3 Code server: its usage summary for a span of UTC days (the numbers on T3's Usage page).
const REQUEST_ID = "1";

/**
 * Resolves with T3's UsageSummary. Needs a bearer session with the `diagnostics:read` scope and Node 22 or newer,
 * whose built-in WebSocket takes request headers.
 */
export function fetchUsageSummary({
  url,
  token,
  sinceDay,
  untilDay,
  timeoutMs = 20 * 60_000,
  connectTimeoutMs = 60_000,
  WebSocketImpl = globalThis.WebSocket,
}) {
  return new Promise((resolve, reject) => {
    if (typeof WebSocketImpl !== "function") {
      reject(new Error("this Node has no built-in WebSocket; use Node 22 or newer"));
      return;
    }
    const socket = new WebSocketImpl(`${url}/ws?orchestrationProtocol=2`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    let settled = false;
    const settle = (finish, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(connectTimer);
      finish(value);
      try {
        socket.close();
      } catch {}
    };
    const timer = setTimeout(
      () => settle(reject, new Error(`no answer after ${Math.round(timeoutMs / 60_000)} minutes`)),
      timeoutMs,
    );
    // A machine that is asleep or hung accepts nothing, or accepts and says nothing; the long wait is for the answer.
    const connectTimer = setTimeout(
      () => settle(reject, new Error(`no connection after ${Math.round(connectTimeoutMs / 1000)} seconds; is the machine awake?`)),
      connectTimeoutMs,
    );
    socket.addEventListener("open", () => {
      clearTimeout(connectTimer);
      socket.send(
        JSON.stringify({
          _tag: "Request",
          id: REQUEST_ID,
          tag: "server.getUsageSummary",
          payload: { sinceDay, untilDay, timeZone: "UTC", awaitRefresh: true },
          headers: [],
        }),
      );
    });
    // A refused sign-in arrives as an error and then a close, with no reason either time.
    socket.addEventListener("error", (event) =>
      settle(reject, new Error(`could not connect (${event.message || "is the server up, and is the token a live session?"})`)),
    );
    socket.addEventListener("close", (event) =>
      settle(reject, new Error(`connection closed (${event.code}) before the answer`)),
    );
    socket.addEventListener("message", (event) => {
      let messages;
      try {
        messages = [].concat(JSON.parse(String(event.data)));
      } catch {
        return;
      }
      for (const message of messages) {
        if (message?._tag === "Ping") socket.send(JSON.stringify({ _tag: "Pong" }));
        if (message?._tag !== "Exit" || String(message.requestId) !== REQUEST_ID) continue;
        if (message.exit?._tag === "Success") settle(resolve, message.exit.value);
        else settle(reject, new Error(`T3 refused the request: ${JSON.stringify(message.exit ?? null).slice(0, 300)}`));
      }
    });
  });
}
