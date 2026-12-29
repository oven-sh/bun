// Whether a program gains more from inference than from the system library. See "Small programs" in DESIGN.md.

import { sentClasses } from "./engine";
import type { Class, Instance } from "./infer";
import { parse } from "./parse";
import { targets, type Plan } from "./plan";
import { children, isFunction, type Node } from "./scope";
import { isHidden } from "./snapshot";
import type { Instr } from "./ssa";
import type { SystemLibrary } from "./system";
import { NUMBER } from "./types";

/** Programs that are faster open have about none, and applications half or more. */
const MAX_DYNAMIC_SHARE = 0.1;
/** Loops that are not nested do little with fewer. */
const MIN_SITES = 10;
/** With fewer, a long source is mostly data, or code that is resolved or never reached. */
const MANY_DYNAMIC_SITES = 2000;
/** With fewer outside of packages, it may only call one to print what it has computed. */
const MANY_OWN_DYNAMIC_SITES = 50;
/** About that many cost in parts what a closed server pays for the engine on each request. */
const MAX_CONSTANT_TURNS = 2000;
const READS_ARGUMENTS = /(?: of | < |while \()[\w$.]*\barg[sv]\d*(?:\.slice\(\d\)|\.length(?: > 0)?)?[;)]/;
const STARTS_CHILD = /\b(exec|execFile|spawn|fork)(Sync|Async)?\d*\(/;

/** It and the nodes around it in its function. */
function* outward(node: Node) {
  for (let n = node; n && !isFunction(n); n = n.parent) yield n;
}
const isLoop = (n: Node) => /^(For|While|DoWhile)/.test(n.type);
export const loopsAround = ({ node }: Instr) => [...outward(node)].filter(isLoop).length;
const countSites = (instrs: Instr[]) => new Set(instrs.map(i => i.node)).size;

const instrsWrittenIn = (all: Iterable<Instance>) => [...all].filter(f => !f.fn.prelude).flatMap(f => f.instrs());
export const writtenIn = ({ instances }: Plan) => instrsWrittenIn(instances);
/** Most of a package never runs, or only once. */
function outsideOfPackages(plan: Plan) {
  const { origins, source } = plan.inference.snapshot;
  const find = origins!.finder(source);
  return writtenIn(plan).filter(i => i.node && find(i.node.start)?.file.includes("/node_modules/") === false);
}

const countDynamic = (instrs: Instr[]) => countSites(instrs.filter(i => i.dynamic));
/** Parts guess layouts, kinds and callees at such sites, and inline those. An open program only has caches there. */
export const hasMuchDynamicCode = (plan: Plan) =>
  countDynamic(writtenIn(plan)) >= MANY_DYNAMIC_SITES &&
  countDynamic(outsideOfPackages(plan)) >= MANY_OWN_DYNAMIC_SITES;

/** Whether inference has resolved nearly all accesses and calls that an open program's own code repeats. */
export function mostlyComputes(plan: Plan, mayNeedLibraryOften: boolean) {
  const { inference, recursions, errors } = plan;
  const { source, units } = inference.snapshot;
  if (errors.length || units.size) return false;
  const [written, own] = [writtenIn(plan), new Set(outsideOfPackages(plan))];

  const recurs = (i: Instr) => i.op !== "entry" && recursions.has(i);
  const loops = [...own].filter(i => loopsAround(i) || recurs(i));
  const below = (instrs: Instr[]) => {
    const called = new Set(instrs.flatMap(targets));
    for (const f of called) for (const target of f.instrs().flatMap(targets)) called.add(target);
    return written.filter(i => called.has(i.instance));
  };
  // Dynamic code or the engine calls these, perhaps for each request.
  const escaped = new Set([...inference.entries.values()].flatMap(f => f.instrs().flatMap(targets)));
  const handlers = [...own].filter(i => escaped.has(i.instance));

  const called = below(loops);
  const dynamic = [...loops, ...called, ...handlers, ...below(handlers)].filter(i => i.dynamic);
  const isNested = loops.some(i => loopsAround(i) > 1 || recurs(i)) || called.some(loopsAround);
  // One of these is enough for a trip to the engine for each line, row or request.
  if (mayNeedLibraryOften && (dynamic.length || (handlers.length && !isNested))) return false;
  if (dynamic.some(i => own.has(i) && STARTS_CHILD.test(source.slice(i.node.start, i.node.end)))) return false;

  const resolved = countSites([...loops, ...called].filter(i => i.arms.length));
  return (isNested || resolved >= MIN_SITES) && countSites(dynamic) <= MAX_DYNAMIC_SHARE * resolved;
}

// Closed programs

/** Whether a file is the entry, or its default export the options of a server (`SERVE` in loader.ts). */
const HOLDS_IN_ENTRY = /^true$|\.main\b|\.stop !== "function"$/;
const STARTS_SERVER = /\b(serve|createServer)\d*$/;
const LISTENS = /\b(serve|createServer|Bun\.listen|WebSocketServer)\d*$/;
/** A server with one of these may be the engine's in any case. */
const OPTIONS_OF_ENGINE = /\b(tls|http[123]) *[:,}\n]/;
/** Bun's own servers also take it outside of `tls`. */
const CERTIFICATE = /\bcert(File)? *[:,}\n]/;
/** Other than those that sort, which gain little from inference. */
const REPEATS = /^(forEach|map|flatMap|filter|reduce|find|some|every|groupBy)/;
/** Other than `++`, `--` and sums of strings. */
const isArithmetic = ({ node, type }: Instr) =>
  /^([-*/%^&|]|\*\*|<<|>>>?)=?$/.test(node?.operator) ||
  (/^\+=?$/.test(node?.operator) && !!(type.bits & NUMBER || type.cls.length)) ||
  node?.callee?.object?.name === "Math";
/** Other than a sign, or the conversion in `+id`. */
const calculates = (i: Instr) => isArithmetic(i) && i.node.type !== "UnaryExpression";

const leaves = (n: Node): boolean =>
  n?.type === "BlockStatement" ? leaves(n.body.at(-1)) : /^(Continue|Return)Statement/.test(n?.type);
/** Whether its parent may well run without it. A test for the entry has become a constant, or still names it. */
function isBranch(n: Node, source: string) {
  const { type, test, right, body } = n.parent ?? {};
  if (type === "BlockStatement")
    return body.some((s: Node) => s.end <= n.start && s.type === "IfStatement" && leaves(s.consequent));
  if (type === "IfStatement" || type === "ConditionalExpression")
    return n !== test && !HOLDS_IN_ENTRY.test(source.slice(test.start, test.end));
  return type === "LogicalExpression" ? n === right : type === "SwitchCase" || type === "CatchClause";
}

function isMethodOfData({ property, computed }: Node) {
  const types = [String, Number, Array, Buffer, DataView, Date, Map, Set];
  return computed || (property && property.name !== "write" && types.some(type => property.name in type.prototype));
}
/** Whether it is a call or its callee, other than of a method of data. */
function isPartOfCall(n: Node) {
  const callee = n?.parent?.callee === n ? n : n?.callee;
  return callee && !isMethodOfData(callee);
}
const unwrapped = (n: Node) => (n?.type === "BlockStatement" && n.body.length === 1 ? n.body[0] : n);
const nameOfMember = (n: Node): string => (n?.callee ?? n)?.property?.name ?? "";
/** How often the innermost of its loops and callbacks over lists that are written out has a turn. */
function turnsIn(n: Node): number {
  const list = n.type === "ForOfStatement" ? n.right : n.callee && REPEATS.test(nameOfMember(n)) && n.callee.object;
  return (list?.elements?.length ?? 1) * children(n).reduce((most, child) => Math.max(most, turnsIn(child)), 1);
}
/** Whether a loop goes over a few constants that are written out, or only deletes some entries, as those that have expired. */
function isChore(list: Node, body: Node) {
  if (list.elements?.every((n: Node) => n?.type === "Literal"))
    return list.elements.length * (body ? turnsIn(body) : 1) <= MAX_CONSTANT_TURNS;
  const { consequent, alternate } = unwrapped(body) ?? {};
  return !alternate && nameOfMember(unwrapped(consequent)?.expression) === "delete";
}
function repeatsWork(n: Node) {
  if (isLoop(n)) return n.type !== "ForOfStatement" || !(n.await || isChore(n.right, n.body));
  // An iterator needs no loop of its own, since a spread or a `for await` has one.
  if (n.delegate || (n.key?.name === "next" && n.value && isFunction(n.value))) return true;
  const name = n.callee ? nameOfMember(n) : "";
  if (name === "call") return REPEATS.test(nameOfMember(n.callee.object));
  if (name === "from") return n.callee.object.name !== "Buffer";
  if (name === "fromAsync") return n.arguments.length > 1;
  return REPEATS.test(name) && !isChore(n.callee.object, n.arguments[0]?.body);
}
const workIn = (n: Node) => [...reachedFrom([n], children)].filter(repeatsWork);
const hasWorkInside = (n: Node) => (isLoop(n) ? [n.body] : n.arguments).some((inner: Node) => workIn(inner).length);
const isIn = ({ start, end }: Node, { node }: Instr) => node?.start >= start && node.end <= end;
export function reachedFrom<T>(first: T[], next: (from: T) => T[]) {
  const all = new Set(first);
  for (const f of all) for (const other of next(f)) all.add(other);
  return all;
}
function oncePerFunction<T>(compute: (f: Instance) => T) {
  const known = new Map<Instance, T>();
  return (f: Instance) => known.getOrInsertComputed(f, compute);
}

/** Tells when a closed program leaves an operation to the engine. What a built-in does with unusual arguments does not count. */
export class Trips {
  #helpers: Set<unknown>;
  #source: string;
  #own: Instr[];

  constructor(private plan: Plan) {
    const { snapshot } = plan.inference;
    this.#source = snapshot.source;
    this.#helpers = new Set(Object.values(snapshot.prelude("ON_HOST")).map(f => snapshot.closure(f)?.fn));
    this.#own = plan.instances.some(f => this.#helpers.has(f.fn)) ? outsideOfPackages(plan) : [];
  }
  #mayBeTrip = (i: Instr) => targets(i).some(f => this.#helpers.has(f.fn));
  /** Most other operations on what the engine has returned turn out to be on text, bytes or a copy. */
  #callsEngine = (i: Instr) =>
    (i.op === "call" || i.op === "new") && i.node?.callee && !isMethodOfData(i.node.callee) && this.#mayBeTrip(i);
  /** What may be a function of the engine may also be any that the engine has seen. */
  #callees = (i: Instr) => (this.#mayBeTrip(i) ? [] : targets(i).filter(f => f.fn.name !== "awaitEngine"));

  /** Whether it seems to run each time that the loop has a turn, or else that its function is called. */
  #isRegular(i: Instr, loop?: Node) {
    const ends = [loop, loop?.init, loop?.right];
    const first = outward(i.node).find(n => ends.includes(n) || isBranch(n, this.#source));
    return !first || first === loop;
  }
  #regularIn = (f: Instance) => f.instrs().filter(i => f.fn.prelude || this.#isRegular(i));

  #calleesOf = oncePerFunction(f => [...new Set(f.instrs().flatMap(this.#callees))]);
  #below = (first: Instance[]) => reachedFrom(first, this.#calleesOf);
  #textOf = ({ start, end }: Node) => this.#source.slice(start, end);

  /** One that each run seems to get to. */
  #certainAmong(instrs: Instr[], callsIn = this.#regularIn) {
    const regular = instrs.filter(i => this.#isRegular(i));
    if (!regular.length) return;
    // Not by way of jobs and timers, which do not tell under what condition they were made.
    const called = reachedFrom([this.plan.inference.roots.main], f => callsIn(f).flatMap(this.#callees));
    return regular.find(i => called.has(this.plan.owner.get(i)!));
  }
  #usesIn = (i: Instr) => i.arms.filter(arm => this.#helpers.has(arm.target?.fn) && !arm.type.cls.some(c => c.host));
  /** Of an API of the engine. */
  certainUse() {
    return this.#certainAmong(this.#own.filter(i => this.#usesIn(i).length));
  }
  /** The call that makes it. */
  certainServer() {
    const startsServer = (i: Instr) => this.#callsEngine(i) && STARTS_SERVER.test(this.#textOf(i.node.callee));
    return this.#certainAmong(this.#own.filter(startsServer));
  }

  /** The call that makes a server which has nothing to gain from inference, not even in a package or during the build. */
  lightServer(library: () => SystemLibrary) {
    const listening = this.#own.filter(i => this.#callsEngine(i) && LISTENS.test(this.#textOf(i.node.callee)));
    if (listening.every(i => this.#mayBeOwnMethod(i.args[0]))) return;
    // An asynchronous function calls its own body. That call has the position of the last statement, even in a branch.
    const startsOf = (f: Instance) => f.instrs().filter(i => targets(i).some(({ fn }) => fn.node === f.fn.node));
    const server = this.#certainAmong(listening, f => [...this.#regularIn(f), ...startsOf(f)]);
    if (!server || OPTIONS_OF_ENGINE.test(this.#source)) return;
    if (CERTIFICATE.test(this.#source) && !this.#textOf(server.node.callee).includes("createServer")) return;
    if (this.computes()) return;

    const { modules, members } = library();
    const provided = new Set([...modules, ...members]);
    if (!writtenIn(this.plan).some(i => this.#usesOtherThan(provided, i))) return server;
  }
  /** A call of that counts as a trip too, if the engine has seen its object. */
  #mayBeOwnMethod = ({ op, args }: Instr) =>
    op === "get" && args[0].type.cls.some(c => !this.plan.inference.snapshot.paths.has(c.singleton));
  #writtenCallees = (i: Instr) => this.#callees(i).filter(f => !f.fn.prelude);
  /** Not just by way of the engine, which is inferred to call any handler. */
  #recurs = (i: Instr) =>
    this.plan.recursions.has(i) && this.#below(this.#writtenCallees(i)).has(this.plan.owner.get(i)!);
  #usesOtherThan(provided: Set<string>, i: Instr) {
    const { paths } = this.plan.inference.snapshot;
    // A value from the engine is inferred to be any built-in that the program names, as Bun in `body.color`.
    if (i.args[0]?.type.cls.some(c => c.host)) return false;
    const used = this.#usesIn(i).flatMap(arm => arm.type.cls.map(c => paths.get(c.singleton)?.map(String) ?? []));
    return used.some(([root, , key = nameOfMember(i.node)]) => !provided.has(root) && !provided.has(`${root}.${key}`));
  }
  /** Whether a loop or a callback is plain, and reads records that the engine sees. Their fields may hold anything. */
  #searches(n: Node, sent: Set<Class>) {
    const { body, left, params } = n.arguments?.[0] ?? n;
    const item = params?.length === 1 ? params[0].name : left?.declarations?.[0].id.name;
    if (!item || workIn(body).length) return false;
    const inside = this.#own.filter(({ node }) => node.start >= body.start && node.end <= body.end);
    return (
      inside.some(i => i.op === "get" && i.node.object?.name === item && i.args[0].type.cls.some(c => sent.has(c))) &&
      !inside.some(i => calculates(i) || this.#writtenCallees(i).length)
    );
  }

  /** Whether some loop, callback or recursion gains from inference. */
  computes() {
    const [written, sent] = [writtenIn(this.plan), new Set(sentClasses(this.plan, "exposed"))];
    const { inference, owner } = this.plan;
    const { roots, snapshot } = inference;
    const isRecord = ({ kind, proto }: Class) =>
      kind === "object" && (proto === snapshot.realm.Object.prototype || !snapshot.paths.has(proto));
    const isOwn = (c: Class) => isRecord(c) && !c.singleton && !sent.has(c);
    const readsOwnRecord = (i: Instr) =>
      i.op === "get" && !isHidden(i.args[1].x) && i.args[0].type.cls.some(isOwn) && !this.#mayBeTrip(i);
    // A job also resumes a handler that awaits.
    const outsideOfHandlers = reachedFrom(Object.values(roots), f =>
      f.instrs().flatMap(i => this.#callees(i).filter(({ fn }) => !f.fn.prelude || !fn.node?.async)),
    );

    const gains = (turn: Instr[], nests: boolean) => {
      if (!turn.length) return false;
      if (turn.some(readsOwnRecord)) return true;
      const isPlain = !nests && !turn.some(calculates) && !this.#calledIn(turn).length;
      if (isPlain && !turn.some(i => outsideOfHandlers.has(owner.get(i)!))) return false;
      return !this.#worksOnValuesOfEngine(turn);
    };
    for (const n of workIn(parse(this.#source))) {
      if (this.#searches(n, sent)) continue;
      const turn = this.#turnOf(n, written);
      if (!turn || gains(turn, hasWorkInside(n))) return true;
    }
    const recursionGains = oncePerFunction(f => gains(f.instrs(), true));
    return written.some(i => this.#recurs(i) && recursionGains(owner.get(i)!));
  }
  /** What a loop or a method like `map` repeats. That is not known of an iterator, a borrowed method or work of the build. */
  #turnOf(n: Node, written: Instr[]) {
    const inside = written.filter(i => isIn(n, i) && !this.#startsOwnBody(i));
    // It matters little if only the list or the bound may be the engine's.
    if (isLoop(n)) return inside.length ? inside.filter(i => isIn(n.body, i) || !this.#mayBeTrip(i)) : undefined;
    const calls = inside.filter(({ node }) => node.callee && node.start === n.start && node.end === n.end);
    if (!calls.length || nameOfMember(n) === "call") return;
    const calledByBuiltin = (f: Instance) => (f.fn.prelude ? f.instrs().flatMap(this.#callees) : []);
    return instrsWrittenIn(reachedFrom(calls.flatMap(this.#callees), calledByBuiltin));
  }
  #startsOwnBody = (i: Instr) =>
    i.op === "call" && !i.node.callee && targets(i).some(({ fn }) => fn === this.plan.owner.get(i)!.fn);
  #calledIn = (turn: Instr[]) => [...this.#below(turn.flatMap(this.#callees))].filter(f => !f.fn.prelude);
  /** All that `request.json()` returns may be. Closed code has to test each such value, and is about as fast as parts at best. */
  #worksOnValuesOfEngine(turn: Instr[]) {
    const all = [this.#operationsAmong(turn), ...this.#calledIn(turn).map(this.#operationsOf)];
    return countSites(all.flatMap(x => x.tests)) > MAX_DYNAMIC_SHARE * countSites(all.flatMap(x => x.operations));
  }
  #operationsOf = oncePerFunction(f => this.#operationsAmong(f.instrs()));
  #operationsAmong(instrs: Instr[]) {
    const operations = instrs.filter(i => i.arms.length || isArithmetic(i));
    const isRare = (i: Instr) => {
      const loop = outward(i.node).find(isLoop);
      if (loop && outward(i.node).some(n => /^(Return|Throw)Statement/.test(n.type))) return true;
      // Such a call may only report an error.
      return isPartOfCall(i.node) && !this.#isRegular(i, loop);
    };
    return { operations, tests: operations.filter(i => this.#mayBeTrip(i) && !isRare(i)) };
  }

  /** The functions in which the program seems to make a trip on each call. */
  #travelers() {
    const [direct, callers] = [[] as Instance[], new Map<Instance, Instance[]>()];
    for (const f of this.plan.instances) {
      const instrs = this.#regularIn(f);
      if (!f.fn.prelude && instrs.some(this.#callsEngine)) direct.push(f);
      for (const callee of instrs.flatMap(this.#callees)) callers.getOrInsert(callee, []).push(f);
    }
    return reachedFrom(direct, f => callers.get(f) ?? []);
  }

  /** The calls by which they enter their own bodies. */
  #startsOfAwaitingHandlers() {
    const { inference, owner } = this.plan;
    const outsideOfHandlers = this.#below(Object.values(inference.roots));
    return this.#own.filter(i => {
      const f = owner.get(i)!;
      if (outsideOfHandlers.has(f) || !this.#callees(i).some(({ fn }) => fn === f.fn)) return false;
      return /\bawait\b/.test(this.#textOf(f.fn.node));
    });
  }

  /** Whether a loop, a recursion or the callback of a method like `map` mostly runs without a trip, and so may take long. */
  leaveRoomToCompute() {
    const travelers = this.#travelers();
    const makesTrip = (i: Instr) => this.#callsEngine(i) || this.#callees(i).some(f => travelers.has(f));
    const loops = new Map<Node, Instr[]>();
    for (const i of this.#own) for (const n of outward(i.node).filter(isLoop)) loops.getOrInsert(n, []).push(i);
    for (const [loop, instrs] of loops) {
      // If the program itself yields what a loop awaits, it has another loop for that.
      const isIdle = loop.await || READS_ARGUMENTS.test(this.#source.slice(loop.start, loop.body.start));
      if (isIdle || instrs.some(i => makesTrip(i) && this.#isRegular(i, loop))) loops.delete(loop);
    }

    const stayingIn = (calls: Instr[]) => calls.flatMap(this.#callees).filter(f => !f.fn.prelude && !travelers.has(f));
    if (stayingIn(this.#own.filter(i => i.op !== "entry" && this.plan.recursions.has(i))).length) return true;
    // That also holds for the start of a handler that awaits, but only if the search for recursions comes to its body first.
    if (this.certainServer() && stayingIn(this.#startsOfAwaitingHandlers()).length) return true;
    const builtins = [...new Set(this.#own.flatMap(this.#callees))].filter(f => f.fn.prelude);
    const callbacks = stayingIn(builtins.flatMap(f => f.instrs().filter(loopsAround)));
    if (!loops.size && !callbacks.length) return false;
    const [inLoops, inCallbacks] = [[...loops.values()].flat(), callbacks.flatMap(f => f.instrs())];
    const nests = inLoops.some(i => loopsAround(i) > 1) || inCallbacks.some(loopsAround);
    return nests || !this.certainServer() || !this.#arePlainInHandlers([...inLoops, ...inCallbacks]);
  }

  /** Whether they only look things up or list them, in functions that are only reached by way of the engine. */
  #arePlainInHandlers(repeated: Instr[]) {
    const { inference, owner } = this.plan;
    const outsideOfHandlers = this.#below(Object.values(inference.roots));
    return (
      repeated.every(i => !outsideOfHandlers.has(owner.get(i)!) && !isArithmetic(i)) &&
      [...this.#below(repeated.flatMap(this.#callees))].every(f => f.fn.prelude)
    );
  }
}
