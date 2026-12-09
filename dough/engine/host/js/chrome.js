"use strict";
// The browser behind `Bun.WebView`: how it is found and started, and the line to it
const fs = require("fs");
const { isUtf8 } = require("buffer");
const messages = require("internal/messages");
const { addEventListener } = require("internal/web").EventTarget.prototype;
const { WebSocket } = require("internal/websocket");
const { send: sendText, close: hangUp } = WebSocket.prototype;
const STATION = "\0chrome";
const NAMES = "google-chrome-stable google-chrome chromium-browser chromium brave-browser microsoft-edge chrome".split(" ");
const PLACES = [
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  "/snap/bin/chromium",
  "/usr/bin/brave-browser",
  "/snap/bin/brave",
  "/usr/bin/microsoft-edge",
];
const PROFILES = "google-chrome google-chrome-beta google-chrome-unstable chromium BraveSoftware/Brave-Browser microsoft-edge".split(" ");
const FLAGS = (
  "--remote-debugging-pipe --headless --no-first-run --no-default-browser-check --disable-gpu --disable-extensions " +
  "--disable-background-networking --disable-background-timer-throttling --disable-backgrounding-occluded-windows " +
  "--disable-renderer-backgrounding --disable-ipc-flooding-protection --no-startup-window"
).split(" ");
let running = null;
let station;
let directories = 0;

function unlessItThrows(todo) {
  try {
    return todo();
  } catch {}
}

const isExecutable = path => unlessItThrows(() => (fs.accessSync(path, fs.constants.X_OK), fs.statSync(path).isFile()));

function shellOfPlaywright() {
  const cache = binding.getenv("HOME") + "/.cache/ms-playwright";
  const all = unlessItThrows(() => fs.readdirSync(cache, { __proto__: null, withFileTypes: true })) ?? [];
  const revisions = all.filter(it => it.isDirectory()).map(it => +/^chromium_headless_shell-(\d+)$/.exec(it.name)?.[1] || 0);
  const paths = [`chrome-headless-shell-linux-${binding.arch}/chrome-headless-shell`, ...(binding.arch === "arm64" ? ["chrome-linux/headless_shell"] : [])];
  return paths.map(path => `${cache}/chromium_headless_shell-${Math.max(0, ...revisions)}/${path}`).find(isExecutable);
}

function find() {
  const PATH = binding.getenv("PATH") ?? "";
  const found = binding.getenv("BUN_CHROME_PATH") ?? NAMES.map(name => binding.which(name, { PATH })).find(path => path);
  return found ?? PLACES.find(isExecutable) ?? shellOfPlaywright();
}

function newDirectory() {
  const number = (directories++).toString(16).toUpperCase().padStart(8, "0");
  const path = `${require("os").tmpdir()}/.${require("crypto").randomBytes(8).toString("hex")}-${number}.bun-chrome`;
  fs.mkdirSync(path, 0o700);
  return path;
}

/** Of a browser that is running and lets itself be debugged */
exports.detect = function () {
  const home = binding.getenv("HOME");
  for (const profile of home?.startsWith("/") ? PROFILES : []) {
    const text = unlessItThrows(() => fs.readFileSync(`${home}/.config/${profile}/DevToolsActivePort`, "utf8")) ?? "";
    const [port, path] = text.split("\n").map(line => line.trim());
    const url = `ws://127.0.0.1:${+port}${path}`;
    if (/^\d+$/.test(port) && port > 0 && port < 65536 && path?.startsWith("/")) return url.length > 128 ? "" : url;
  }
  return "";
};

const kill = process => unlessItThrows(() => process?.signal(9));

/** In whichever thread */
exports.kill = function () {
  if (binding.parentLine === undefined) return void kill(running);
  const to = binding.newStation(STATION);
  messages.send(to, 0, null);
  binding.closeLine(to);
};

function obeyWorkers() {
  station = binding.newStation(STATION);
  binding.listen(station, () => {
    while (messages.take(station)) kill(running);
    return false;
  });
  binding.whenAllIsOver = () => kill(running);
}

/** Nobody hears of its end. */
exports.retire = function () {
  kill(running);
  running = null;
  if (station !== undefined) binding.closeLine(station);
  station = undefined;
};

function launch({ path, argv, directory, stdout, stderr }, theirs) {
  const file = path || find();
  const words = [file, "--user-data-dir=" + (directory || newDirectory()), ...FLAGS, ...argv];
  const nowhere = () => binding.openHandle("/dev/null", 2, 0);
  const fds = [nowhere(), stdout ? 1 : nowhere(), stderr ? 2 : nowhere(), binding.duplicate(theirs.fd), theirs];
  return binding.launch(file, words, binding.inheritedLines(), "", fds, false, undefined, undefined, false, undefined, true)[1];
}

/** Messages end with a zero byte. */
class Pipe {
  #socket;
  #listener;
  #unread = [];
  #unsent = [];

  constructor(socket, listener) {
    this.#socket = socket;
    this.#listener = listener;
    socket.reference(false);
    socket.once(false, () => this.#read());
  }

  #read() {
    let bytes = null;
    try {
      bytes = this.#socket.read();
    } catch {}
    if (bytes === null) return this.#listener.lost("Chrome process closed the pipe");
    this.#socket.once(false, () => this.#read());
    if (bytes === undefined) return;
    let from = 0;
    for (let end; (end = bytes.indexOf(0, from)) >= 0; from = end + 1) {
      const message = Buffer.concat([...this.#unread.splice(0), bytes.subarray(from, end)]);
      this.#listener.hear(message.utf8Slice(), isUtf8(message));
    }
    if (from < bytes.length) this.#unread.push(bytes.subarray(from));
  }

  #write() {
    for (let first; (first = this.#unsent.at(0)) !== undefined; this.#unsent.shift()) {
      const written = unlessItThrows(() => this.#socket.write(first)) ?? first.length;
      if (written === first.length) continue;
      this.#unsent[0] = first.subarray(written);
      return this.#socket.once(true, () => this.#write());
    }
  }

  send(text) {
    if (this.#unsent.push(Buffer.from(text + "\0")) === 1) this.#write();
  }

  rest() {
    return true;
  }

  close() {
    this.#socket.close();
  }
}

/** Undefined if it cannot be started */
exports.spawn = function (how, listener) {
  if (running !== null) return;
  const [ours, theirs] = binding.socketPair();
  const started = unlessItThrows(() => launch(how, theirs));
  theirs.close();
  if (typeof started !== "object") return ours.close();
  running = started;
  if (station === undefined) obeyWorkers();
  started.reference(false);
  started.once(false, () => {
    const signal = started.reap()[0] & 127;
    started.close();
    if (running !== started) return;
    running = null;
    listener.lost(signal ? "Chrome killed by signal " + signal : "Chrome exited");
  });
  return new Pipe(ours, listener);
};

class Wire {
  #socket;
  #listener;
  #isOpen = false;
  #waiting = [];

  /** `otherwise` is how to start a browser if there is none after all. */
  constructor(url, listener, otherwise) {
    this.#socket = new WebSocket(url);
    this.#listener = listener;
    const on = (type, todo) => addEventListener.call(this.#socket, type, event => void (this.#listener && todo(event)));
    on("open", () => {
      this.#isOpen = true;
      this.#handTo(this);
    });
    on("message", event => listener.hear(`${event.data}`, true));
    on("close", event => {
      const pipe = otherwise && !this.#isOpen ? exports.spawn(otherwise, listener) : undefined;
      if (pipe === undefined) return listener.lost(`Chrome WebSocket closed (code ${event.code})`);
      listener.change(pipe);
      this.#handTo(pipe);
    });
  }

  #handTo(line) {
    for (const [text, id] of this.#waiting.splice(0)) if (id === 0 || this.#listener.isPending(id)) line.send(text, id);
  }

  send(text, id) {
    if (this.#isOpen) sendText.call(this.#socket, text);
    else this.#waiting.push([text, id]);
  }

  /** Nobody needs it now. Whether it is kept. */
  rest() {
    this.close();
    return false;
  }

  close() {
    this.#listener = null;
    hangUp.call(this.#socket);
  }
}

exports.connect = (url, listener, otherwise) => unlessItThrows(() => new Wire(url, listener, otherwise));
