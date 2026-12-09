"use strict";
// What `Bun.WebView` asks of Chrome, by its DevTools protocol
const errors = require("internal/errors");
const chrome = require("internal/chrome");
const { dispatchAt, listenersOf, newMessage, trusted } = binding.events();
const { parse, stringify } = JSON;
const within = (v, ...names) => names.reduce(binding.option, v);
const SLOTS = ["navigate", "evaluate", "screenshot", "misc", "cdp"];
const LEVELS = { __proto__: null, error: "error", assert: "error", warning: "warn", debug: "debug", info: "info" };
const KEYS = {
  __proto__: null,
  Enter: ["Enter", 13, "\r"],
  Tab: ["Tab", 9, "\t"],
  Space: [" ", 32, " "],
  Backspace: ["Backspace", 8, ""],
  Delete: ["Delete", 46, ""],
  Escape: ["Escape", 27, ""],
  ArrowLeft: ["ArrowLeft", 37, ""],
  ArrowRight: ["ArrowRight", 39, ""],
  ArrowUp: ["ArrowUp", 38, ""],
  ArrowDown: ["ArrowDown", 40, ""],
  Home: ["Home", 36, ""],
  End: ["End", 35, ""],
  PageUp: ["PageUp", 33, ""],
  PageDown: ["PageDown", 34, ""],
};
const ACTIONABLE = `(async (sel, timeout) => {
const deadline = performance.now() + timeout;
let last;
document.querySelector(sel);
for (;;) {
  await new Promise(f => requestAnimationFrame(f));
  const el = document.querySelector(sel);
  if (el) {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (r.width > 0 && r.height > 0 && cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight) {
      const held = [];
      for (let e = el; e; e = e.parentElement)
        for (const a of e.getAnimations()) if (a.pending && a.timeline?.currentTime != null) held.push([a, a.currentTime]);
      if (last && last.l === r.left && last.t === r.top && last.w === r.width && last.h === r.height &&
          !last.held.some(([a, t]) => a.playState === "running" && a.currentTime === t)) {
        const hit = document.elementFromPoint(cx, cy);
        if (hit === el || el.contains(hit)) return [cx, cy];
      }
      last = { l: r.left, t: r.top, w: r.width, h: r.height, held };
    } else last = undefined;
  } else last = undefined;
  if (performance.now() > deadline) throw "timeout waiting for '" + sel + "' to be actionable";
}
})`;
const SCROLL_TO = `(async (sel, timeout, block) => {
const deadline = performance.now() + timeout;
for (;;) {
  const el = document.querySelector(sel);
  if (el) { el.scrollIntoView({ block, behavior: 'instant' }); return; }
  if (performance.now() > deadline) throw "timeout waiting for '" + sel + "'";
  await new Promise(f => requestAnimationFrame(f));
}
})`;

let line, hold, ownConsole;
let lastId = 0;
let lastPage = 0;
let lastMemory = 0;
/** Whether the message at hand is valid UTF-8 */
let isIntact = true;
/** By the number of the command */
const pending = new Map();
/** By their number. They can be collected. */
const pages = new Map();
/** The numbers of pages */
const sessions = new Map();
/** The pages that owe an answer */
const busy = new Set();
const collected = new FinalizationRegistry(forget);

const textOf = v => (typeof v === "string" && (isIntact || !v.includes("\ufffd")) ? v : "");
const sessionOf = v => (typeof v === "string" && /^[\0-\x7f]+$/.test(v) ? v : "");
const integerOf = v => (typeof v === "number" ? v | 0 : 0);

function newError(message) {
  const e = new Error(message);
  delete e.stack;
  return e;
}

function call(f, ...given) {
  try {
    f?.(...given);
  } catch (e) {
    binding.reportError(e);
  }
}

function updateHold() {
  let isWanted = false;
  for (const all of [pages, pending]) all.forEach(() => (isWanted = true));
  if (hold !== undefined) binding.keepAlive(hold, isWanted);
  if (!isWanted && line?.rest() === false) line = undefined;
}

function forget(number) {
  sessions.forEach((of, session) => of === number && sessions.delete(session));
  pending.forEach((it, id) => it.page === number && pending.delete(id));
  pages.delete(number);
  updateHold();
}

function lost(reason) {
  if (line === undefined) return;
  line.close();
  line = undefined;
  pending.clear();
  sessions.clear();
  const all = [...pages.values()];
  pages.clear();
  const error = newError(reason);
  for (const each of all) each.deref()?.end(error, false);
  updateHold();
}

function retire() {
  lost("WebView closed: its test file finished");
  chrome.retire();
  hold = undefined;
}

function hear(text, isUtf8) {
  let message;
  try {
    message = { __proto__: null, ...parse(text) };
  } catch {
    return;
  }
  isIntact = isUtf8;
  if (message.id) call(hearAnswer, message);
  else call(hearEvent, textOf(message.method), message.params, message.sessionId);
}

function hearAnswer({ id, result, error }) {
  const entry = pending.get(id);
  pending.delete(id);
  const page = pages.get(entry?.page)?.deref();
  if (page === undefined) return;
  if (error === undefined) entry.then.call(page, result, entry.slot);
  else page.fail(entry.slot, textOf(within(error, "message")) || "CDP error", entry.then !== page.learnTitle);
}

function hearEvent(method, params, session) {
  if (session) return pages.get(sessions.get(sessionOf(session)))?.deref()?.hear(method, params);
  const number = method === "Target.detachedFromTarget" ? sessions.get(sessionOf(within(params, "sessionId"))) : undefined;
  if (number === undefined) return;
  pages.get(number)?.deref()?.end(newError("page detached (crashed or closed)"), false);
  forget(number);
}

const listener = { hear, lost, isPending: id => pending.has(id), change: to => void (line = to) };

function open(how) {
  hold ??= binding.newHold(retire);
  if (how.url) return chrome.connect(how.url, listener);
  const found = how.skipsDetection || how.path || how.argv.length > 0 ? "" : chrome.detect();
  return found ? chrome.connect(found, listener, how) : chrome.spawn(how, listener);
}

function errorFrom(details) {
  if (Object(details) !== details) return newError("JavaScript exception");
  const { exception, text, lineNumber, columnNumber, url } = { __proto__: null, ...details };
  const stack = textOf(within(exception, "description")) || textOf(within(exception, "value")) || textOf(text) || "JavaScript exception";
  const [first] = stack.split("\n", 1);
  const colon = first.indexOf(": ");
  const e = new Error(colon >= 0 && colon < 32 ? first.slice(colon + 2) : first);
  const more = { line: integerOf(lineNumber) + 1, column: integerOf(columnNumber) + 1, ...(textOf(url) && { sourceURL: url }), stack };
  for (const name of Object.keys(more)) Object.defineProperty(e, name, { __proto__: null, value: more[name], writable: true, configurable: true });
  return e;
}

function valueOfRemote(it) {
  if (Object(it) !== it || Array.isArray(it)) return;
  const { type, value, description } = { __proto__: null, ...it };
  if (type === "string") return textOf(value);
  if (type === "number") return typeof value === "number" ? value : 0;
  if (type === "boolean") return value === true;
  if (type === "bigint" || type === "symbol") return textOf(description);
  return type === "undefined" ? undefined : it;
}

function inSharedMemory(bytes) {
  const name = `/bun-chrome-${process.pid}-${++lastMemory}`;
  require("fs").writeFileSync("/dev/shm" + name, bytes, { __proto__: null, flag: "wx", mode: 0o600 });
  return { name, size: bytes.length };
}

class Page {
  number = ++lastPage;
  isClosed = false;
  isLoading = false;
  url = "";
  title = "";
  session = "";
  target = "";
  onNavigated = null;
  onNavigationFailed = null;
  /** A function, or true for the console */
  onConsole;
  slots = { __proto__: null };

  constructor(view, width, height) {
    this.view = view;
    this.width = width;
    this.height = height;
    pages.set(this.number, new WeakRef(this));
    collected.register(this, this.number);
  }

  /** `params` is JSON, or what is to become so. `then` is called with the result. */
  send(method, params, slot = undefined, then = undefined) {
    const id = ++lastId;
    const session = this.session && !this.isClosed ? `,"sessionId":"${this.session}"` : "";
    const text = typeof params === "string" ? params : stringify({ __proto__: null, ...params });
    if (then !== undefined) pending.set(id, { page: this.number, slot, then });
    line?.send(`{"id":${id},"method":${stringify(method)}${session},"params":${text}}`, then === undefined ? 0 : id);
  }

  begin(slot, method, params, then = this.finish) {
    if (line === undefined) return Promise.reject(newError("Chrome connection is not available"));
    const made = Promise.withResolvers();
    this.slots[slot] = made;
    busy.add(this);
    this.send(method, params, slot, then);
    updateHold();
    return made.promise;
  }

  #take(slot) {
    const it = this.slots[slot];
    this.slots[slot] = undefined;
    if (SLOTS.every(each => this.slots[each] === undefined)) busy.delete(this);
    return it;
  }

  resolve(slot, value) {
    this.#take(slot)?.resolve(value);
  }

  reject(slot, error) {
    this.#take(slot)?.reject(error);
  }

  finish(result, slot) {
    this.resolve(slot, undefined);
  }

  fail(slot, message, isHeard = true) {
    const error = newError(message);
    const hasNotLoaded = slot === "navigate" && isHeard;
    if (hasNotLoaded) this.isLoading = false;
    this.reject(slot, error);
    if (hasNotLoaded) call(this.onNavigationFailed, error, undefined);
  }

  end(error, isQuiet) {
    this.isLoading = false;
    for (const slot of SLOTS) {
      if (isQuiet && this.slots[slot]) binding.markAsHandled(this.slots[slot].promise);
      this.reject(slot, error);
    }
    this.isClosed = true;
  }

  close() {
    this.end(newError("WebView closed"), true);
    if (this.target) this.send("Target.closeTarget", { targetId: this.target });
    forget(this.number);
  }

  navigate(url) {
    const { width, height } = this;
    const promise = this.session
      ? this.begin("navigate", "Page.navigate", { url }, this.#hasBegunToLoad)
      : this.begin("navigate", "Target.createTarget", { url: "about:blank", newWindow: true, width, height }, result => this.#attach(result, url));
    if (this.slots.navigate) this.isLoading = true;
    return promise;
  }

  #attach(created, url) {
    this.target = textOf(within(created, "targetId"));
    this.send("Target.attachToTarget", { targetId: this.target, flatten: true }, "navigate", attached => {
      this.session = sessionOf(within(attached, "sessionId"));
      if (this.session === "") return this.fail("navigate", "malformed attach response");
      if (!sessions.has(this.session)) sessions.set(this.session, this.number);
      this.send("Page.enable", {}, "navigate", () => {
        this.send("Runtime.enable", {});
        this.send("Page.navigate", { url }, "navigate", this.#hasBegunToLoad);
      });
    });
  }

  #hasBegunToLoad(result, slot) {
    const text = within(result, "errorText");
    if (typeof text === "string" && text !== "") this.fail(slot, textOf(text) || "navigation failed");
  }

  learnTitle(result, slot) {
    this.title = textOf(within(result, "result", "value"));
    this.resolve(slot, undefined);
  }

  go(steps) {
    return this.begin("navigate", "Page.getNavigationHistory", {}, (history, slot) => {
      if (Object(history) !== history) return this.reject(slot, newError("malformed history response"));
      const entries = within(history, "entries"), at = integerOf(within(history, "currentIndex")) + steps;
      const entry = Array.isArray(entries) && at >= 0 ? entries.at(at) : undefined;
      if (entry === undefined) return this.resolve(slot, undefined);
      this.send("Page.navigateToHistoryEntry", { entryId: integerOf(within(entry, "id")) }, slot, () => {});
    });
  }

  reload() {
    return this.begin("navigate", "Page.reload", {}, () => {});
  }

  #run(slot, expression, then) {
    return this.begin(slot, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, result => {
      if (within(result, "exceptionDetails") === undefined) then(within(result, "result"));
      else this.reject(slot, errorFrom(result.exceptionDetails));
    });
  }

  evaluate(script) {
    const expression = `(async()=>{return await (${script})})()`;
    return this.#run("evaluate", expression, it => this.resolve("evaluate", within(it, "type") === "undefined" ? undefined : within(it, "value")));
  }

  ask(method, params) {
    return this.begin("cdp", method, params, result => this.resolve("cdp", result));
  }

  screenshot(format, quality, encoding) {
    return this.begin("screenshot", "Page.captureScreenshot", { format, quality }, (result, slot) => {
      const data = textOf(within(result, "data"));
      if (encoding === "base64") return this.resolve(slot, data);
      let bytes;
      try {
        bytes = Uint8Array.fromBase64(data);
      } catch {
        return this.reject(slot, newError("screenshot: invalid base64"));
      }
      if (encoding === "buffer") return this.resolve(slot, Buffer.from(bytes.buffer));
      if (encoding === "blob") return this.resolve(slot, new Blob([bytes], { type: "image/" + format }));
      try {
        this.resolve(slot, inSharedMemory(bytes));
      } catch (e) {
        this.reject(slot, newError(`shm_open: ${e.message}`));
      }
    });
  }

  click(x, y, how) {
    this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, ...how });
    return this.begin("misc", "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, ...how });
  }

  clickOn(selector, timeout, how) {
    return this.#run("misc", `${ACTIONABLE}(${stringify(selector)},${timeout})`, it => {
      const [x, y] = Array.isArray(within(it, "value")) && it.value.length === 2 ? it.value : [NaN, NaN];
      if (!Number.isFinite(x) || !Number.isFinite(y)) return this.reject("misc", newError("malformed click response"));
      this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, ...how });
      this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, ...how }, "misc", this.finish);
    });
  }

  scrollTo(selector, timeout, block) {
    return this.#run("misc", `${SCROLL_TO}(${stringify(selector)},${timeout},"${block}")`, () => this.resolve("misc", undefined));
  }

  type(text) {
    return this.begin("misc", "Input.insertText", { text });
  }

  press(name, modifiers) {
    const [key, windowsVirtualKeyCode, text] = KEYS[name] ?? [name, 0, name];
    this.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, text, windowsVirtualKeyCode, modifiers });
    return this.begin("misc", "Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode, modifiers });
  }

  scroll(deltaX, deltaY) {
    return this.begin("misc", "Input.dispatchMouseEvent", { type: "mouseWheel", x: this.width / 2, y: this.height / 2, deltaX, deltaY });
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    return this.begin("misc", "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  }

  hear(method, params) {
    if (method === "Page.frameNavigated") {
      this.url = textOf(within(params, "frame", "url"));
      call(this.onNavigated, this.url, undefined);
    } else if (method === "Page.loadEventFired") {
      this.isLoading = false;
      this.send("Runtime.evaluate", { expression: "document.title", returnByValue: true }, "navigate", this.learnTitle);
    } else if (method === "Runtime.consoleAPICalled") {
      if (this.onConsole && Object(params) === params) this.#log(textOf(within(params, "type")), within(params, "args"));
    } else if (listenersOf(this.view, method).length > 0) {
      dispatchAt(this.view, trusted(newMessage(method, params, Object.freeze([]))));
    }
  }

  #log(type, given) {
    const values = Array.isArray(given) ? given.map(valueOfRemote) : [];
    if (this.onConsole === true) (ownConsole ??= binding.newConsole())[LEVELS[type] ?? "log"](...values);
    else (0, this.onConsole)(type || "log", ...values);
  }
}

/** Undefined if there is no browser to be had */
exports.newPage = function (view, width, height, how) {
  line ??= binding.asHost(open, how);
  return line && new Page(view, width, height);
};
exports.isKey = name => name in KEYS;
