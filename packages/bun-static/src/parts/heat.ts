// Without a profile, this guesses which blocks run most, so that the bytes of fast paths go there. Nothing here has to be true.
//
// The heat of a block is how often it runs in one call, times the heat of its function. That comes from the blocks which call it.
// A callee is only known by name: a key or a variable stands for all the functions that are stored under it.
// The predictor follows values instead, and errs in other ways. The two together are better than either.

import { lastUpTo } from "../origins";
import { Bargains } from "./bargains";
import type { Block, Flow } from "./flow";
import { idOf, Link } from "./lower";
import { MAIN } from "./outline";
import { heatOf as predictedHeatOf } from "./predict";

/** What a block gets: calls that have leads, plain calls, the fast paths that are short, or all of them. */
export const GRADE = { idle: 0, cold: 1, hot: 2, busy: 3 };
/** A file that gets a line for each block: its function, its number, and whether it has fast paths. */
export const HEAT_LOG = process.env.BUN_STATIC_HEAT_LOG;

/**
 * How many fast paths surely fit in the range of code, at up to 140 bytes each.
 * The call that each operation has anyway counts too, so a huge program has room for fewer of them.
 */
const [BUDGET, COST_OF_CALL] = [+(process.env.BUN_STATIC_HEAT_BUDGET ?? 1.2e6), 1 / 8];
/**
 * Shares of the operations of a large program: those that get fast paths besides its short loops, and those that get leads.
 * The memory that the latter save is about what the former take.
 */
const [HOT, IDLE] = [1 / 8, 1 / 2];
/** The share whose blocks get at least the bargains, if there is room for those. */
const WITH_BARGAINS = 7 / 8;
/** This share of the hot ones is busy, and all of a program of a few hundred kilobytes is. */
const [BUSY, MIN_BUSY] = [1 / 3, BUDGET / 90];

/**
 * A loop in code that runs once may be all that a script does, but most only fill a table. So they get few fast paths in all.
 * The instructions around them count a little, since a hot function is optimized as a whole.
 */
const [BUDGET_OF_SCRIPTS, COST_OF_INSTRUCTION] = [3000, 1 / 8];

/** Of any loop. One inside of another does not run more often than that. */
const ROUNDS = 8;
const CHANCE_OF_CATCH = 1 / 64;
/** The heat that a function starts from. If no call of it is seen, it is likely to be in a table. */
const [CALLED, UNCALLED] = [0.3, 1];
/** How many calls far heat spreads. Without the damping, the ends of long chains would take it all. */
const [PASSES, DAMPING] = [4, 0.7];
/** As in `exports.f = g`, a name may stand for another. */
const MAX_ALIASES = 3;
/** Exponents of the heat by name, and of the number of calls that is predicted. */
const [BY_NAME, BY_PREDICTION] = [0.6, 0.2];
/** By how the predictor has got to a function: a factor of its heat, and its turn in the layout. */
const REACHES = { entry: [1, 2], escaping: [0.7, 3], forcing: [0.25, 4], never: [0.01, 5] };
const LEAST_SHARE = 2 ** -30;
const HAS_FAST_PATH = new Set("get set call br not binary lt le gt ge seq is tonumber".split(" "));

/** As they were before a coroutine was cut at its suspensions. */
function successorsOf({ blocks, resume }: Flow) {
  return blocks.map(b => {
    const { op, x } = b.instrs.at(-1)!;
    if (!resume || (op !== "suspend" && !b.succs.some(to => to.instrs.some(i => i.op === "frame")))) return b.succs;
    return [resume.succs[op === "suspend" ? x + 1 : 1]];
  });
}
/** For each block, how many loops it is in, and whether one starts there. */
function loopsOf(succs: Block[][], count: number) {
  const preds = succs.map(() => [] as number[]);
  for (let n = 0; n < count; n++) for (const to of succs[n]) preds[to.id].push(n);
  const [depths, isHead] = [new Uint16Array(succs.length), new Uint8Array(succs.length)];
  const heads = new Int32Array(count).fill(-1);
  for (let head = 0; head < count; head++) {
    if (!(preds[head].at(-1)! >= head)) continue;
    ((isHead[head] = 1), depths[head]++);
    for (let n, work = [...preds[head]]; (n = work.pop()) !== undefined;)
      if (n > head && heads[n] !== head) {
        ((heads[n] = head), depths[n]++);
        for (const from of preds[n]) work.push(from);
      }
  }
  return { depths, isHead };
}
const throws = ({ instrs }: Block) => ["throw", "unreachable"].includes(instrs.at(-1)!.op);
/** How often each block runs in one call. It is 0 for one that throws, and for what runs only once in all. */
function sharesOf(flow: Flow) {
  const [{ blocks, lowering }, succs] = [flow, successorsOf(flow)];
  // They are in reverse postorder.
  const count = flow.resume?.id ?? blocks.length;
  const { depths, isHead } = loopsOf(succs, count);
  /** "cases" is how many comparisons follow each other from there on. */
  const [fails, cases] = [new Uint8Array(blocks.length), new Uint32Array(blocks.length)];
  for (let n = count; n--;) {
    const [{ instrs, handler }, to] = [blocks[n], succs[n]];
    fails[n] = +(to.length ? to.every(b => fails[b.id]) : throws(blocks[n]) && (!handler || fails[handler.id]));
    if (to.length === 2 && instrs.at(-2)?.op === "seq") cases[n] = 1 + (to[1].instrs.length <= 4 ? cases[to[1].id] : 0);
  }
  function chanceOfFirst(n: number) {
    const [first, second] = succs[n];
    const leaves = ({ id }: Block) => depths[id] - (id > n ? isHead[id] : 0) < depths[n];
    if (fails[first.id] !== fails[second.id]) return fails[second.id];
    if (leaves(first) !== leaves(second)) return leaves(first) ? 1 / ROUNDS : 1 - 1 / ROUNDS;
    return cases[n] ? 1 / (cases[n] + 1.5) : 0.5;
  }
  const shares = new Float64Array(blocks.length);
  shares[0] = shares[flow.resume?.id ?? 0] = 1;
  for (let n = 0; n < count; n++) {
    const share = (shares[n] = Math.min(shares[n] * (isHead[n] ? ROUNDS : 1), depths[n] ? ROUNDS : 1));
    const [{ handler }, to] = [blocks[n], succs[n]];
    if (handler && handler.id > n) shares[handler.id] = Math.max(shares[handler.id], share * CHANCE_OF_CATCH);
    const chance = to.length === 2 ? chanceOfFirst(n) : 1;
    for (let side = 0; side < to.length; side++)
      if (to[side].id > n) shares[to[side].id] += share * (side ? 1 - chance : chance);
  }
  const runsOnce = lowering.runsOnce(lowering.fn);
  return shares.map((share, n) => (throws(blocks[n]) || (runsOnce && !depths[n]) ? 0 : Math.max(share, LEAST_SHARE)));
}

/** In place of a share. Short loops come first however cold their function seems, since any of them may run for long. */
const IN_LOOP = -1;
const isInLoop = (b: Block) => b.inShortLoop || b.isTight;
/** A function is known by its id, and a name by a negative hash. */
const nodeOf = (name: string) => ~(Bun.hash.crc32(name) >>> 2);

/** What one part adds to the guess. */
export class Survey {
  /** The caller, the callee and the share of each call. */
  #calls: number[] = [];
  /** Each name with what is stored under it. */
  #stores: number[] = [];
  /** A function, a share, and how many of its operations have that. */
  #costs: number[] = [];
  /** The functions that run once and have loops. */
  #scripts: [id: number, cost: number][] = [];
  /** What all of its bargains would take of the budget. */
  #bargains = 0;

  add(flow: Flow) {
    const [{ blocks, constants }, id, shares] = [flow, idOf(flow.lowering.fn), sharesOf(flow)];
    const [nodes, costs] = [new Map<number, number | undefined>(), new Map<number, number>()];
    const ofKey = (key: unknown) => (typeof key === "string" ? nodeOf(key) : undefined);
    const nodeIn = (r: number, x = constants[r]?.x) =>
      !(x instanceof Link) ? nodes.get(r) : "fF".includes(x.name[0]) ? +x.name.slice(1) : nodeOf(" " + x.name);
    const store = (name: number | undefined, value: number | undefined) =>
      name! < 0 && value && this.#stores.push(name!, value);
    const bargains = new Bargains(flow);
    for (const b of blocks) {
      const share = shares[b.id];
      if (share) for (const i of b.instrs) if (HAS_FAST_PATH.has(i.op)) this.#bargains += bargains.costOf(i);
      const call = (callee?: number) => callee && this.#calls.push(id, callee, share);
      let cost = 0;
      for (const { op, dst, args, x } of b.instrs) {
        cost += +HAS_FAST_PATH.has(op);
        if (op === "closure") nodes.set(dst, x);
        else if (op === "mov" || op === "load" || op === "lazy") nodes.set(dst, nodeIn(args[0]) ?? nodes.get(dst));
        else if (op === "get") {
          const key = constants[args[1]]?.x;
          nodes.set(dst, key === "call" || key === "apply" ? nodeIn(args[0]) : ofKey(key));
        } else if (op === "store") store(nodeIn(args[0]), nodeIn(args[1]));
        else if (op === "set" || op === "member") store(ofKey(constants[args[1]]?.x), nodeIn(args[2]));
        else if (op === "object" || op === "fields")
          x.keys.forEach((key: unknown, n: number) => store(ofKey(key), nodeIn(args[n + +(op === "fields")])));
        else if (op === "call" || op === "new") {
          call(x.known?.id ?? nodeIn(args[0]));
          // A function that is passed is taken to be called.
          for (let n = 2; n < args.length; n++) if (share && nodeIn(args[n])! > 0) call(nodeIn(args[n]));
        }
      }
      const key = isInLoop(b) ? IN_LOOP : share;
      if (cost && key) costs.set(key, (costs.get(key) ?? 0) + cost);
    }
    for (const [share, cost] of costs) this.#costs.push(id, share, cost);
    if (!costs.size || !flow.lowering.runsOnce(flow.lowering.fn)) return;
    const size = blocks.reduce((sum, b) => sum + b.instrs.length, 0);
    this.#scripts.push([id, costs.values().reduce((sum, cost) => sum + cost, COST_OF_INSTRUCTION * size)]);
  }
  finish() {
    const [calls, stores, costs] = [this.#calls, this.#stores, this.#costs].map(list => Float64Array.from(list));
    return { calls, stores, costs, scripts: this.#scripts, bargains: this.#bargains };
  }
}
type Surveyed = ReturnType<Survey["finish"]>;

/** Of the functions that have a caller. */
function heatOfFunctions(parts: Surveyed[]) {
  const stored = new Map<number, Set<number>>();
  for (const { stores } of parts)
    for (let at = 0; at < stores.length; at += 2)
      stored.getOrInsertComputed(stores[at], () => new Set()).add(stores[at + 1]);
  let heats = new Map<number, number>();
  for (let pass = 0; pass < PASSES; pass++) {
    const before = heats;
    let names = new Map<number, number>();
    heats = new Map();
    const add = (node: number, heat: number) =>
      node < 0 ? names.set(node, (names.get(node) ?? 0) + heat) : heats.set(node, (heats.get(node) ?? CALLED) + heat);
    for (const { calls } of parts)
      for (let at = 0; at < calls.length; at += 3)
        add(calls[at + 1], calls[at + 2] * (before.get(calls[at]) ?? UNCALLED) ** DAMPING);
    for (let step = 0; step < MAX_ALIASES; step++) {
      const called = names;
      names = new Map();
      for (const [name, heat] of called) stored.get(name)?.forEach((node, _, { size }) => add(node, heat / size));
    }
  }
  return heats;
}
const predictedOf = (id: number) => predictedHeatOf(id) ?? { reach: "forcing" as const, calls: 0 };
function blend(id: number, byName = UNCALLED) {
  const { reach, calls } = predictedOf(id);
  return byName ** BY_NAME * (calls + 1) ** BY_PREDICTION * REACHES[reach][0];
}
/** Generated code has many functions that are alike. The first of them win. */
const rankOf = (id: number, heat: number, share: number) =>
  heat * (share === IN_LOOP ? ROUNDS : share) * (1 - id / 2 ** 48);

/** Of the functions that run once, those that are hot. The last are nearest to the entry, and go first. */
function hotScripts(parts: Surveyed[]) {
  const ids = new Set<number>();
  let left = BUDGET_OF_SCRIPTS;
  for (const [id, cost] of parts.flatMap(part => part.scripts).sort(([a], [b]) => b - a))
    if (cost <= left) (ids.add(id), (left -= cost));
  return ids;
}

export function guessHeat(parts: Surveyed[], isSmall: boolean) {
  const heats = heatOfFunctions(parts);
  /** The rank of each operation. */
  const ranks: number[][] = [[], []];
  for (const { costs } of parts)
    for (let at = 0; at < costs.length; at += 3) {
      const [id, share] = [costs[at], costs[at + 1]];
      const rank = rankOf(id, blend(id, heats.get(id)), share);
      for (let n = costs[at + 2]; n--;) ranks[+(share === IN_LOOP)].push(rank);
    }
  const [others, inLoops] = ranks.map(all => new Float64Array(all).sort());
  /** No more than so many are above it. */
  const limitFor = (sorted: Float64Array, count: number) => sorted.at(~Math.max(count, 0)) ?? 0;
  const total = others.length + inLoops.length;
  const room = BUDGET - COST_OF_CALL * total;
  const hot = Math.min(isSmall ? others.length : HOT * total, room - inLoops.length);
  const costOfBargains = parts.reduce((sum, part) => sum + part.bargains, 1);
  const affordable = hot + ((room - inLoops.length - hot) / costOfBargains) * total;
  const ids = Uint32Array.from(heats.keys()).sort();
  return {
    ids,
    heats: Float64Array.from(ids, id => heats.get(id)!),
    scripts: hotScripts(parts),
    total,
    limits: {
      cold: limitFor(others, (1 - IDLE) * total - inLoops.length),
      bargains: limitFor(others, Math.min(WITH_BARGAINS * total - inLoops.length, affordable)),
      hot: limitFor(others, hot),
      hotInLoop: limitFor(inLoops, room),
      busy: limitFor(others, Math.max(BUSY * hot, MIN_BUSY)),
    },
  };
}

let guess: ReturnType<typeof guessHeat>;
export const useHeat = (given: typeof guess) => void (guess = given);
/**
 * The grade of each block, and whether it gets bargains if it is not hot. Those in short loops all have the same.
 * What runs once is laid out first. Within a turn, the order of the source is hard to beat.
 */
export function heatOf(flow: Flow) {
  const [{ ids, heats, scripts, limits }, { blocks, lowering }] = [guess, flow];
  const id = idOf(lowering.fn);
  const position = lastUpTo(ids, id);
  const heat = blend(id, ids[position] === id ? heats[position] : undefined);
  const [runsOnce, hasBargains] = [lowering.runsOnce(lowering.fn), new Uint8Array(blocks.length)];
  const mayRepeat = !runsOnce && predictedOf(id).reach !== "never";
  const grades = Uint8Array.from(sharesOf(flow), (share, n) => {
    if (isInLoop(blocks[n])) share = IN_LOOP;
    const rank = rankOf(id, heat, share);
    if (rank > (share === IN_LOOP ? limits.hotInLoop : limits.hot)) return rank > limits.busy ? GRADE.busy : GRADE.hot;
    hasBargains[n] = +(mayRepeat && share !== IN_LOOP && rank > limits.bargains);
    return rank > limits.cold ? GRADE.cold : GRADE.idle;
  });
  const isHot = grades.some(grade => grade >= GRADE.hot) && (!runsOnce || scripts.has(id));
  // Each start runs the top level of every part, but perhaps few of the modules that are wrapped in it.
  const turn = id % 4 === MAIN ? 0 : runsOnce ? 1 : REACHES[predictedOf(id).reach][1];
  return { grades, hasBargains, isHot, turn, isAllBusy: !limits.busy };
}
