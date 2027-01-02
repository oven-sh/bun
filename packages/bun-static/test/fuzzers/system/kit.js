// What the suites share. "<suite> <first seed> <count> [steps to skip]" prints a line for each case.

import { readdirSync } from "node:fs";

const skipped = new Set((process.argv[4] ?? "").split(",").filter(Boolean).map(Number));
let state = 0,
  seed = 0,
  step = 0,
  lines = [];
/** Odd arguments mostly start the engine, so only some runs of seeds have them. */
export let isWild = false;
/** In half of them, nothing starts it on purpose. */
export let isTame = false;

function next() {
  let z = (state = (state + 0x9e3779b9) | 0);
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return (z ^ (z >>> 15)) >>> 0;
}
function reseed() {
  logsInStep = 0;
  state = seed;
  state = next() ^ Math.imul(step, 0x85ebca6b);
}
export const int = n => (n ? next() % n : 0);
export const chance = p => next() < p * 2 ** 32;
export const pick = (...list) => list[int(list.length)];
export const times = (n, f) => Array.from({ length: n }, (_, k) => f(k));
export const rarely = (usual, ...others) => (chance(0.12) ? pick(...others) : usual);
export const odd = (usual, ...others) => (isWild && chance(0.12) ? pick(...others) : usual);
export const junk = usual =>
  isWild && chance(0.06)
    ? pick(undefined, null, -1, 1.5, NaN, Infinity, 2 ** 32, "", "x", "7", true, false, {}, [])
    : usual;
/** Some of the properties. */
export const some = (o, p = 0.4) =>
  Object.fromEntries(
    Object.entries(o)
      .filter(() => chance(p))
      .map(([k, v]) => [k, junk(v)]),
  );
/** The list, or only its start. */
export const cut = (least, ...list) => list.slice(0, least + int(list.length - least + 1)).map(junk);
export const size = () =>
  chance(0.9) ? pick(0, 1, 2, int(16), int(40), int(300)) : pick(4096, 8192, 16384, 65536, 262144) + int(3) - 1;
export function text(n = size()) {
  const parts = pick(
    ["a", "b", " ", "\n"],
    ["a", "é", "\n", "0f"],
    ["x", "あ", "😀", "\r\n", "\n"],
    ["a", "\ud800", "\udc00", "\ufeff", "\0", "\r", "ÿ", "="],
  );
  const unit = times(Math.min(n, 61), () => pick(...parts)).join("");
  return n ? unit.repeat(Math.ceil(n / unit.length)).slice(0, n) : "";
}
export function bytes(n = size()) {
  if (chance(0.5)) return Buffer.from(text(n));
  const b = Buffer.alloc(n);
  for (let k = 0; k < n; k++) b[k] = next();
  return b;
}
/** The same bytes as any kind of view, perhaps of a larger buffer. */
export function view(b = bytes()) {
  const whole = new Uint8Array(b.length + 16).fill(0x2a);
  whole.set(b, 8);
  switch (int(9)) {
    case 0:
      return new Uint8Array(b);
    case 1:
      return whole.subarray(8, -8);
    case 2:
      return new DataView(whole.buffer, 8, b.length);
    case 3:
      return b.length % 2 ? b : new Uint16Array(whole.buffer, 8, b.length / 2);
    case 4:
      return Buffer.from(whole.buffer, 8, b.length);
    default:
      return b;
  }
}
export const data = () => (chance(0.5) ? text() : view());
export const encoding = () =>
  odd(
    pick("utf8", "utf8", "utf-8", "latin1", "hex", "base64", "base64url", "utf16le", "ascii", "binary", "ucs2"),
    "UTF8",
    "Hex",
    "buffer",
    "utf-16le",
    "nope",
    "",
    null,
  );
export function pieces(b, count = int(4)) {
  const ends = [
    ...times(count, () => (chance(0.7) ? int(Math.min(b.length, 400) + 1) : Math.max(b.length - int(12), 0))).sort(
      (x, y) => x - y,
    ),
    b.length,
  ];
  return ends.map((end, k) => b.slice(k ? ends[k - 1] : 0, end));
}
export function damage(b, tokens = ["\0", "\xff", "\x80"]) {
  const at = chance(0.7) ? int(Math.min(b.length, 300) + 1) : Math.max(b.length - int(12), 0);
  const added = Buffer.from(pick("", String.fromCharCode(int(256)), pick(...tokens), pick(...tokens)), "latin1");
  return Buffer.concat([b.subarray(0, at), added, b.subarray(at + pick(0, 1, 1, int(6), rarely(0, 1e9)))]);
}

export const turn = () => new Promise(resolve => setImmediate(resolve));
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const nothing = () => {};

const hidden = [];

/** Keeps a port or a directory out of the log. */
export const hide = (value, name) => void hidden.push([`${value}`, name]);
function digest(s) {
  let hash = 0;
  for (let k = 0; k < s.length; k++) hash = (Math.imul(hash, 31) + s.charCodeAt(k)) | 0;
  return hash >>> 0;
}
let width = 44;
export const widen = n => void (width = n);
function brief(s, most = width) {
  if (s.length < 20000) for (const [value, name] of hidden) s = s.replaceAll(value, name);
  return s.length > most ? `${JSON.stringify(s.slice(0, most / 2))}…${s.length}/${digest(s)}` : JSON.stringify(s);
}
export function show(x, depth = 0) {
  if (typeof x === "string") return brief(x);
  if (typeof x === "function") return "function";

  if (typeof x === "bigint") return `${x}n`;
  if (typeof x !== "object" || !x) return Object.is(x, -0) ? "-0" : String(x);
  if (depth > 4) return "…";
  const inner = y => show(y, depth + 1);
  if (x instanceof Error) {
    const facts = ["code", "errno", "syscall", "path", "dest", "status", "signal", "killed", "cause"].filter(
      key => x[key] !== undefined,
    );
    return `${x.name}(${facts.map(key => `${key}=${inner(x[key])}`)})⟦${brief(x.message, 200).slice(1, -1)}⟧`;
  }
  if (Array.isArray(x)) return `[${x.map(inner)}]`;
  const kind = x.constructor?.name ?? "";
  if (ArrayBuffer.isView(x))
    return kind + brief(Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString("latin1"), 20);
  if (x instanceof ArrayBuffer) return kind + brief(Buffer.from(x).toString("latin1"));
  if (x instanceof Date) return kind + x.getTime();
  return kind && kind !== "Object" ? `<${kind}>` : `{${Object.keys(x).map(key => `${key}:${inner(x[key])}`)}}`;
}
/** Sorts what was logged since the last argument, where the order is free. */
export const sortLatest = () => lines.push(...lines.splice(lines.findLastIndex(line => line[0] === ">") + 1).sort());
/** Says when the latest lines were logged, if there are new ones. */
export const markLatest = time => lines.at(-1)?.[0] === "@" || lines.push(`@${time}`);
export function log(label, ...values) {
  lines.push(`${label} ${values.map(x => show(x)).join(" ")}`);
  if (!isTame && seed % 5 === 4 && settings.startsEngine && chanceOfEngine()) throughEngine();
}
/** Gives the engine the value, and returns it. Simpler text is interpreted without the engine. */
export const throughEngine = x => new Function("x", "/* bun:jsc */ return x")(x);
/** In some cases the engine starts in the middle of a step. */
export const settings = { startsEngine: true, logsErrors: true };
let logsInStep = 0;
const chanceOfEngine = () => step === 1 + (seed % 7) && ++logsInStep === 1 + (seed % 3);
/** Logs the arguments, and then the result. */
export function call(label, f, ...args) {
  if (args.length) log(`>${label}`, ...args);
  try {
    const result = f(...args);
    return (log(label, result), result);
  } catch (error) {
    log(`${label} throws`, error);
  }
}
export async function wait(label, f, ...args) {
  if (args.length) log(`>${label}`, ...args);
  let how = "throws";
  try {
    const promise = f(...args);
    how = "rejects";
    const result = await promise;
    return (log(label, result), result);
  } catch (error) {
    log(`${label} ${how}`, error);
  }
}
/** Logs how a promise ends, whenever that is. */
export function watch(label, f) {
  const own = lines;
  try {
    Promise.resolve(f()).then(
      x => own === lines && log(label, x),
      error => own === lines && log(`${label} rejects`, error),
    );
  } catch (error) {
    log(`${label} throws`, error);
  }
}
/** Each step has random numbers of its own, so that the others stay as they are without it. */
export function* steps(count) {
  for (let k = 0; k < count; k++) if ((step++, reseed(), !skipped.has(step))) yield step;
  (step++, reseed());
}
export const one = actions => pick(...Object.values(actions))();

export function begin(n) {
  [seed, step, lines, isWild, isTame] = [n, 0, [], n % 800 >= 600, n % 800 < 400];
  reseed();
}
export async function main(run, close) {
  const [first, count] = [+process.argv[2], +process.argv[3]];
  process.on("uncaughtException", error => settings.logsErrors && log("uncaught", error));
  process.on("unhandledRejection", error => settings.logsErrors && log("unhandled", error));
  for (let n = first; n < first + count; n++) {
    begin(n);
    let timer;
    const limit = new Promise(
      resolve => (timer = setTimeout(() => resolve(log("TIMEOUT")), +(process.env.PATIENCE ?? 4000))),
    );
    await Promise.race([run(n).catch(error => log("CASE", error)), limit]);
    await turn();
    clearTimeout(timer);
    console.log(JSON.stringify([n, step, lines]));
  }
  // For leaks.ts: the same cases again and again, with the size of the heap and of the process after each third.
  for (let third = 0; third < 3 && process.env.ROUNDS; third++) {
    for (let k = 0; k < count * process.env.ROUNDS; k++)
      (begin(first + (k % count)), await run(seed).catch(nothing), await turn());
    (await sleep(20), Bun.gc(true), await turn(), Bun.gc(true));
    console.error(
      "sizes",
      process.memoryUsage().heapUsed,
      process.memoryUsage().rss,
      readdirSync("/proc/self/fd").length,
    );
  }
  await close?.();
  console.log(JSON.stringify([-1, readdirSync("/proc/self/fd").length, []]));
  process.exit(0);
}
