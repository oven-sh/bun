// An object that is a constant in code never dies, and a node of a linked queue keeps all later ones. See mortal.h.
// So what may lead to such a node does not become a constant just because it is the only object that some place ever has.

import { types } from "node:util";
import { within } from "./postpone";
import { boundNames, isClass, PRIVATE, type Fn, type Node, type Var } from "./scope";
import type { Snapshot } from "./snapshot";

/** As in "head = head.rest". */
const LINKS = /\b(\w+) ?= ?(?:[\w.]{1,40}\.#?)?\1\.#?(\w+)|\.#?(_?next) ?=[^=]/g;
/** As in "tail = tail.rest = node", and in "tail.rest = node" that is followed by "tail = node" or "tail = tail.rest". */
const APPENDS = [
  /\b(\w+) ?= ?(?:[\w.]{1,40}\.#?)?\1\.#?(\w+) ?=[^=]/g,
  /\b(\w+)\.#?(?=\w+ ?= ?(\w+)\b[^]{0,120}?\b\1 ?= ?\2[;,)}])(\w+)/g,
  /\b(\w+)\.#?(\w+)(?= ?=[^=][^]{0,120}?\b\1 ?= ?(?:[\w.]{1,40}\.#?)?\1\.#?\2\b)/g,
];
const CLEARS = /\.#?(\w+) ?= ?(?:null|undefined|void 0)\b|\bdelete [\w.]{1,40}\.(\w+)/g;
const PLAIN_GLOBALS = /^(undefined|Infinity|Map|Set|Math|Promise|Symbol|\w*Error)$/;
const COSTLY_MEMBERS = /^(prototype|__proto__|normalize|localeCompare|toLocale\w+)$/;
const MOST_VISITS = 256;
const MOST_DEPTH = 8;
const nameOf = (key: unknown) =>
  typeof key !== "string" ? "" : key.startsWith(PRIVATE) ? key.replace(/^.*?\d_| \d+$/g, "") : key;
/** What it captures from scopes other than the top level of a module. */
export const capturedLocals = (fn: Fn) =>
  [...fn.free].filter(
    ({ scope, fn }) => scope !== fn.scope || (fn.parent && !/^__(commonJS|esm)$/.test(fn.node.parent?.callee?.name)),
  );
export const SEES_DEATHS = /(?<![\w$])(WeakRef|FinalizationRegistry|FFI)(?![\w$])|\bbun:ffi\b|require\("[^"]*\.node"\)/;

/** Whether a short function that is called on the spot captures an end of a queue. Parts would make that a global. */
export function readsQueue({ node, scope }: Fn) {
  const isEnd = (n?: Node) => n?.type === "MemberExpression" && !n.computed && /^_?(head|tail)$/.test(n.property.name);
  const startOf = (v: Var) => v.initializer ?? node.parent.arguments[node.params.findIndex((p: Node) => p.v === v)];
  return node.end - node.start < 2048 && scope.vars.values().some(v => v.captured && isEnd(startOf(v)));
}

const isGlobal = (n: Node) =>
  n.type === "Identifier" && !n.v && (n.parent.computed || (n.parent.property ?? n.parent.key) !== n);
/** Whether the statements that only the second leaves to run time, and all that they name, neither take long nor need the engine. */
export function leavesLittleMore(first: Snapshot, second: Snapshot) {
  const left = new Set(first.rest.map(s => s.start));
  const found = new Set(second.rest.filter(s => !left.has(s.start)));
  const declarations = new Map<Var, Node>();
  for (const s of second.main.node.body)
    for (const d of s.declarations ?? (s.id ? [s] : [])) for (const id of boundNames(d.id)) declarations.set(id.v, d);
  const isMade = (n: Node) => second.done.includes(n.parent.init === n ? n.parent.parent : n);
  let size = 0;
  for (const s of found)
    for (const n of within(s, true)) {
      if (++size > 4 * MOST_VISITS || /^For|While/.test(n.type) || n.regex || (isClass(n) && !isMade(n))) return false;
      if (isGlobal(n) ? !PLAIN_GLOBALS.test(n.name) : COSTLY_MEMBERS.test(n.property?.name)) return false;
      if (declarations.has(n.v)) found.add(declarations.get(n.v));
    }
  return second.source.startsWith(first.source);
}

export class Queues {
  #links: Set<string>;
  #constants?: Set<unknown>;
  #answers = new Map<unknown, boolean>();
  constructor(private snapshot: Snapshot) {
    // "keepUnread" in image.ts does not find all that may keep such an object.
    const names = snapshot.parts || snapshot.text.has(SEES_DEATHS) ? [] : snapshot.text.own.all(LINKS);
    this.#links = new Set(names.filter(name => snapshot.text.own.has(new RegExp(`\\.#?${name} ?=[^=]`))));
  }

  /** Any engine keeps the others. */
  #mayDie(o: unknown) {
    const { snapshot } = this;
    if (typeof o !== "object" || !o || types.isProxy(o) || snapshot.paths.has(o) || snapshot.isOfHost(o)) return false;
    this.#constants ??= new Set(
      snapshot.main.scope.vars
        .values()
        .filter(v => v.captured && !v.reassigned)
        .map(v => snapshot.global(v, snapshot.env).value),
    );
    return !this.#constants.has(o);
  }
  #search(start: unknown) {
    const found = new Set([start]);
    for (const o of found) {
      const isLong = Array.isArray(o) && o.length > MOST_VISITS;
      const sample = isLong ? [0, o.length - 1].map(n => Object.getOwnPropertyDescriptor(o, n)?.value) : o;
      for (const [key, value] of this.snapshot.entriesIn(sample).take(MOST_VISITS)) {
        if (this.#links.has(nameOf(key)) && typeof (value ?? null) === "object") return true;
        if (found.size < MOST_VISITS && this.#mayDie(value)) found.add(value);
      }
    }
    return false;
  }
  mayStartAt(o: unknown) {
    return this.#links.size > 0 && this.#mayDie(o) && this.#answers.getOrInsertComputed(o, () => this.#search(o));
  }

  /** The arrays that could die with these objects, such as those of a map, and the objects on the way there. */
  containersIn(starts: unknown[], used: ReadonlyMap<unknown, unknown>) {
    const { snapshot } = this;
    const [seen, found] = [new Set<unknown>(), new Set<unknown>()];
    const visit = (o: any, depth: number) => {
      if (seen.has(o) || !used.has(o) || depth > MOST_DEPTH || !this.#mayDie(o) || types.isRegExp(o)) return;
      seen.add(o);
      if (Array.isArray(o) && Object.isExtensible(o)) found.add(o);
      const properties = snapshot.properties(o).values().take(MOST_VISITS);
      for (const value of [...properties.map(d => d.value), Object.getOwnPropertyDescriptor(o, 0)?.value])
        if ((visit(value, depth + 1), found.has(value))) found.add(o);
    };
    if (!snapshot.parts && !snapshot.text.has(SEES_DEATHS)) for (const o of starts) visit(o, 0);
    return found;
  }

  /** What the top level only has through a variable that changes, a collection, or a property that gets cleared. */
  #droppable() {
    const { snapshot } = this;
    const cleared = new Set(snapshot.text.own.all(CLEARS));
    const [lasting, others] = [new Set<any>(), new Set<any>()];
    const add = (o: unknown, to: Set<unknown>) =>
      Object(o) === o && to.size < 16 * MOST_VISITS && !snapshot.paths.has(o) && to.add(o);
    for (const v of snapshot.main.scope.vars.values()) add(snapshot.peek(v), v.reassigned ? others : lasting);
    for (const found of [lasting, others])
      for (const o of found) {
        if ((found === others && lasting.has(o)) || types.isProxy(o)) continue;
        if (Array.isArray(o) && o.length > MOST_VISITS) continue;
        for (const [key, value] of snapshot.entriesIn(o).take(MOST_VISITS))
          add(value, key === undefined || Array.isArray(o) || cleared.has(nameOf(key)) ? others : found);
      }
    return others.difference(lasting);
  }
  /** What a closure of the build captures never dies. These have a node, and the program may drop them. */
  readers() {
    const { snapshot } = this;
    const appended = this.#links.size ? APPENDS.flatMap(pattern => snapshot.text.own.all(pattern)) : [];
    const links = this.#links.intersection(new Set(appended));
    const fields = new Map<unknown, [unknown, unknown][]>();
    const fieldsOf = (o: unknown) =>
      typeof o !== "object" || !o || types.isProxy(o) || Array.isArray(o)
        ? []
        : fields.getOrInsertComputed(o, () => [...snapshot.entriesIn(o).take(MOST_VISITS)]);
    // A queue that is dropped as a whole stops growing.
    function isOfQueue({ kind, scope: { node } }: Var) {
      while (kind === "this" && node.parent?.parent && !isClass(node)) node = node.parent;
      return APPENDS.some(pattern => snapshot.source.slice(node.start, node.end).search(pattern) >= 0);
    }
    const isNode = (o: unknown) =>
      fieldsOf(o).some(([key, x]) => links.has(nameOf(key)) && typeof (x ?? null) === "object");
    const [droppable, found] = [links.size ? this.#droppable() : new Set(), new Set<Fn>()];
    for (const f of droppable) {
      const { fn, env } = snapshot.closures.get(f) ?? {};
      for (const v of fn && !fn.prelude && !found.has(fn) ? capturedLocals(fn) : []) {
        const o = snapshot.peek(v, env);
        if (isNode(o) || (v.kind === "this" && droppable.has(o) && fieldsOf(o).some(([, x]) => isNode(x))))
          if (!isOfQueue(v)) found.add(fn!);
      }
    }
    return [...found];
  }
}
