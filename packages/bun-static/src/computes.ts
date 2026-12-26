// Whether a program gains more from inference than from the system library. See "Small programs" in DESIGN.md.

import { sentClasses } from "./engine";
import type { Class, Instance } from "./infer";
import { parse } from "./parse";
import { targets, type Plan } from "./plan";
import { children, isFunction, type Node } from "./scope";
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
/** About that many cost in parts what a closed program pays the engine for a query or a row. */
const MAX_OPERATIONS_FOR_ROW = 500;
const READS_ARGUMENTS = /(?: of | < |while \()[\w$.]*\barg[sv]\d*(?:\.slice\(\d\)|\.length(?: > 0)?)?[;)]/;
const STARTS_CHILD = /\b(exec|execFile|spawn|fork)(Sync|Async)?\d*\(/;

/** It and the nodes around it in its function. */
function* outward(node: Node) {
  for (let n = node; n && !isFunction(n); n = n.parent) yield n;
}
const isLoop = (n: Node) => /^(For|While|DoWhile)/.test(n.type);
const loopsAround = ({ node }: Instr) => [...outward(node)].filter(isLoop).length;
const countSites = (instrs: Instr[]) => new Set(instrs.map(i => i.node)).size;

const writtenIn = ({ instances }: Plan) => instances.filter(f => !f.fn.prelude).flatMap(f => f.instrs());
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
const LISTENS = /\b(serve|createServer|Bun\.listen)\d*$/;
/** A server with one of these may be the engine's in any case. */
const OPTIONS_OF_ENGINE = /\b(tls|http[123]) *[:,}\n]/;
/** Bun's own servers also take it outside of `tls`. */
const CERTIFICATE = /\bcert(File)? *[:,}\n]/;
const LOADS_SQLITE = /"(bun|node):sqlite"/;
const IS_CLIENT = /^Bun\.(SQL|sql|postgres|RedisClient|redis)$/;
const TAKES_CLIENT = /\b(SQL|sql|postgres|RedisClient|redis)\b.{0,200}\} = (globalThis\.)?Bun\b/;
const READS_ROWS = /^(all|iterate)$/;
const KEEPS_ROWS = /^(map|filter|slice|sort|toSorted|reverse|entries)$/;
const REPEATS = /^(forEach|map|flatMap|filter|reduce|find|some|every|sort|toSorted|groupBy)/;
/** Other than `++`, `--` and sums of strings. */
const isArithmetic = ({ node, type }: Instr) =>
  /^([-*/%^&|]|\*\*|<<|>>>?)=?$/.test(node?.operator) ||
  (/^\+=?$/.test(node?.operator) && !!(type.bits & NUMBER || type.cls.length)) ||
  node?.callee?.object?.name === "Math";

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

const makesObject = ({ node }: Instr) => /^(Object|Array|New)Expression/.test(node?.type);
/** That takes longer in parts, where small numbers take more room. */
const maySearchList = ({ node }: Instr) =>
  node?.callee &&
  /^(indexOf|lastIndexOf|includes)$/.test(nameOfMember(node)) &&
  typeof node.arguments[0]?.value !== "string";
function isMethodOfData({ property, computed }: Node) {
  const types = [String, Number, Array, Buffer, DataView, Date, Map, Set];
  return computed || (property && property.name !== "write" && types.some(type => property.name in type.prototype));
}
const unwrapped = (n: Node) => (n?.type === "BlockStatement" && n.body.length === 1 ? n.body[0] : n);
const nameOfMember = (n: Node): string => (n?.callee ?? n?.tag ?? n)?.property?.name ?? "";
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
/** What a constant starts with, if it gets a new value at least as often as this use of it runs. */
function freshValueOf(use: Node) {
  for (const n of outward(use)) {
    if (isLoop(n) && !(n.right?.start <= use.start && use.end <= n.right.end)) return;
    for (const { kind, declarations = [] } of Array.isArray(n.body) ? n.body : [])
      for (const { id, init } of declarations)
        if (id.name === use.name) return kind === "const" && init.end <= use.start ? init : undefined;
  }
}
function reachedFrom<T>(first: T[], next: (from: T) => T[]) {
  const all = new Set(first);
  for (const f of all) for (const other of next(f)) all.add(other);
  return all;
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

  #below = (first: Instance[]) => reachedFrom(first, f => f.instrs().flatMap(this.#callees));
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
    const listens = (i: Instr) => this.#callsEngine(i) && LISTENS.test(this.#textOf(i.node.callee));
    // An asynchronous function calls its own body. That call has the position of the last statement, even in a branch.
    const startsOf = (f: Instance) => f.instrs().filter(i => targets(i).some(({ fn }) => fn.node === f.fn.node));
    const server = this.#certainAmong(this.#own.filter(listens), f => [...this.#regularIn(f), ...startsOf(f)]);
    if (!server || OPTIONS_OF_ENGINE.test(this.#source)) return;
    if (CERTIFICATE.test(this.#source) && !this.#textOf(server.node.callee).includes("createServer")) return;
    const sent = new Set(sentClasses(this.plan, "exposed"));
    if (!workIn(parse(this.#source)).every(n => this.#searches(n, sent))) return;
    if (this.#isServedBy(library())) return server;
  }
  /** Whether nothing recurs, and the library has each API of the engine that is used. */
  #isServedBy({ modules, members }: SystemLibrary) {
    const provided = new Set([...modules, ...members]);
    return !writtenIn(this.plan).some(i => this.#recurs(i) || this.#usesOtherThan(provided, i));
  }
  #writtenCallees = (i: Instr) => this.#callees(i).filter(f => !f.fn.prelude);
  /** Not just by way of the engine, which is inferred to call any handler. */
  #recurs = (i: Instr) =>
    this.plan.recursions.has(i) && this.#below(this.#writtenCallees(i)).has(this.plan.owner.get(i)!);
  /** Each has its global or its module, and the path of the member. */
  #apisUsedIn(i: Instr) {
    const { paths } = this.plan.inference.snapshot;
    const used = this.#usesIn(i).flatMap(arm => arm.type.cls.map(c => paths.get(c.singleton)?.map(String) ?? []));
    return used.map(([root, , key = nameOfMember(i.node)]) => [root, `${root}.${key}`]);
  }
  #usesOtherThan(provided: Set<string>, i: Instr) {
    return this.#apisUsedIn(i).some(names => !names.some(name => provided.has(name)));
  }

  /** A use of Bun.SQL or Bun.redis in a program that may make many queries. In the engine, each takes several times AOT's time and memory. */
  busyClient(library: () => SystemLibrary) {
    const namesClient = (i: Instr) =>
      this.#apisUsedIn(i).some(
        ([root, path]) => IS_CLIENT.test(path) || (root === "Bun" && TAKES_CLIENT.test(this.#source)),
      );
    const use = writtenIn(this.plan).find(i => i.node && namesClient(i));
    if (!use) return;
    const { inference, owner } = this.plan;
    const straightIn = (f: Instance) => f.instrs().filter(i => !loopsAround(i) || this.#entersOwnBody(i));
    const direct = reachedFrom([inference.roots.main], f => straightIn(f).flatMap(this.#callees));
    const turns = this.#own.filter(i => (loopsAround(i) || this.#recurs(i)) && !this.#entersOwnBody(i));
    const repeated = this.#below(turns.flatMap(this.#callees));
    const mayRepeat = (i: Instr) => loopsAround(i) || repeated.has(owner.get(i)!) || !direct.has(owner.get(i)!);
    const mayAsk = (i: Instr) => i.op === "call" && this.#mayBeTrip(i);
    if (!this.#own.some(i => mayAsk(i) && mayRepeat(i)) || this.#computesBesideQueries()) return;
    if (library().members.some(path => IS_CLIENT.test(path))) return use;
  }
  /** Whether it repeats something that neither makes a query nor reads a row, even in a package or during the build. */
  #computesBesideQueries() {
    const written = writtenIn(this.plan).filter(i => i.node && !this.#entersOwnBody(i));
    const withCalled = (instrs: Instr[]) => [
      ...instrs,
      ...[...this.#below(instrs.flatMap(this.#callees))].flatMap(f => (f.fn.prelude ? [] : f.instrs())),
    ];
    const staysHere = (instrs: Instr[]) => !withCalled(instrs).some(this.#mayBeTrip);
    const loops = new Map<number, Instr[]>();
    for (const i of written) for (const n of outward(i.node).filter(isLoop)) loops.getOrInsert(n.start, []).push(i);
    for (const n of workIn(parse(this.#source)).filter(isLoop)) {
      if (READS_ARGUMENTS.test(this.#source.slice(n.start, n.body.start))) continue;
      const inside = loops.get(n.start) ?? [];
      if (staysHere(inside)) return true;
      // It may only report its progress now and then.
      const regular = inside.filter(i =>
        this.#isRegular(
          i,
          outward(i.node).find(loop => isLoop(loop) && loop.start === n.start),
        ),
      );
      const called = reachedFrom(regular.flatMap(this.#callees), f => this.#regularIn(f).flatMap(this.#callees));
      const turn = [...regular, ...[...called].flatMap(f => (f.fn.prelude ? [] : this.#regularIn(f)))];
      if (!turn.some(this.#mayBeTrip) && withCalled(inside).some(isArithmetic)) return true;
      // It may go over the same rows many times.
      const nests = inside.some(i => isArithmetic(i) && outward(i.node).find(isLoop)!.start > n.start);
      if (nests && !withCalled(inside).some(i => i.op === "call" && this.#mayBeTrip(i))) return true;
    }
    if (written.some(i => this.#recurs(i) && staysHere([i]))) return true;
    const builtins = this.plan.instances.filter(f => f.fn.prelude);
    const callbacks = builtins.flatMap(f => f.instrs().filter(loopsAround).flatMap(this.#writtenCallees));
    return callbacks.some(f => staysHere(f.instrs()) && withCalled(f.instrs()).some(isArithmetic));
  }
  /** As an asynchronous function does. That call has the position of its last statement. */
  #entersOwnBody = (i: Instr) =>
    targets(i).some(({ fn }) => fn.node === this.plan.owner.get(i)!.fn.node) && !this.#recurs(i);
  /** Whether a loop or a callback is plain, and reads records that the engine sees. Their fields may hold anything. */
  #searches(n: Node, sent: Set<Class>) {
    const { body, left, params } = n.arguments?.[0] ?? n;
    const item = params?.length === 1 ? params[0].name : left?.declarations?.[0].id.name;
    if (!item || workIn(body).length) return false;
    const inside = this.#own.filter(({ node }) => node.start >= body.start && node.end <= body.end);
    return (
      inside.some(i => i.op === "get" && i.node.object?.name === item && i.args[0].type.cls.some(c => sent.has(c))) &&
      !inside.some(i => (isArithmetic(i) && i.node.type !== "UnaryExpression") || this.#writtenCallees(i).length)
    );
  }

  /** Whether a program uses SQLite, and repeats nothing more often than it has queries and rows, not even in a package or during the build. */
  onlyQueries(library: () => SystemLibrary) {
    if (!LOADS_SQLITE.test(this.#source)) return false;
    const all = [...reachedFrom([parse(this.#source)], children)];
    const placeOf = ({ type, start, end }: Node) => `${type} ${start} ${end}`;
    const instrs = new Map<string, Instr[]>();
    for (const i of this.#own) for (const n of outward(i.node)) instrs.getOrInsert(placeOf(n), []).push(i);
    // Any other may have recurred during the build.
    const compiled = new Set(this.#own.map(i => this.plan.owner.get(i)!.fn.node.start));
    if (all.some(n => isFunction(n) && !compiled.has(n.start))) return false;

    const makesTrip = this.#testForTrips(this.#travelers());
    const trips = new Set(this.#own.filter(this.#callsEngine).map(i => i.node));
    // It would take up to three times the memory in parts. The parameters of a query are not kept.
    const mayKeepObject = (i: Instr) => makesObject(i) && !trips.has(i.node.parent);
    const isLight = (place: string) => {
      const inside = instrs.get(place);
      if (!inside) return false;
      const n = outward(inside[0].node).find(n => placeOf(n) === place)!;
      const list = n.right ?? (REPEATS.test(nameOfMember(n)) && n.callee.object);
      const hasTrip = isLoop(n) && inside.some(i => makesTrip(i) && this.#isRegular(i, n));
      if (!hasTrip && !(list && (this.#givesRows(list) || this.#givesColumns(list)))) return false;
      const start = list ? list.end : n.start;
      const body = this.#own.filter(({ node }) => node === n || (node.start >= start && node.end <= n.end));
      const called = [...this.#below(body.flatMap(this.#callees))].filter(f => !f.fn.prelude);
      const turn = [...body, ...called.flatMap(f => f.instrs())];
      if (turn.some(maySearchList) || (isLoop(n) && turn.some(mayKeepObject))) return false;
      return this.#countOperations(body) <= MAX_OPERATIONS_FOR_ROW;
    };
    const work = all.filter(repeatsWork);
    if (!work.map(placeOf).every(isLight)) return false;
    // Other built-ins, like `replace`, have callbacks too.
    const given = work.flatMap(n => n.arguments?.[0] ?? []);
    const isGiven = ({ fn }: Instance) => given.some(n => n.start === fn.node.start || (n.name && n.name === fn.name));
    const callbacks = this.plan.instances
      .filter(f => f.fn.prelude)
      .flatMap(f => f.instrs().flatMap(this.#writtenCallees));
    return callbacks.every(f => isGiven(f) || f.fn.node.async || !isFunction(f.fn.node)) && this.#isServedBy(library());
  }
  #givesRows(n?: Node): boolean {
    if (n?.type === "Identifier") return this.#givesRows(freshValueOf(n));
    const name = n?.callee ? nameOfMember(n) : "";
    if (KEEPS_ROWS.test(name)) return this.#givesRows(n.callee.object);
    return READS_ROWS.test(name) && this.#own.some(i => i.node === n && this.#callsEngine(i));
  }
  /** Whether it is `Object.values(row)` or the like, right inside of the loop that has that row. */
  #givesColumns(n: Node) {
    if (n.callee?.object?.name !== "Object" || !/^(keys|values|entries)$/.test(nameOfMember(n))) return false;
    const loop = outward(n).find(around => isLoop(around) && around.right !== n);
    const row = loop?.left?.declarations?.[0].id.name;
    return !!row && row === n.arguments[0]?.name && this.#givesRows(loop.right);
  }
  #sizes = new Map<Instance, number>();
  /** Of the program's own, with those of a function once for each call of it. */
  #countOperations(instrs: Instr[]): number {
    let count = 0;
    for (const i of instrs) {
      const sizes = targets(i).map(f => {
        if (!this.#sizes.has(f)) this.#sizes.set(f, 0).set(f, this.#countOperations(f.instrs()));
        return this.#sizes.get(f)!;
      });
      // A built-in takes one of its ways to a callback.
      count = this.plan.owner.get(i)!.fn.prelude ? Math.max(count, ...sizes) : count + 1 + Math.max(0, ...sizes);
    }
    return count;
  }

  #testForTrips = (travelers: Set<Instance>) => (i: Instr) =>
    this.#callsEngine(i) || this.#callees(i).some(f => travelers.has(f));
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
    const makesTrip = this.#testForTrips(travelers);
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
