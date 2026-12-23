// In a bundle, a module awaits the promises of its imports. Bun runs all that are ready in one go, in the order in which it has found them.
// So the wrappers that await become bodies for the algorithm of the specification. The outline of parts has no use for those anyway.

import { awaits, isFunction, type Node } from "../scope";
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

export interface Code {
  text: string;
  body: Iterable<Node>;
  /** Each word that stands for another. */
  aliases?: string[][];
}
/**
 * In Bun, an import() does not wait for a module that awaits its promise. That one has to lead to it, which this tells by words.
 * The first file is that module, and the others are those that it loads.
 */
export function unitsReached(files: Code[]) {
  type Unit = { file?: Code; start?: number; end?: number; text: string };
  const named = new Map<string, Unit[]>();
  for (const file of files) {
    for (const [name, text] of file.aliases ?? []) named.getOrInsert(name, []).push({ text });
    for (const { unit, id, value } of unitsOf(file.body)) {
      const name = unit.callee?.name === "__export" ? unit.arguments[0].name : id?.name;
      const isRoot = !name || (file === files[0] && !!id && !!value && !isFunction(value));
      const { start, end } = unit;
      named.getOrInsert(isRoot ? "" : name, []).push({ file, start, end, text: file.text.slice(start, end) });
    }
  }
  const words = reach([""], word => named.get(word)?.flatMap(({ text }) => text.match(/[\w$]+/g) ?? []) ?? []);
  const reached = Map.groupBy(
    words.values().flatMap(word => named.get(word) ?? []),
    ({ file }) => file,
  );
  return (file: Code, at: number) => !!reached.get(file)?.some(({ start, end }) => start! <= at && at < end!);
}

/**
 * As `__evaluate` of runtime/loader.js, but without an object for each module, of which there may be thousands.
 * The table has where each list starts, and then the lists: whether the module awaits, and its imports. An ancestor is 0 off the stack.
 */
const EVALUATION = `var __State;
function __Word(n) { return (__Table.charCodeAt(2 * n) << 15) | __Table.charCodeAt(2 * n + 1); }
function __(n, gated) {
  const stack = [], column = () => new Int32Array(COUNT);
  const s = (__State ??= { visits: 0, root: column().fill(-1), ancestor: column(), order: column(), pending: column(), parents: new Map(), waiters: new Map(), errors: new Map() });
  try {
    __Visit(s, s.root[n] < 0 ? n : s.root[n], stack, gated.filter(k => s.order[k]));
  } catch (error) {
    for (const k of stack) __Reject(s, k, error);
    throw error;
  }
  const root = s.root[n];
  return new Promise((resolve, reject) => {
    const answer = () => (s.errors.has(root) ? reject(s.errors.get(root)) : resolve());
    s.order[root] ? __Add(s.waiters, root, answer) : answer();
  });
}
async function __Later(n, gated, scripts) { await 0; scripts?.(); await __(n, gated); }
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
    if (order[root[k]] && !gated.includes(k)) pending[n]++, __Add(s.parents, root[k], n);
  }
  if (pending[n] || __Word(__Word(n))) order[n] = ++s.visits;
  if (!pending[n]) __Run(s, n);
  while (ancestor[n] === index) {
    const k = stack.pop();
    root[k] = n;
    ancestor[k] = 0;
  }
}
function __Run(s, n) { return __Body(n)?.then(() => __Fulfill(s, n), error => __Reject(s, n, error)); }
function __Settle(s, n) {
  s.order[n] = 0;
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
}`.replace(/\bnew (?=Map|Int32Array)/g, "new globalThis.");

export class AwaitingModules {
  #wrappers: Set<string>;
  /** Also of the other wrappers that those import. */
  #numbers = new Map<string, number>();
  #imports = new Map<string, number[]>();
  #stem = "__awaited";
  /** Those that have an await of their own. */
  awaiting = new Set<string>();
  edits: Edit[] = [];

  constructor(source: string, wrappers: string[]) {
    this.#wrappers = new Set(wrappers);
    while (wrappers.length && source.includes(this.#stem)) this.#stem += "_";
  }
  has = (wrapper = "") => this.#wrappers.has(wrapper);
  #numberOf = (name: string) => this.#numbers.getOrInsert(name, this.#numbers.size);
  #record(name: string, imports: string[]) {
    this.#numberOf(name);
    this.#imports.set(name, [...new Set(imports)].map(this.#numberOf));
  }
  /** The wrappers that a statement runs for import statements. */
  #importedBy({ expression: n }: Node, stated: string[]): string[] {
    const call = n?.type === "AwaitExpression" ? n.argument : n;
    const name = call?.callee?.name;
    if (name === "__promiseAll") return call.arguments[0].elements.map((item: Node) => (item.callee ?? item).name);
    return name?.startsWith("init_") && stated.includes(name) && this.has(name) === (call !== n) ? [name] : [];
  }
  /** "stated" has the wrappers of its imports, whose order the bundler does not keep. */
  addWrapped({ declarations: [{ id, init }] }: Node, stated: string[]) {
    const [[{ start, body }], imports] = [init.arguments, [...stated]];
    for (const s of body.body) {
      const names = this.#importedBy(s, stated);
      if (names.length) (imports.push(...names), this.edits.push([s.start, s.end, ""]));
      else if (awaits(s)) this.awaiting.add(id.name);
    }
    // The outline would take an arrow for a module without imports.
    if (!this.awaiting.has(id.name)) this.edits.push([start, body.start, "function () "]);
    this.#record(id.name, imports);
  }
  addFlat(statements: Iterator<Node>, stated: string[]) {
    const found = [...Iterator.from(statements).filter(s => this.#importedBy(s, stated).length)];
    const names = found.flatMap(s => this.#importedBy(s, stated));
    if (!names.some(this.has)) return;
    const key = `${found[0].start}`;
    this.#record(key, [...stated.filter(name => names.includes(name)), ...names]);
    for (const [n, { start, end }] of found.entries())
      this.edits.push([start, end, n ? "" : `await ${this.#stem}(${this.#numberOf(key)}, []);`]);
  }
  /** For an import(). "scripts" runs its CommonJS files. */
  request(wrapper: string, gated: string[], scripts?: string) {
    return `${this.#stem}Later(${this.#numberOf(wrapper)}, [${gated.map(this.#numberOf)}]${scripts ? `, () => ${scripts}` : ""})`;
  }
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
    return `${EVALUATION.replaceAll("__", stem).replaceAll("COUNT", `${names.length}`)}
var ${stem}Table = "${table.join("")}";
function ${stem}Body(${stem}Number) {\n  switch (${stem}Number) {\n${cases.join("")}  }\n}\n`;
  }
}
