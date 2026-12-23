// A large program has room for the fast paths of few blocks, and the guess of heat.ts misses a third of what runs.
// But fast paths differ far more in what they save for each byte than blocks do in how likely they are to run. A test of a flag
// is hardly longer than the call that it replaces, and a read through a cache is five times that and spares no load.
// So the best ones, the bargains, also go to blocks that are not hot. Nothing here has to be true.

import { RUNTIME } from "../runtime";
import type { RegInstr } from "../ssa";
import type { Flow } from "./flow";
import type { Forecast } from "./forecast";

/** The first grades of heat.ts. */
const [ANYWHERE, UNLESS_IDLE, NEVER] = [0, 1, 2];
/** What a large bargain of each grade takes, in the units of the budget. A few, such as charCodeAt, take twice as much. */
const COSTS = [1 / 3, 2 / 3, 1 / 32];

/** Their members have cells, and most of those have shortcuts. */
const NAMESPACES = new Set("Math Object Array Number String JSON Symbol Reflect Date".split(" "));
const READS_CODE = new Set(["charCodeAt", "codePointAt"]);

function leastGradeOfRead(flow: Flow, read: RegInstr, forecast?: Forecast) {
  const [{ node = {} }, [object, key]] = [read, read.args.map(r => flow.constants[r]?.x)];
  if (object?.name === "pglobalThis" || NAMESPACES.has((node.callee ?? node).object?.name)) return ANYWHERE;
  if (typeof key !== "string") return key?.name ? NEVER : UNLESS_IDLE;
  if (READS_CODE.has(key)) return ANYWHERE;
  const isMethod = node.type === "CallExpression";
  if (!key || key === "length" || (isMethod && (key in Array.prototype || key in String.prototype))) return NEVER;
  const facts = forecast?.factsOf(flow, read, key);
  const isField = facts && !facts.learner && !facts.callee && facts.slot < RUNTIME.ABSENT;
  return (isMethod ? facts?.roster : isField && (facts.roster || facts.shape)) ? UNLESS_IDLE : NEVER;
}
function leastGradeOfStore(flow: Flow, store: RegInstr, forecast?: Forecast) {
  const key = flow.constants[store.args[1]]?.x;
  if (typeof key !== "string") return key?.name ? NEVER : UNLESS_IDLE;
  const facts = key && forecast?.factsOf(flow, store, key);
  return !facts || facts.learner ? NEVER : facts.slot >= RUNTIME.ABSENT ? ANYWHERE : UNLESS_IDLE;
}

/** For the instructions of one function, in their order. */
export class Bargains {
  /** By the register of a method. Its call goes with its read. */
  #reads = new Map<number, number>();

  constructor(
    private flow: Flow,
    private forecast?: Forecast,
  ) {}
  /** The grade from which on a block has the fast paths of that instruction. */
  leastGradeOf(i: RegInstr): number {
    const [{ flow, forecast }, { op, x, args }] = [this, i];
    switch (op) {
      case "get": {
        const grade = leastGradeOfRead(flow, i, forecast);
        return (i.node?.type === "CallExpression" && this.#reads.set(i.dst, grade), grade);
      }
      case "set":
        return leastGradeOfStore(flow, i, forecast);
      case "call":
        if (i.node?.callee?.property) {
          if (NAMESPACES.has(i.node.callee.object?.name)) return ANYWHERE;
          return this.#reads.get(args[0]) ?? NEVER;
        }
        return x.known || flow.constants[args[0]] ? NEVER : UNLESS_IDLE;
      case "seq":
      case "leq":
        return args.some(r => typeof flow.constants[r]?.x === "string") ? ANYWHERE : UNLESS_IDLE;
      case "binary":
        return /[&|^<>]/.test(x) ? ANYWHERE : UNLESS_IDLE;
      case "tonumber":
        return UNLESS_IDLE;
    }
    return ANYWHERE;
  }
  /** Before there is a forecast, which makes bargains of a few more. */
  costOf(i: RegInstr) {
    return i.op === "br" || i.op === "not" ? 1 / 16 : COSTS[this.leastGradeOf(i)];
  }
}
