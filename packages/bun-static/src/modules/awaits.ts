// In a bundle, a module awaits the promises of its imports. Bun runs all that are ready in one go, in the order in which it has found them.
// So the wrappers that await become bodies for the algorithm of the specification. The outline of parts has no use for those anyway.

import { awaits, boundNames, children, isFunction, type Node } from "../scope";
import type { Edit } from "../sloppy";
import { reach } from "./graph";

/** The statements and declarators of a top level, also within the bundler's wrappers of modules, and what each gives a value to. */
export function* unitsOf(statements: Iterable<Node>): Generator<{ unit: Node; id?: Node; value?: Node }> {
  for (const s of statements)
    for (const unit of s.declarations ?? s.expression?.expressions ?? [s.expression?.type ? s.expression : s])
      if (unit.init?.callee?.name === "__esm" && unit.init.arguments[0]?.body?.type === "BlockStatement")
        yield* unitsOf(unit.init.arguments[0].body.body);
      else if (unit.operator === "=" && !unit.left.object) yield { unit, id: unit.left, value: unit.right };
      else yield { unit, id: unit.id, value: unit.type === "VariableDeclarator" ? unit.init : unit };
}

const wordsOf = (text: string) =>
  text
    .replace(/\\u(?:\{([\dA-F]{1,5})\}|([\dA-F]{4}))/gi, (_, a, b) => String.fromCodePoint(parseInt(a ?? b, 16)))
    .match(/(?<![\w$]|[^.]\.)[\w$\x80-\uffff]+/g) ?? [];
/** Whether it may hand a value on while it is evaluated. */
function acts(root: Node) {
  for (let nodes = [root], n; (n = nodes.pop());) {
    if (/^(Call|New|Assignment|Tagged|Import)/.test(n.type)) return true;
    if (!isFunction(n)) for (const child of children(n)) nodes.push(child);
  }
  return false;
}

/** Such a program can tell that Bun runs the modules of an import() in no asynchronous context. */
export const HAS_CONTEXTS = /\bAsyncLocalStorage\b|"(node:)?domain"\)|from "(node:)?domain"/;
export const LEAVE_CONTEXT = "__later.swapContext?.(void 0)";

export interface Unit {
  /** What it gives a value to. */
  names: string[];
  words: string[];
}
export const unitsIn = (text: string, body: Iterable<Node>) =>
  Array.from(unitsOf(body), ({ unit, id = unit.callee?.name === "__export" && unit.arguments[0], value }) => ({
    names: id ? boundNames(id).map(({ name }) => name as string) : [],
    words: [...new Set(wordsOf(text.slice(unit.start, unit.end)))],
    start: unit.start,
    end: unit.end,
    awaits: awaits(unit),
    acts: !!value && acts(value),
  }));
/** In Bun, an import() does not wait for a module that awaits its promise. Where the promises do not tell, this guesses it by words. */
export function unitsReached(roots: Unit[], units: Unit[]) {
  const named = new Map<string, Unit[]>();
  for (const unit of units) for (const name of unit.names) named.getOrInsert(name, []).push(unit);
  return reach<Unit | string>(roots, from => (typeof from === "string" ? (named.get(from) ?? []) : from.words));
}

/**
 * As `__evaluate` of runtime/loader.js, but without an object for each module, of which there may be thousands.
 * The table has where each list starts, and then the lists: whether the module awaits, and its imports. An ancestor is 0 off the stack.
 * An import() waits neither for its referrer, nor for the modules that are waiting for it and those above them. "Asking" is on its way to its first await.
 * One of a module that awaits is a job ahead of the others, unless one of those is under way and has no more levels of files to read.
 * It may take some jobs until a module awaits the promise, so one that would wait for a module that began before it asks again.
 * A line with a word in capitals at its end is only for the programs that need it.
 */
const EVALUATION = `var __State, __Asking, __Flattest, __UnderWay, __LastEnd;
function __Word(n) { return (__Table.charCodeAt(2 * n) << 15) | __Table.charCodeAt(2 * n + 1); }
function __(n, referrer, waiting) {
  const stack = [], column = () => new Int32Array(COUNT);
  const s = (__State ??= { visits: 0, root: column().fill(-1), ancestor: column(), order: column(), pending: column(), parents: new Map(), waiters: new Map(), errors: new Map() });
  const gated = __Gated(s, referrer, waiting);
  const end = (__LastEnd = [0]); // LEADS
  try {
    __Visit(s, s.root[n] < 0 ? n : s.root[n], stack, gated);
  } catch (error) {
    for (const k of stack) __Reject(s, k, error);
    throw error;
  }
  end[0] = s.visits; // LEADS
  const root = s.root[n];
  return new Promise((resolve, reject) => {
    const answer = () => (s.errors.has(root) ? reject(s.errors.get(root)) : resolve());
    s.order[root] ? __Add(s.waiters, root, answer) : answer();
  });
}
function __Gated(s, referrer, waiting) {
  const gated = new Set(waiting.filter(k => s.order[k]));
  for (const k of gated) for (const parent of s.parents.get(k) ?? []) gated.add(parent);
  if (referrer >= 0 && s.order[referrer] && s.root[referrer] === referrer) gated.add(referrer);
  return gated;
}
function __Waiting(promise, guessed) { // LEADS
  const found = []; // LEADS
  for (const [k, body] of __UnderWay) if (LATER.leadsTo?.(promise, body) ?? guessed.includes(k)) found.push(k); // LEADS
  return found; // LEADS
} // LEADS
function __Meets(s, n, since, seen) { // LEADS
  const root = s.root[n]; // LEADS
  if (seen.has(n) || seen.has(root)) return false; // LEADS
  if ((seen.add(n), root >= 0)) return s.order[root] > 0 && s.order[root] <= since; // LEADS
  for (let at = __Word(n) + 1; at < __Word(n + 1); at++) if (__Meets(s, __Word(at), since, seen)) return true; // LEADS
  return false; // LEADS
} // LEADS
function __Later(n, depth, referrer, waiting, scripts) {
  const outer = LATER.swapContext?.(void 0); // CONTEXTS
  const own = [], promise = __Load(n, depth, referrer, waiting, scripts, own);
  own.push(promise); // LEADS
  LATER.swapContext?.(outer); // CONTEXTS
  return promise;
}
async function __Load(n, depth, referrer, waiting, scripts, own) {
  if (referrer >= 0 && !__State?.order[referrer]) referrer = -1; // LEADS
  const since = __LastEnd; // LEADS
  if (__Asking >= 0) waiting.push(__Asking);
  if (depth >= __Flattest) await 0;
  await 0;
  if (__UnderWay?.size && __State.root[n] < 0) { // LEADS
    if (since && __Meets(__State, n, since[0], __Gated(__State, referrer, __Waiting(own[0], waiting)))) // LEADS
      for (let job = 0; job < (waiting.length ? 256 : 32); job++) await 0; // LEADS
    waiting = __Waiting(own[0], waiting); // LEADS
  } // LEADS
  scripts?.();
  await __(n, referrer, waiting);
}
async function __Turn(depth) {
  if (!(depth >= __Flattest)) __Flattest = depth;
  await 0;
  __Flattest = void 0;
}
function __Add(lists, n, item) { lists.get(n)?.push(item) ?? lists.set(n, [item]); }
function __Take(lists, n) { const list = lists.get(n) ?? []; lists.delete(n); return list; }
function __Visit(s, n, stack, gated) {
  const { root, ancestor, order, pending, errors } = s;
  if (errors.has(n)) throw errors.get(n);
  if (root[n] >= 0) return;
  const index = (ancestor[n] = ++s.visits);
  stack.push((root[n] = n));
  for (let at = __Word(n) + 1, end = __Word(n + 1); at < end; at++) {
    const k = __Word(at);
    __Visit(s, k, stack, gated);
    if (errors.has(root[k])) throw errors.get(root[k]);
    if (ancestor[k] && ancestor[k] < ancestor[n] && stack.includes(k)) ancestor[n] = ancestor[k];
    if (order[root[k]] && !gated.has(k) && !gated.has(root[k])) pending[n]++, __Add(s.parents, root[k], n);
  }
  if (pending[n] || __Word(__Word(n))) order[n] = ++s.visits;
  if (!pending[n]) __Run(s, n);
  while (ancestor[n] === index) {
    const k = stack.pop();
    root[k] = n;
    ancestor[k] = 0;
  }
}
function __Run(s, n) {
  const promise = __Body(n);
  __Asking = -1;
  if (promise) (__UnderWay ??= new Map()).set(n, promise); // LEADS
  return promise?.then(() => __Fulfill(s, n), error => __Reject(s, n, error));
}
function __Settle(s, n) {
  s.order[n] = 0;
  __UnderWay?.delete(n); // LEADS
  for (const waiter of __Take(s.waiters, n)) waiter();
}
function __Reject(s, n, error) {
  if (s.errors.has(n)) return;
  s.errors.set(n, error);
  __Settle(s, n);
  for (const k of __Take(s.parents, n)) __Reject(s, k, error);
}
function __Fulfill(s, n) {
  if (s.errors.has(n)) return;
  __Settle(s, n);
  const ready = [n];
  for (const done of ready)
    if (done === n || !__Word(__Word(done)))
      for (const k of s.parents.get(done) ?? [])
        if (!s.errors.has(k) && !s.errors.has(s.root[k]) && !--s.pending[k]) ready.push(k);
  for (const k of ready.slice(1).sort((a, b) => s.order[a] - s.order[b]))
    try {
      if (!s.errors.has(k) && !__Run(s, k)) __Settle(s, k), s.parents.delete(k);
    } catch (error) {
      __Reject(s, k, error);
    }
}`.replace(/\bnew (?=Map|Set|Int32Array)/g, "new globalThis.");

export class AwaitingModules {
  #wrappers: Set<string>;
  /** Also of the other wrappers that those import. */
  #numbers = new Map<string, number>();
  #imports = new Map<string, number[]>();
  #stem = "__awaited";
  #requested = new Set<string>();
  /** Those that have an await of their own. */
  awaiting = new Set<string>();
  edits: Edit[] = [];

  constructor(
    private source: string,
    wrappers: string[],
  ) {
    this.#wrappers = new Set(wrappers);
    while (wrappers.length && source.includes(this.#stem)) this.#stem += "_";
  }
  has = (wrapper = "") => this.#wrappers.has(wrapper);
  #numberOf = (name: string) => this.#numbers.getOrInsert(name, this.#numbers.size);
  /** With its escapes. */
  nameOf = (n?: Node) => (n?.name ? this.source.slice(n.start, n.end) : "");
  #record(name: string, imports: string[]) {
    this.#numberOf(name);
    this.#imports.set(name, [...new Set(imports)].map(this.#numberOf));
  }
  /** The wrappers that a statement runs for import statements. */
  #importedBy({ expression: n }: Node, stated: string[]): string[] {
    const call = n?.type === "AwaitExpression" ? n.argument : n;
    const name = this.nameOf(call?.callee);
    if (name === "__promiseAll") {
      // A file that is a bundle itself has wrappers of its own.
      const names = call.arguments[0]?.elements?.map((item?: Node) => this.nameOf(item?.callee ?? item)) ?? [];
      return names.some(this.has) ? names : [];
    }
    return name.startsWith("init_") && stated.includes(name) && this.has(name) === (call !== n) ? [name] : [];
  }
  /** "stated" has the wrappers of its imports, whose order the bundler does not keep. */
  addWrapped({ declarations: [{ id, init }] }: Node, stated: string[]) {
    const [[{ start, body }], imports] = [init.arguments, [...stated]];
    const [name, awaited] = [this.nameOf(id), [] as Node[]];
    for (const s of body.body) {
      const names = this.#importedBy(s, stated);
      if (names.length) (imports.push(...names), this.edits.push([s.start, s.end, ""]));
      else if (awaits(s)) awaited.push(s);
    }
    if (awaited.length) {
      const words = new Set(awaited.flatMap(s => wordsOf(this.source.slice(s.start, s.end))));
      const { start } = body.body.find((s: Node) => s === awaited[0] || words.has(s.expression?.left?.name));
      this.awaiting.add(name);
      this.edits.push([start, start, `${this.#stem}Asking = ${this.#numberOf(name)}; `]);
    }
    // The outline would take an arrow for a module without imports.
    else this.edits.push([start, body.start, "function () "]);
    this.#record(name, imports);
  }
  addFlat(statements: Iterator<Node>, stated: string[]) {
    const found = [...Iterator.from(statements).filter(s => this.#importedBy(s, stated).length)];
    const names = found.flatMap(s => this.#importedBy(s, stated));
    if (!names.some(this.has)) return;
    const key = `${found[0].start}`;
    this.#record(key, [...stated.filter(name => names.includes(name)), ...names]);
    for (const [n, { start, end }] of found.entries())
      this.edits.push([start, end, n ? "" : `await ${this.#stem}(${this.#numberOf(key)}, -1, []);`]);
  }
  /** For an import(). "scripts" runs its CommonJS files. */
  request(wrapper: string, depth: number, referrer = "", waiting: string[], scripts?: string) {
    this.#requested.add(wrapper);
    const from = this.has(referrer) ? this.#numberOf(referrer) : -1;
    return `${this.#stem}Later(${this.#numberOf(wrapper)}, ${depth}, ${from}, [${waiting.map(this.#numberOf)}]${scripts ? `, () => ${scripts}` : ""})`;
  }
  /** What the import() of any other file waits for. */
  turn = (depth: number) => `${this.#stem}Turn(${depth})`;
  get declarations() {
    if (!this.#wrappers.size) return "";
    const names = [...this.#numbers.keys()];
    const lists = names.map(name => [+this.awaiting.has(name), ...(this.#imports.get(name) ?? [])]);
    let at = lists.length + 1;
    const table = [at, ...lists.map(list => (at += list.length)), ...lists.flat()]
      .flatMap(word => [word >> 15, word & 32767])
      .map(unit => "\\u" + unit.toString(16).padStart(4, "0"));
    const cases = names.map((name, n) =>
      /^\d/.test(name) ? "" : `    case ${n}: return ${this.awaiting.has(name) ? "" : "void "}${name}();\n`,
    );
    const stem = this.#stem;
    const needs: Record<string, boolean> = {
      LEADS: this.#requested.values().some(name => this.#imports.get(name)?.some(k => this.has(names[k]))),
      CONTEXTS: HAS_CONTEXTS.test(this.source),
    };
    const text = EVALUATION.replace(/^(.*) \/\/ ([A-Z]+)\n/gm, (_, line, need) => (needs[need] ? line + "\n" : ""));
    return `${text.replaceAll("__", stem).replaceAll("LATER", "__later").replaceAll("COUNT", `${names.length}`)}
var ${stem}Table = "${table.join("")}";
function ${stem}Body(${stem}Number) {\n  switch (${stem}Number) {\n${cases.join("")}  }\n}\n`;
  }
}
