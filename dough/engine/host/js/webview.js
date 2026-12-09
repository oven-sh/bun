"use strict";
// `Bun.WebView`
const errors = require("internal/errors");
const devtools = require("internal/devtools");
const { EventTarget } = require("internal/web");
const { withCode, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE } = errors;
const { stringify } = JSON;
const MODIFIERS = [/^(?:[Aa]lt|[Oo]ption)$/, /^[Cc](?:ontrol|trl)$/, /^(?:[Mm]eta|[Cc]md|[Cc]ommand)$/, /^[Ss]hift$/];
const WHAT = { __proto__: null, navigate: "a navigation", evaluate: "an evaluate()", screenshot: "a screenshot()", misc: "a simple operation", cdp: "a cdp()" };
let pageOf;

const isObject = v => Object(v) === v;
const badType = message => withCode("ERR_INVALID_ARG_TYPE", message);
const badValue = message => withCode("ERR_INVALID_ARG_VALUE", message);
const badState = message => withCode("ERR_INVALID_STATE", "Invalid state: " + message);
const missing = message => withCode("ERR_METHOD_NOT_IMPLEMENTED", message);

function expectSize(width, height) {
  if (width === 0 || width > 16384) throw ERR_OUT_OF_RANGE("width", ">= 1 and <= 16384", width);
  if (height === 0 || height > 16384) throw ERR_OUT_OF_RANGE("height", ">= 1 and <= 16384", height);
}

function isChrome(type) {
  if (type !== "chrome" && type !== "webkit") throw badValue('backend.type must be "webkit" or "chrome"');
  return type === "chrome";
}

function isInherited(backend, name) {
  const v = backend[name];
  if (v === undefined || v === "inherit" || v === "ignore") return v === "inherit";
  throw (typeof v === "string" ? badValue : badType)(`backend.${name} must be "inherit" or "ignore"`);
}

function readBackend(backend, how) {
  const { type } = backend;
  if (typeof type !== "string") throw badType("backend.type must be a string");
  how.isChrome = isChrome(type);
  const { path = "" } = backend;
  if (typeof path !== "string") throw badType("backend.path must be a string");
  how.path = path;
  const { url } = backend;
  if (typeof url === "string") {
    if (!how.isChrome) throw badValue('backend.url requires type: "chrome"');
    if (!/^wss?:\/\//.test(url))
      throw badValue("backend.url must be a ws:// URL (read DevToolsActivePort from Chrome's profile dir, or omit url to auto-detect)");
    how.url = url;
  } else if (url !== false && url !== undefined) throw badType("backend.url must be a ws:// string or false");
  how.skipsDetection = url === false;
  const { argv = [] } = backend;
  if (!Array.isArray(argv)) throw badType("backend.argv must be an array of strings");
  for (let i = 0, n = argv.length; i < n; i++) {
    if (typeof (how.argv[i] = argv[i]) !== "string") throw badType("backend.argv entries must be strings");
  }
  if (how.url && (path || how.argv.length > 0))
    throw badValue("backend.url (connect mode) cannot be combined with backend.path or backend.argv (spawn mode)");
  how.stdout = isInherited(backend, "stdout");
  how.stderr = isInherited(backend, "stderr");
}

function directoryIn(store) {
  if (typeof store === "string" && store !== "ephemeral") throw badValue('dataStore must be "ephemeral" or { directory: string }');
  if (!isObject(store)) return "";
  const { directory } = store;
  if (typeof directory !== "string") throw badType("dataStore.directory must be a string");
  return directory;
}

function optionsFrom(given) {
  const how = { __proto__: null, width: 800, height: 600, isChrome: true, path: "", argv: [], first: "" };
  if (!isObject(given)) return how;
  given = binding.unpolluted(given);
  for (const name of ["width", "height"]) {
    const v = given[name];
    if (typeof v === "number") how[name] = v >>> 0;
  }
  if (given.headless === false) throw missing("headless: false is not yet implemented");
  const { backend } = given;
  if (typeof backend === "string") how.isChrome = isChrome(backend);
  else if (isObject(backend)) readBackend(binding.unpolluted(backend), how);
  const { url = "" } = given;
  if (typeof url !== "string") throw badType("url must be a string");
  how.first = url;
  const { console } = given;
  how.onConsole = console !== undefined && console === globalThis.console ? true : console;
  if (console !== undefined && how.onConsole !== true && typeof console !== "function")
    throw badType("console must be globalThis.console or a function");
  how.directory = directoryIn(given.dataStore);
  return how;
}

function open(view, method) {
  const page = pageOf(view);
  if (page === undefined) throw errors.ERR_INVALID_THIS("WebView");
  if (page.isClosed) throw badState(`WebView.${method}: view is closed`);
  return page;
}

function free(page, slot) {
  if (page.slots[slot]) throw badState(WHAT[slot] + " is already pending");
  return page;
}

function stillOpen(page) {
  if (page.isClosed) throw withCode("ERR_INVALID_STATE", "WebView is closed");
  return page;
}

function text(v, name) {
  if (typeof v !== "string") throw ERR_INVALID_ARG_TYPE(name, "of type string", v);
  return v;
}

function selectorFrom(v) {
  if (text(v, "selector") === "") throw ERR_INVALID_ARG_VALUE("selector", v, "must not be empty");
  return v;
}

function oneOf(options, name, all, listed) {
  const { [name]: v = all[0] } = options;
  if (typeof v !== "string") throw badType(name + " must be a string");
  if (!all.includes(v)) throw badValue(`${name} must be ${listed}`);
  return v;
}

function modifiersFrom(list) {
  let bits = 0;
  for (let i = 0, n = Array.isArray(list) ? list.length : 0; i < n; i++) {
    const name = `${list[i]}`;
    MODIFIERS.forEach((pattern, at) => void (pattern.test(name) && (bits |= 1 << at)));
  }
  return bits;
}

function timeoutIn(options) {
  const { timeout } = options;
  return typeof timeout === "number" ? Math.max(timeout, 0) >>> 0 : 30000;
}

function clickOptions(given) {
  const options = isObject(given) ? given : { __proto__: null };
  const { button } = options;
  const modifiers = modifiersFrom(options.modifiers);
  const { clickCount: count } = options;
  const clickCount = typeof count === "number" ? Math.min(Math.max(count | 0, 1), 3) : 1;
  return [timeoutIn(options), { button: button === "right" || button === "middle" ? button : "left", clickCount, modifiers }];
}

function setCallback(view, name, v) {
  const page = pageOf(view);
  if (page === undefined) return;
  if (v != null && typeof v !== "function") throw ERR_INVALID_ARG_TYPE("callback", "of type function", v);
  page[name] = v ?? null;
}

class WebView extends EventTarget {
  #page;

  static {
    pageOf = v => (isObject(v) && #page in v ? v.#page : undefined);
  }

  constructor(options) {
    const how = optionsFrom(options);
    expectSize(how.width, how.height);
    if (!how.isChrome) throw missing('Bun.WebView with backend "webkit" is only available on macOS; use backend: "chrome"');
    if (binding.parentLine !== undefined)
      throw withCode("ERR_INVALID_STATE", 'Bun.WebView with backend "chrome" is only available on the main thread');
    super();
    this.#page = devtools.newPage(this, how.width, how.height, how);
    if (this.#page === undefined) {
      const why = how.url
        ? "Failed to connect to Chrome (check backend.url is a valid ws:// debugger endpoint)"
        : "Failed to spawn Chrome (set BUN_CHROME_PATH, backend.path, or install Chrome/Chromium)";
      throw withCode("ERR_DLOPEN_FAILED", why);
    }
    this.#page.onConsole = how.onConsole;
    if (how.first) binding.markAsHandled(this.#page.navigate(how.first));
  }

  static closeAll() {
    require("internal/chrome").kill();
  }

  navigate(url) {
    const page = open(this, "navigate");
    return text(url, "url"), free(page, "navigate").navigate(url);
  }

  evaluate(script) {
    const page = open(this, "evaluate");
    return text(script, "script"), free(page, "evaluate").evaluate(script);
  }

  screenshot(given = undefined) {
    const page = open(this, "screenshot");
    const options = isObject(given) ? given : { __proto__: null };
    const format = oneOf(options, "format", ["png", "jpeg", "webp"], '"png", "jpeg", or "webp"');
    const { quality = 80 } = options;
    if (typeof quality !== "number") throw badType("quality must be a number");
    if (!(quality >= 0 && quality <= 100)) throw ERR_OUT_OF_RANGE("quality", ">= 0 and <= 100", quality);
    const encoding = oneOf(options, "encoding", ["blob", "buffer", "base64", "shmem"], '"blob", "buffer", "base64", or "shmem"');
    return stillOpen(free(page, "screenshot")).screenshot(format, quality | 0, encoding);
  }

  cdp(method, params = undefined) {
    const page = open(this, "cdp");
    if (page.session === "") throw badState("WebView.cdp(): no session - await navigate() first");
    text(method, "method");
    const json = params == null ? "{}" : stringify(params);
    if (json?.[0] !== "{") throw badType("params must be a JSON-serializable object");
    return free(stillOpen(page), "cdp").ask(method, json);
  }

  click(x, y, options = undefined) {
    const page = open(this, "click");
    if (typeof x === "string") {
      const [timeout, how] = (selectorFrom(x), clickOptions(y));
      return free(page, "misc").clickOn(x, timeout, how);
    }
    const [left, top, [, how]] = [Math.fround(+x), Math.fround(+y), clickOptions(options)];
    return free(page, "misc").click(left, top, how);
  }

  type(what) {
    const page = open(this, "type");
    return text(what, "text"), free(page, "misc").type(what);
  }

  press(key, options = undefined) {
    const page = open(this, "press");
    text(key, "key");
    const modifiers = isObject(options) ? modifiersFrom(options.modifiers) : 0;
    if (key.length !== 1 && !devtools.isKey(key)) {
      throw ERR_INVALID_ARG_VALUE("key", key, "must be a virtual key name (Enter, Tab, Escape, Arrow*, etc.) or a single character");
    }
    return free(page, "misc").press(key, modifiers);
  }

  scroll(dx, dy) {
    const page = open(this, "scroll");
    const [x, y] = [+dx, +dy];
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw ERR_INVALID_ARG_VALUE("dx/dy", Number.isFinite(x) ? y : x, "must be finite");
    return free(page, "misc").scroll(x, y);
  }

  scrollTo(selector, given = undefined) {
    const page = open(this, "scrollTo");
    selectorFrom(selector);
    const options = isObject(given) ? given : { __proto__: null };
    const timeout = timeoutIn(options);
    const { block } = options;
    if (typeof block === "string" && !["start", "center", "end", "nearest"].includes(block)) {
      throw ERR_INVALID_ARG_VALUE("block", block, 'must be "start", "center", "end", or "nearest"');
    }
    return free(page, "misc").scrollTo(selector, timeout, typeof block === "string" ? block : "center");
  }

  resize(width, height) {
    const page = open(this, "resize");
    const [w, h] = [width >>> 0, height >>> 0];
    expectSize(w, h);
    return free(page, "misc").resize(w, h);
  }

  goBack() {
    return free(open(this, "goBack"), "navigate").go(-1);
  }

  goForward() {
    return free(open(this, "goForward"), "navigate").go(1);
  }

  reload() {
    return free(open(this, "reload"), "navigate").reload();
  }

  close() {
    const page = pageOf(this);
    if (page?.isClosed === false) page.close();
  }

  get url() {
    return pageOf(this)?.url ?? "";
  }

  get title() {
    return pageOf(this)?.title ?? "";
  }

  get loading() {
    return pageOf(this)?.isLoading ?? false;
  }

  get onNavigated() {
    return pageOf(this)?.onNavigated;
  }

  set onNavigated(v) {
    setCallback(this, "onNavigated", v);
  }

  get onNavigationFailed() {
    return pageOf(this)?.onNavigationFailed;
  }

  set onNavigationFailed(v) {
    setCallback(this, "onNavigationFailed", v);
  }
}

const proto = WebView.prototype;
for (const name of Object.getOwnPropertyNames(proto)) Object.defineProperty(proto, name, { __proto__: null, enumerable: name !== "constructor" });
errors.arrange(proto, ["constructor"]);
Object.defineProperty(proto, Symbol.toStringTag, { __proto__: null, value: "WebView", configurable: true });
for (const key of [Symbol.dispose, Symbol.asyncDispose]) {
  const { close } = proto;
  Object.defineProperty(proto, key, { __proto__: null, value: { close() { return close.call(this); } }.close, configurable: true });
}
binding.showValues(proto);
errors.withoutNew(WebView, "Class constructor @ cannot be invoked without 'new'");
exports.WebView = WebView;
