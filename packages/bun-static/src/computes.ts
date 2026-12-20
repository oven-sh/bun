// Whether a program gains more from inference than from the system library. See "Small programs" in DESIGN.md.

import type { Instance } from "./infer";
import { targets, type Plan } from "./plan";
import { isFunction, type Node } from "./scope";
import type { Instr } from "./ssa";

/** Programs that are faster open have about none, and applications half or more. */
const MAX_DYNAMIC_SHARE = 0.1;
/** Loops that are not nested do little with fewer. */
const MIN_SITES = 10;
/** With fewer, a long source is mostly data, or code that is resolved or never reached. */
const MANY_DYNAMIC_SITES = 2000;
/** With fewer outside of packages, it may only call one to print what it has computed. */
const MANY_OWN_DYNAMIC_SITES = 50;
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

const leaves = (n: Node): boolean =>
  n?.type === "BlockStatement" ? leaves(n.body.at(-1)) : /^(Continue|Return)Statement/.test(n?.type);
/** Whether its parent may well run without it. A test for the entry has become a constant, or still names it. */
function isBranch(n: Node, source: string) {
  const { type, test, right, body } = n.parent ?? {};
  if (type === "BlockStatement")
    return body.some((s: Node) => s.end <= n.start && s.type === "IfStatement" && leaves(s.consequent));
  if (type === "IfStatement" || type === "ConditionalExpression")
    return n !== test && !/^true$|\.main\b/.test(source.slice(test.start, test.end));
  return type === "LogicalExpression" ? n === right : type === "SwitchCase" || type === "CatchClause";
}

function isMethodOfData({ property, computed }: Node) {
  const types = [String, Number, Array, Buffer, DataView, Date, Map, Set];
  return computed || (property && property.name !== "write" && types.some(type => property.name in type.prototype));
}
function reachedFrom(first: Instance[], next: (f: Instance) => Instance[]) {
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

  /** A use of an API of the engine that each run seems to get to. */
  certainUse() {
    const isUse = (i: Instr) =>
      i.arms.some(arm => this.#helpers.has(arm.target?.fn) && !arm.type.cls.some(c => c.host));
    const uses = this.#own.filter(i => isUse(i) && this.#isRegular(i));
    if (!uses.length) return;
    // Not by way of jobs and timers, which do not tell under what condition they were made.
    const called = reachedFrom([this.plan.inference.roots.main], f => this.#regularIn(f).flatMap(this.#callees));
    return uses.find(i => called.has(this.plan.owner.get(i)!));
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

  /** Whether a loop, a recursion or the callback of a method like `map` mostly runs without a trip, and so may take long. */
  leaveRoomToCompute() {
    const travelers = this.#travelers();
    const makesTrip = (i: Instr) => this.#callsEngine(i) || this.#callees(i).some(f => travelers.has(f));
    const loops = new Map<Node, Instr[]>();
    for (const i of this.#own) for (const n of outward(i.node).filter(isLoop)) loops.getOrInsert(n, []).push(i);
    for (const [loop, instrs] of loops) {
      // If the program itself yields what a loop awaits, it has another loop for that.
      if (loop.await || READS_ARGUMENTS.test(this.#source.slice(loop.start, loop.body.start))) continue;
      if (!instrs.some(i => makesTrip(i) && this.#isRegular(i, loop))) return true;
    }

    const recursive = this.#own.filter(i => i.op !== "entry" && this.plan.recursions.has(i));
    const builtins = [...new Set(this.#own.flatMap(this.#callees))].filter(f => f.fn.prelude);
    const repeated = [...recursive, ...builtins.flatMap(f => f.instrs().filter(loopsAround))].flatMap(this.#callees);
    return repeated.some(f => !f.fn.prelude && !travelers.has(f));
  }
}
