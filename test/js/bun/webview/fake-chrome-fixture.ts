// Stands in for Chrome in webview-chrome-pipe.test.ts. The runtime spawns
// `bun <chrome switches> fake-chrome-fixture.ts` (bun ignores the switches)
// and this file speaks the --remote-debugging-pipe protocol back to it:
// NUL-delimited CDP JSON, commands arriving on fd 3, replies and events
// leaving on fd 4. It implements just enough of CDP for navigate(),
// evaluate() and screenshot(). evaluate() runs the expression in this
// process, which is how the tests move chosen payloads across the pipes and
// how they make the fake browser misbehave on cue (the __fake_* globals).
import { closeSync, readSync, writeSync } from "node:fs";

const COMMANDS = 3;
const REPLIES = 4;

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

// `--subframe-navigation`: every document load commits a subframe navigation
// too, the way a page holding an <iframe> does.
const subframeNavigation = process.argv.includes("--subframe-navigation");

const NO_REPLY = Symbol("no reply");
let commandsClosed = false;
// The session of the command being handled, so a __fake_* global that an
// evaluate() runs can emit events on it.
let currentSessionId: string | undefined;
// One script per CDP method, run once as the next command of that method is
// read and before it is handled (see __fake_on_next).
const onNext = new Map<string, string>();
// How many document.title fetches the runtime has sent: one per navigation.
let titleFetches = 0;
let failNextTitleFetch: string | undefined;
// What document.title answers.
let documentTitle = "fake chrome";
// The live document has committed and has not fired its load event.
let documentLoading = false;
// The loader of the live document, as Page.getFrameTree reports it.
let liveLoaderId = "";
Object.assign(globalThis, {
  __fake_exit(code: number): never {
    process.exit(code);
  },
  // The page does something of its own while a command of the runtime's is on
  // its way: `script` runs as the next `method` command is read, before the
  // fake handles or answers it. That is how an event that was already in the
  // pipe reaches the runtime after it wrote the command.
  __fake_on_next(method: string, script: string) {
    onNext.set(method, script);
  },
  // The page commits a same-document navigation of its own, the way
  // history.pushState() and history.replaceState() do:
  // Page.navigatedWithinDocument with nothing before it, no new history entry.
  __fake_replace_state(url: string) {
    if (historyIndex >= 0) history[historyIndex].url = url;
    event("Page.navigatedWithinDocument", { frameId: mainFrameId(), url, navigationType: "historyApi" });
    if (!documentLoading) event("Page.frameStoppedLoading", { frameId: mainFrameId() });
  },
  // The page follows a #fragment link of its own, or assigns location.hash:
  // a new history entry, and a commit that reports "fragment" the way a
  // traversal's does.
  __fake_hash_change(url: string) {
    pushEntry(url);
    commitSameDocument(url);
  },
  // An <iframe> follows a #fragment link of its own.
  __fake_subframe_hash_change(url: string) {
    commitSameDocument(url, "SUB");
  },
  // The next document.title fetch fails. The default message is what Chrome
  // answers when the document it was sent to is gone by the time the renderer
  // runs it.
  __fake_fail_next_title_fetch(message = "Cannot find context with specified id") {
    failNextTitleFetch = message;
  },
  __fake_set_title(title: string) {
    documentTitle = title;
  },
  // The page navigates itself to a new document (a link, `location.href = ...`):
  // it commits, and only __fake_load_event() finishes it. The new document
  // has a title of its own.
  __fake_page_commit(url: string) {
    loads++;
    documentTitle = "page's own";
    documentLoading = true;
    liveLoaderId = "P" + loads;
    pushEntry(url);
    event("Page.frameNavigated", {
      frame: { id: "F", loaderId: liveLoaderId, url, mimeType: "text/html" },
      type: "Navigation",
    });
  },
  // The load event of the document that is live, the way one arrives for a
  // document the page itself navigated to. It names no frame and no loader.
  __fake_load_event() {
    documentLoading = false;
    event("Page.loadEventFired", { timestamp: ++loads });
    event("Page.frameStoppedLoading", { frameId: mainFrameId() });
  },
  // The load of the live document is cut short (window.stop(), a download):
  // it is complete, no load event fires, and the main frame reports the stop.
  __fake_stop_loading() {
    documentLoading = false;
    event("Page.frameStoppedLoading", { frameId: mainFrameId() });
  },
  // An <iframe> makes a history entry of its own (a #fragment link in it).
  // A traversal over that entry moves only the iframe.
  __fake_subframe_entry() {
    pushEntry(history[historyIndex].url, true);
    commitSameDocument("http://fake/subframe#in", "SUB");
  },
  // How many document.title fetches the runtime has sent so far.
  __fake_title_fetches() {
    return titleFetches;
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

// The way Chrome's JSON encoder writes text: every non-ASCII code unit escaped.
function sendEscaped(message: unknown) {
  const json = JSON.stringify(message).replace(
    /[\u0080-\uffff]/g,
    c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  sendBytes(Buffer.from(json + "\0"));
}

// Sends the message with BAD_UTF8's first byte overwritten by 0xff, which is
// never a valid UTF-8 byte.
function sendWithInvalidUtf8(message: unknown) {
  const bytes = Buffer.from(JSON.stringify(message) + "\0");
  bytes[bytes.indexOf(BAD_UTF8)] = 0xff;
  sendBytes(bytes);
}

// An event on the session of the command being handled.
function event(method: string, params: unknown) {
  send({ method, params, sessionId: currentSessionId });
}

// Page.navigatedWithinDocument and Page.frameStoppedLoading name a frame by
// id and nothing else. In Chrome the main frame's id is the target's id, and
// session "S<n>" is attached to target "T<n>". Page.frameNavigated keeps the
// id "F" that it has always had here: only a subframe's commit has a parentId.
function mainFrameId() {
  return "T" + currentSessionId?.slice(1);
}

let targets = 0;
let loads = 0;
let entries = 0;

// Session history, the way the browser keeps it: Page.navigate appends,
// Page.getNavigationHistory reports it, Page.navigateToHistoryEntry moves
// inside it. Two URLs that differ only after the '#' are the same document.
const history: { id: number; url: string; subframe?: boolean }[] = [];
let historyIndex = -1;
const documentOf = (url: string) => url.split("#")[0];
const fragmentOf = (url: string) => (url.includes("#") ? url.slice(url.indexOf("#")) : "");
// A URL with "never-load" in it starts loading and never commits, the way a
// server that accepts the connection and then says nothing looks. One with
// "stall-on-return" loads when navigated to, but a history traversal back to
// it starts and never commits. One with "bfcached" in it comes back whole
// from the back-forward cache when a history traversal returns to it, and one
// with "bfcached-loading" in it went into the cache before it had loaded. One
// with "stops-first" in it is a page whose main frame reports that it stopped
// loading (an <iframe> it added has finished) after Chrome answered a
// same-document navigation and before that navigation commits. One with
// "cancelled" in it is a page whose Navigation API handler calls
// preventDefault(): a same-document navigation is answered and never commits.
// One with "restarts" in it is a <frameset> page, where the renderer turns a
// same-document navigation into a document load. One with "boot-hash" in it
// sets location.hash as it loads. One with "no-navigation-type" in it is a
// Chrome older than 129, which sends Page.navigatedWithinDocument without
// the field. One with "drops-commit" in it is a document whose
// Page.frameNavigated never reaches the session, the way Chrome loses one
// when another navigation of the page ends without a commit at that moment.
// One with "cut-short" in it is a document whose load stops before its load
// event. One with "drops-events" in it loses its load event as well, and
// only the stop of the frame arrives. One with "reopened" in it is a document
// that a script opened again with document.open() and never closed: it stays
// "loading" for good. One with "reload-early" in it commits and loads a reload
// before Page.reload is answered, and one with "reload-stalls" never commits it.
const neverLoads = (url: string) => url.includes("never-load");
const stallsOnReturn = (url: string) => url.includes("stall-on-return");
const bfcached = (url: string) => url.includes("bfcached");
const cachedWhileLoading = (url: string) => url.includes("bfcached-loading");
const stopsFirst = (url: string) => url.includes("stops-first");
const cancelled = (url: string) => url.includes("cancelled");
const restarts = (url: string) => url.includes("restarts");
const bootHash = (url: string) => url.includes("boot-hash");
const noNavigationType = (url: string) => url.includes("no-navigation-type");
const dropsCommit = (url: string) => url.includes("drops-commit") || url.includes("drops-events");
const dropsLoadEvent = (url: string) => url.includes("drops-events");
const reopened = (url: string) => url.includes("reopened");
const cutShort = (url: string) => url.includes("cut-short");
const reloadEarly = (url: string) => url.includes("reload-early");
const reloadStalls = (url: string) => url.includes("reload-stalls");
// Chrome keeps a text directive in the history entry and in the URL a
// document loads with, and drops it from the document's own URL.
const withoutTextDirective = (url: string) => url.replace(/#?:~:.*$/, "");

function pushEntry(url: string, subframe = false) {
  history.length = historyIndex + 1;
  history.push(subframe ? { id: ++entries, url, subframe } : { id: ++entries, url });
  historyIndex = history.length - 1;
}

// A document commits: Page.frameNavigated, with the fragment split off into
// frame.urlFragment. A fresh load ("Navigation") ends with the load event. A
// page restored from the back-forward cache is whole as it commits, so
// nothing follows, and Chrome reports the stop of the frame before the
// commit. A page that went into the cache before it had loaded goes on
// loading: __fake_load_event() finishes it.
function commitDocument(url: string, type: "Navigation" | "BackForwardCacheRestore") {
  const fragment = fragmentOf(url);
  const restored = type === "BackForwardCacheRestore";
  if (restored) event("Page.frameStoppedLoading", { frameId: mainFrameId() });
  liveLoaderId = restored ? "B" + history[historyIndex].id : "L" + loads;
  const frame = { id: "F", loaderId: liveLoaderId, url: documentOf(url), mimeType: "text/html" };
  if (!dropsCommit(url)) {
    event("Page.frameNavigated", { frame: fragment ? { ...frame, urlFragment: fragment } : frame, type });
  }
  if (restored) {
    documentLoading = cachedWhileLoading(url);
    return;
  }
  if (cutShort(url)) return event("Page.frameStoppedLoading", { frameId: mainFrameId() });
  if (subframeNavigation) {
    const subframe = { id: "SUB", parentId: "F", loaderId: "S" + loads, url: "http://fake/subframe" };
    event("Page.frameNavigated", { frame: { ...subframe, mimeType: "text/html" }, type });
  }
  if (bootHash(url) && !url.endsWith("#booted")) {
    // location.hash in a document that still loads replaces the entry's URL.
    history[historyIndex].url = url + "#booted";
    documentLoading = true;
    commitSameDocument(url + "#booted");
    documentLoading = false;
  }
  if (!dropsLoadEvent(url)) event("Page.loadEventFired", { timestamp: loads });
  event("Page.frameStoppedLoading", { frameId: mainFrameId() });
  // Send one stray event per load, with a missing or unusable sessionId.
  if (malformed === "detach-no-session-id") send({ method: "Target.detachedFromTarget", params: {} });
  if (malformed === "event-bad-utf8") {
    sendWithInvalidUtf8({ method: "Page.loadEventFired", params: {}, sessionId: BAD_UTF8 });
  }
}

// A same-document navigation commits, with the document's own URL. No load
// event follows. navigationType is what Chrome 129 and later add: "fragment"
// for a #fragment target and for a history traversal.
function commitSameDocument(target: string, frameId = mainFrameId()) {
  const url = withoutTextDirective(target);
  const navigationType = noNavigationType(url) ? {} : { navigationType: "fragment" };
  event("Page.navigatedWithinDocument", { frameId, url, ...navigationType });
  // Chrome reports the stop of a frame that is not in the middle of a load.
  if (!documentLoading) event("Page.frameStoppedLoading", { frameId });
}

async function handle(command: { id: number; method: string; params?: any; sessionId?: string }) {
  const { id, method, params = {}, sessionId } = command;
  currentSessionId = sessionId;
  const reply = (result: unknown) => send(sessionId ? { id, result, sessionId } : { id, result });

  const script = onNext.get(method);
  if (script !== undefined) {
    onNext.delete(method);
    (0, eval)(script);
  }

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
      const url: string = params.url;
      if (navigateError) return reply({ frameId: "F", errorText: navigateError });
      if (malformed === "navigate-bad-utf8") {
        return sendWithInvalidUtf8({ id, result: { frameId: "F", errorText: BAD_UTF8 }, sessionId });
      }
      // A #fragment target of the current document keeps that document.
      const current = history[historyIndex]?.url;
      const sameDocument = current !== undefined && documentOf(current) === documentOf(url) && fragmentOf(url) !== "";
      if (!sameDocument) loads++;
      // The reply names a loaderId only for a navigation that loads a document.
      reply(sameDocument ? { frameId: "F" } : { frameId: "F", loaderId: "L" + loads });
      if (neverLoads(url)) return;
      if (sameDocument && cancelled(url)) return event("Page.frameStoppedLoading", { frameId: mainFrameId() });
      if (sameDocument && stopsFirst(url)) event("Page.frameStoppedLoading", { frameId: mainFrameId() });
      pushEntry(url);
      if (sameDocument && restarts(url)) {
        loads++;
        return commitDocument(url, "Navigation");
      }
      return sameDocument ? commitSameDocument(url) : commitDocument(url, "Navigation");
    }
    case "Page.getNavigationHistory":
      return reply({ currentIndex: historyIndex, entries: history });
    case "Page.navigateToHistoryEntry": {
      const target = history.findIndex(entry => entry.id === params.entryId);
      if (target === -1) return reply({});
      const url = history[target].url;
      const sameDocument = documentOf(history[historyIndex].url) === documentOf(url);
      // Between an entry that an <iframe> made and its neighbour only the iframe moves.
      const subframeOnly = history[Math.max(target, historyIndex)].subframe === true;
      reply({});
      if (neverLoads(url) || stallsOnReturn(url)) return;
      historyIndex = target;
      if (subframeOnly) return commitSameDocument("http://fake/subframe", "SUB");
      if (sameDocument) return commitSameDocument(url);
      if (bfcached(url)) return commitDocument(url, "BackForwardCacheRestore");
      loads++;
      return commitDocument(url, "Navigation");
    }
    case "Page.getFrameTree": {
      const url = history[historyIndex]?.url ?? "about:blank";
      const fragment = fragmentOf(url);
      const frame = { id: "F", loaderId: liveLoaderId, url: documentOf(url), mimeType: "text/html" };
      return reply({ frameTree: { frame: fragment ? { ...frame, urlFragment: fragment } : frame } });
    }
    case "Page.reload": {
      const url = history[historyIndex].url;
      loads++;
      if (reloadStalls(url)) return reply({});
      if (reloadEarly(url)) {
        commitDocument(url, "Navigation");
        return reply({});
      }
      reply({});
      return commitDocument(url, "Navigation");
    }
    case "Page.captureScreenshot":
      return reply({ data: screenshotBase64 });
    case "Input.dispatchMouseEvent":
      mouseEvents.push({ type: params.type, x: params.x, y: params.y });
      return reply({});
    case "Runtime.evaluate": {
      // The title fetch. Behind a same-document commit it asks for the title
      // only of a document that has loaded, and gets null from one that has not.
      const whenLoaded = params.expression === "document.readyState==='complete'?document.title:null";
      if (whenLoaded || params.expression === "document.title") {
        titleFetches++;
        if (noTitleReply) return;
        if (failNextTitleFetch !== undefined) {
          const error = { code: -32000, message: failNextTitleFetch };
          failNextTitleFetch = undefined;
          return send({ id, error, sessionId });
        }
        if (whenLoaded && (documentLoading || reopened(history[historyIndex]?.url ?? ""))) {
          return reply({ result: { type: "object", subtype: "null", value: null } });
        }
        return sendEscaped({ id, result: { result: { type: "string", value: documentTitle } }, sessionId });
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
