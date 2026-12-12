// Stands in for Chrome in webview-chrome-pipe.test.ts. The runtime spawns
// `bun <chrome switches> fake-chrome-fixture.ts` (bun ignores the switches)
// and this file speaks the --remote-debugging-pipe protocol back to it:
// NUL-delimited CDP JSON, commands arriving on fd 3, replies and events
// leaving on fd 4. It implements just enough of CDP for navigate(),
// evaluate() and screenshot(). evaluate() runs the expression in this
// process, which is how the tests move chosen payloads across the pipes and
// how they make the fake browser misbehave on cue (the __fake_* globals).
import { closeSync, mkdirSync, readSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";

const COMMANDS = 3;
const REPLIES = 4;

// The profile directory the runtime hands us (`--user-data-dir=<dir>`). The
// runtime puts its flag before the script, so it lands in execArgv; a
// `backend.argv` one comes after the script and lands in argv, and Chrome takes
// it with one dash too. A real browser fills the directory; one file is enough
// for a deletion to have to be recursive.
const userDataDir = [...process.execArgv, ...process.argv]
  .map(a => /^--?user-data-dir=(.*)$/s.exec(a)?.[1])
  .find(dir => dir !== undefined);
if (userDataDir) writeFileSync(join(userDataDir, "Local State"), "{}");

// `--profile-files=<n>`: as many files as a used profile has, in directories
// of 100, so that a deletion of the profile takes a while.
const profileFiles = Number(
  process.argv.find(a => a.startsWith("--profile-files="))?.slice("--profile-files=".length) ?? 0,
);
for (let i = 0; userDataDir && i < profileFiles; i++) {
  const dir = join(userDataDir, "Default", String(Math.floor(i / 100)));
  if (i % 100 === 0) mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, String(i)), "");
}

// `--helper`: a child that outlives us, the way Chrome's network service
// outlives the browser process and writes to the profile on its way out. It
// writes once we are gone (it reads EOF on the pipe we hold). A real helper
// then exits by itself. This one stays for a minute, longer than any test
// waits, and it holds our stdout: a reader of that pipe sees EOF only once the
// helper has been killed, which makes a kill that misses it visible.
let helper: Bun.Subprocess | undefined;
if (userDataDir && process.argv.includes("--helper")) {
  const cacheDir = join(userDataDir, "Cache", "Cache_Data");
  helper = Bun.spawn({
    cmd: [
      process.execPath,
      "-e",
      `await Bun.stdin.text();
       const fs = require("node:fs");
       fs.mkdirSync(${JSON.stringify(cacheDir)}, { recursive: true });
       fs.writeFileSync(${JSON.stringify(join(cacheDir, "index"))}, "late");
       setTimeout(() => {}, 60_000);`,
    ],
    stdin: "pipe",
    stdout: "inherit",
    stderr: "ignore",
  });
}

// Same bytes as SCREENSHOT_BYTES in the test file.
const screenshot = Buffer.alloc(100_000);
for (let i = 0; i < screenshot.length; i++) screenshot[i] = (i * 7) & 0xff;
const screenshotBase64 = screenshot.toString("base64");

// `--exit-delay=<ms>`: how long the process outlives the command pipe, the way
// a real browser takes a moment to shut down after the pipe closes. Default 0.
const exitDelay = Number(process.argv.find(a => a.startsWith("--exit-delay="))?.slice("--exit-delay=".length) ?? 0);

// `--no-title-reply`: never answer the document.title fetch that follows
// Page.loadEventFired, so the runtime's Navigate slot stays pending forever.
const noTitleReply = process.argv.includes("--no-title-reply");

// `--navigate-error=<errorText>`: Page.navigate answers with errorText, the
// way real Chrome reports e.g. net::ERR_NAME_NOT_RESOLVED, instead of
// navigating.
const navigateError = process.argv.find(a => a.startsWith("--navigate-error="))?.slice("--navigate-error=".length);

// `--cdp-error-on=<method>`: that method's reply is a CDP protocol error
// ({"error":{"code":-32000,...}}), the way real Chrome rejects e.g.
// Page.navigate for a URL it cannot parse.
const cdpErrorOn = process.argv.find(a => a.startsWith("--cdp-error-on="))?.slice("--cdp-error-on=".length);

// `--malformed=<kind>` omits or corrupts a field that real Chrome always sends. One kind per run:
//   attach-no-session-id   Target.attachToTarget replies with {}
//   attach-bad-utf8        ... replies with a sessionId that isn't valid UTF-8
//   attach-non-ascii       ... replies with a sessionId that's valid UTF-8 but not ASCII
//   click-no-value         the click(selector) check replies without result.value
//   click-huge-value       ... replies with a position too large for a double (1e999)
//   detach-no-session-id   Target.detachedFromTarget arrives with params {}
//   event-bad-utf8         a page event arrives with an invalid UTF-8 sessionId
//   navigate-bad-utf8      Page.navigate replies with an errorText that isn't valid UTF-8
const malformed = process.argv.find(a => a.startsWith("--malformed="))?.slice("--malformed=".length);

// Placeholder that sendWithInvalidUtf8() corrupts after encoding, since
// JSON.stringify can't emit invalid UTF-8.
const BAD_UTF8 = "not-utf8";

const NO_REPLY = Symbol("no reply");
let commandsClosed = false;
Object.assign(globalThis, {
  __fake_exit(code: number): never {
    process.exit(code);
  },
  __fake_helper_pid() {
    return helper?.pid;
  },
  // The command gets no reply, ever.
  __fake_no_reply() {
    return NO_REPLY;
  },
  // The process stays alive; only the reply pipe goes away.
  __fake_close_replies() {
    closeSync(REPLIES);
    return NO_REPLY;
  },
  // The process stays alive and keeps the reply pipe open, but stops reading
  // commands and closes its end of that pipe, so the parent's next write fails.
  __fake_close_commands() {
    commandsClosed = true;
    closeSync(COMMANDS);
    setInterval(() => {}, 2 ** 30);
  },
  // Returns every Input.dispatchMouseEvent this process has received, in order.
  __fake_mouse_events() {
    return mouseEvents;
  },
});

const mouseEvents: { type: string; x: number; y: number }[] = [];

function sendBytes(bytes: Buffer) {
  let written = 0;
  while (written < bytes.length) written += writeSync(REPLIES, bytes, written, bytes.length - written);
}

function send(message: unknown) {
  sendBytes(Buffer.from(JSON.stringify(message) + "\0"));
}

// Sends the message with BAD_UTF8's first byte overwritten by 0xff, which is
// never a valid UTF-8 byte.
function sendWithInvalidUtf8(message: unknown) {
  const bytes = Buffer.from(JSON.stringify(message) + "\0");
  bytes[bytes.indexOf(BAD_UTF8)] = 0xff;
  sendBytes(bytes);
}

let targets = 0;
let loads = 0;

async function handle(command: { id: number; method: string; params?: any; sessionId?: string }) {
  const { id, method, params = {}, sessionId } = command;
  const reply = (result: unknown) => send(sessionId ? { id, result, sessionId } : { id, result });
  const event = (name: string, eventParams: unknown) => send({ method: name, params: eventParams, sessionId });

  if (method === cdpErrorOn) {
    const error = { code: -32000, message: "Cannot navigate to invalid URL" };
    return send(sessionId ? { id, error, sessionId } : { id, error });
  }

  switch (method) {
    case "Target.createTarget":
      return reply({ targetId: "T" + ++targets });
    case "Target.attachToTarget":
      if (malformed === "attach-no-session-id") return reply({});
      if (malformed === "attach-bad-utf8") return sendWithInvalidUtf8({ id, result: { sessionId: BAD_UTF8 } });
      if (malformed === "attach-non-ascii") return reply({ sessionId: "S\u0100" });
      return reply({ sessionId: "S" + params.targetId.slice(1) });
    case "Page.navigate": {
      if (navigateError) return reply({ frameId: "F", errorText: navigateError });
      if (malformed === "navigate-bad-utf8") {
        return sendWithInvalidUtf8({ id, result: { frameId: "F", errorText: BAD_UTF8 }, sessionId });
      }
      const loaderId = "L" + ++loads;
      reply({ frameId: "F", loaderId });
      event("Page.frameNavigated", { frame: { id: "F", loaderId, url: params.url, mimeType: "text/html" } });
      event("Page.loadEventFired", { timestamp: loads });
      // Send one stray event per load, with a missing or unusable sessionId.
      if (malformed === "detach-no-session-id") send({ method: "Target.detachedFromTarget", params: {} });
      if (malformed === "event-bad-utf8") {
        sendWithInvalidUtf8({ method: "Page.loadEventFired", params: {}, sessionId: BAD_UTF8 });
      }
      return;
    }
    case "Page.captureScreenshot":
      return reply({ data: screenshotBase64 });
    case "Input.dispatchMouseEvent":
      mouseEvents.push({ type: params.type, x: params.x, y: params.y });
      return reply({});
    case "Runtime.evaluate": {
      if (params.expression === "document.title") {
        if (noTitleReply) return;
        return reply({ result: { type: "string", value: "fake chrome" } });
      }
      // This is the click(selector) actionability check. It needs a DOM, so
      // reply with a fixed [cx, cy] instead of running it.
      if (params.expression.includes("elementFromPoint")) {
        if (malformed === "click-no-value") return reply({ result: { type: "undefined" } });
        // JSON.stringify encodes 1e999 (Infinity) as null, so splice the
        // literal in by hand.
        if (malformed === "click-huge-value") {
          const frame = JSON.stringify({ id, result: { result: { type: "object", value: "HUGE" } }, sessionId });
          return sendBytes(Buffer.from(frame.replace('"HUGE"', "[1e999,0]") + "\0"));
        }
        return reply({ result: { type: "object", value: [12, 34] } });
      }
      let value: unknown;
      try {
        value = await (0, eval)(params.expression);
      } catch (e) {
        return reply({
          result: { type: "object", subtype: "error" },
          exceptionDetails: { text: "Uncaught", exception: { description: String(e) } },
        });
      }
      if (value === NO_REPLY) return;
      if (value === undefined) return reply({ result: { type: "undefined" } });
      return reply({ result: { type: typeof value, value } });
    }
    default:
      // Page.enable, Runtime.enable, Target.closeTarget, Input.*: nothing to say.
      return reply({});
  }
}

const chunk = Buffer.alloc(64 * 1024);
let pending = Buffer.alloc(0);
while (!commandsClosed) {
  let n: number;
  try {
    n = readSync(COMMANDS, chunk);
  } catch {
    break;
  }
  if (n === 0) {
    // The parent closed its end: it is gone or shutting down.
    if (exitDelay > 0) await Bun.sleep(exitDelay);
    process.exit(0);
  }
  pending = Buffer.concat([pending, chunk.subarray(0, n)]);
  let nul: number;
  while ((nul = pending.indexOf(0)) !== -1) {
    const message = pending.subarray(0, nul).toString();
    pending = pending.subarray(nul + 1);
    await handle(JSON.parse(message));
    if (commandsClosed) break;
  }
}
