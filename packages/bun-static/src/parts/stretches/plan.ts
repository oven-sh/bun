// A stretch is a second version of code that has no effects, apart from those on objects that it makes itself. All its calls are
// inlined, and it only makes the objects that are still live at its end.
//
// Wherever a guess is wrong, or the program would notice, the stretch is given up and the usual code starts over. Nobody can tell.
//
// This follows all ways from the start, joins those that have the same virtual objects, and finds out where each has to end.

import type { Reg } from "../../lower";
import type { RegInstr } from "../../ssa";
import { NUMBER, within, type Block, type Flow } from "../flow";
import { isLoopHead } from "../inlining";
import { Evaluator, FAILS, IS_BEYOND, type Advisor } from "./evaluate";
import { isLive, loopAt } from "./liveness";
import {
  areSame,
  Computed,
  Constant,
  numberOf,
  Piece,
  State,
  Virtual,
  virtualsOf,
  type Frame,
  type Real,
  type Step,
  type Term,
} from "./state";

/** The most instructions that one attempt follows, and the most attempts for one start. */
const [MAX_FOLLOWED, MAX_ATTEMPTS] = [2500, 16];
/** The most that it follows before the first object, and the most versions of one block. */
const [MAX_APPROACH, MAX_VERSIONS] = [200, 8];
/** The most instructions of a function that may only be on the way to another. */
const SHORT = 40;
/** For all attempts in one function: each instruction takes one, and so does each register that is looked at. */
export const MAX_WORK = 30_000;
/** How many steps an object that is not made is worth. */
const STEPS_PER_OBJECT = 48;
/** And an operator on numbers, although those only make a stretch count so many times less. */
const [STEPS_PER_OPERATOR, MAX_DISCOUNT] = [2, 6];
/** How many rounds a loop is taken to have. */
const USUAL_ROUNDS = 4;

export interface Stretch {
  /** Each comes behind those that it takes values from. */
  pieces: Piece[];
  /**
   * Those of the outer function where no other may start: it would go past where the usual code sets the registers of this one.
   * A loop has no exits, and needs others, since one failure would leave all its rounds to the usual code.
   */
  instrs: Set<RegInstr>;
  size: number;
}

export interface Budget {
  work: number;
}

/** What an attempt leaves to the next. */
class Lessons {
  ends = new Set<RegInstr>();
  /** By the key of a round, the type of each leaf that changes. */
  varying = new Map<string, number[]>();
  /** And how many objects each round would make. */
  made = new Map<string, number>();
  /** Those that make none and read no virtual array. The usual code has better means for such a loop. */
  plain = new Set<string>();
}

/** Each frame goes forward, except at the end of a round. */
function compare(a: State, b: State) {
  for (let n = 0; n < a.frames.length && n < b.frames.length; n++) {
    const [x, y] = [a.frames[n], b.frames[n]];
    const order = x.flow.code.id - y.flow.code.id || x.block.id - y.block.id || x.position - y.position;
    if (order) return order;
  }
  return a.frames.length - b.frames.length;
}
const fails = ({ instrs, isRemoved }: Block) => isRemoved || /^(throw|unreachable)$/.test(instrs.at(-1)!.op);

const isInLoop = ({ flow, block }: Frame) => flow.blocks.some(b => isLoopHead(b) && loopAt(b).has(block));

const selfContained = new WeakMap<Flow, boolean>();
/** It makes no object and takes none from its callees, and is too long to be inlined. So its own stretches do as much as one that leads into it. */
const isSelfContained = (flow: Flow) =>
  selfContained.getOrInsertComputed(flow, () => {
    const instrs = flow.blocks.flatMap(b => b.instrs);
    const mayYieldObject = ({ op, dst }: RegInstr) =>
      op === "call"
        ? flow.usersOf(dst).some(user => !/^(binary|tonumber|lt|le|gt|ge|not|br)$/.test(user.op))
        : /^(object|array|closure|make|new|fields|runtime)$/.test(op);
    return instrs.length > SHORT && !instrs.some(mayYieldObject);
  });

class Attempt {
  pieces: Piece[] = [];
  instrs = new Set<RegInstr>();
  saved = 0;
  /** Whether it has learned something, and whether nothing can help. */
  isOutdated = false;
  isHopeless = false;
  #waiting: State[] = [];
  #followed = 0;
  #hasMade = false;
  /**
   * Without a profile, the ways that a stretch cannot go are taken for rare ones, if their call has others.
   * One that fills a new object does not count: the function is as likely to be given an old one.
   */
  #stuck: State[] = [];
  #returned = new Set<RegInstr>();
  /** By the key of each round that is repeated, whether it gains by the stretch. */
  #gains = new Map<string, boolean>();
  #hasNewVariable = false;

  constructor(
    public start: Frame,
    public advisor: Advisor,
    public lessons: Lessons,
    public budget: Budget,
  ) {
    this.#follow(new State([{ ...start, registers: new Map() }], this.#newPiece()));
    while (this.#waiting.length && !this.isHopeless) {
      const [first] = this.#waiting.sort(compare);
      const count = this.#waiting.findLastIndex(state => !compare(first, state)) + 1;
      const arrivals = this.#waiting.splice(0, count).map(state => this.#describe(state));
      const versions = Map.groupBy(arrivals, ({ key }) => key);
      for (const [key, same] of versions)
        if (versions.size <= MAX_VERSIONS && !lessons.plain.has(key)) this.#follow(this.#join(same));
        else for (const { state } of same) this.#isRare(state).includes(true) || this.#retreat(state);
    }
    for (const [key, gains] of this.#gains)
      if (!gains && !this.#hasNewVariable) (lessons.plain.add(key), (this.isOutdated = true));
    for (const state of this.#stuck) {
      const [{ block, position }] = state.frames;
      if (!this.#returned.has(block.instrs[position])) this.#retreat(state);
    }
  }
  #isRare({ frames }: State) {
    return frames.map(({ flow, block }) => this.advisor.isRare(flow, block));
  }
  #spend(work: number) {
    if ((this.budget.work -= work) < 0) this.isHopeless = true;
  }
  #newPiece() {
    return this.pieces[this.pieces.push(new Piece()) - 1];
  }
  /** A frame that is in a call only needs what comes behind that. */
  #forgetDead({ frames, frame }: State) {
    for (const { flow, block, position, registers } of frames) {
      const isInCall = registers !== frame.registers;
      this.#spend(registers.size);
      for (const r of registers.keys()) if (!isLive(flow, r, block, position + +isInCall)) registers.delete(r);
    }
  }
  /** States with the same key differ in nothing but their leaves. */
  #describe(state: State) {
    this.#forgetDead(state);
    const leaves: Real[] = [];
    const parts: unknown[] = state.frames.map(({ block, position }) => numberOf(block.instrs[position]));
    state.copy(
      v => (leaves.push(v), v),
      part => parts.push(part),
    );
    this.#spend(leaves.length / 8);
    // A loop over an array that has not been made is unrolled.
    const isStepped = (flow: Flow, r: Reg) => flow.usersOf(r).some(i => i.op === "next");
    for (const { flow, registers } of state.frames)
      for (const [r, v] of registers)
        if (v instanceof Virtual && isStepped(flow, r))
          for (const { op, args } of flow.usersOf(r))
            if (op === "next") parts.push((registers.get(args[1]) as Constant | undefined)?.x);
    return { state, leaves, key: parts.join(" ") };
  }
  #join(all: { state: State; leaves: Real[]; key: string }[]) {
    const [{ state: first, key }, states] = [all[0], all.map(({ state }) => state)];
    const isHead = !first.frame.position && isLoopHead(first.frame.block);
    if (all.length === 1 && !isHead) return first;

    const [piece, varying] = [this.#newPiece(), (isHead && this.lessons.varying.get(key)) || []];
    const leaves = all[0].leaves.map((v, n) => {
      if (!varying[n] && all.every(({ leaves }) => areSame(v, leaves[n]))) return v;
      const type = all.reduce((type, { leaves }) => type | leaves[n].type, varying[n] ?? 0);
      return piece.parameters[piece.parameters.push(new Computed(type)) - 1];
    });
    for (const from of all) this.#jump(from.state, from.leaves, piece, leaves);
    const next = leaves.values();
    const state = first.copy(() => next.next().value!);
    state.piece = piece;
    for (const [name, v] of state.known)
      if (states.some(({ known }) => known.get(name) !== v)) state.known.delete(name);
    state.rounds = state.rounds.filter(round => states.every(({ rounds }) => rounds.includes(round)));
    state.made = Math.max(...states.map(({ made }) => made));
    state.picked = Math.max(...states.map(({ picked }) => picked));
    state.hasFilled = states.every(({ hasFilled }) => hasFilled);
    state.saved = Math.max(...states.map(({ saved }) => saved));
    state.ends = [...new Set(states.flatMap(({ ends }) => ends))];
    if (!isHead) return state;
    state.rounds.push({ key, piece, leaves, made: state.made, picked: state.picked });
    return state;
  }
  #jump(state: State, given: Real[], to: Piece, leaves: Real[]) {
    state.piece.end = { kind: "jump", to, values: to.parameters.map(v => given[leaves.indexOf(v)]) };
  }
  /** Whether an earlier round has begun in the same way. Only one that leads here will do, or the loop would have two entries. */
  #repeats(state: State) {
    const { key, leaves } = this.#describe(state);
    const round = state.rounds.findLast(round => round.key === key);
    if (!round) return false;
    const varying = this.lessons.varying.getOrInsert(key, []);
    round.leaves.forEach((v, n) => {
      const isParameter = round.piece.parameters.includes(v);
      if (isParameter ? within(leaves[n].type, v.type) : areSame(v, leaves[n])) return;
      varying[n] |= v.type | leaves[n].type;
      this.isOutdated = this.#hasNewVariable = true;
    });
    const gains = this.advisor.mayLoop(state.frame.block) && (state.made > round.made || state.picked > round.picked);
    this.#gains.set(key, this.#gains.get(key) || gains);
    if (state.made > round.made && !this.lessons.made.has(key))
      (this.lessons.made.set(key, state.made - round.made), (this.isOutdated = true));
    return (this.#jump(state, leaves, round.piece, round.leaves), true);
  }
  #goTo(state: State, evaluator: Evaluator, to: Block) {
    const { frame } = state;
    const isBack = to.id <= frame.block.id;
    if (fails(to)) return;
    if (state.frames.length === 1) {
      evaluator.noteEdge(to);
      if (!state.loop?.has(to)) state.loop = undefined;
    }
    [frame.block, frame.position] = [to, 0];
    // Another round of a loop around the start would be done again for each one that fails.
    if (isBack && state.frames.length === 1 && !state.loop)
      return void (this.#stops(state, true) || this.#retreat(state));
    if (!isBack || !this.#repeats(state)) this.#waiting.push(state);
  }

  /** The objects that have to be made if the stretch ends here, unless it cannot. */
  #madeAtEnd(state: State) {
    const { flow, registers } = state.frame;
    this.#forgetDead(state);
    // The usual code may leave the read of a method to its call, and that of a global to the read of its member.
    const isLeft = (r: Reg) =>
      state.reads.has(r) &&
      (state.reads.get(r) || flow.usersOf(r).some(({ op, args }) => op === "call" && args[0] === r));
    const all = registers.keys().some(isLeft) ? undefined : virtualsOf(registers.values());
    // The usual code may have a closure in its frame, which it has to know of.
    return all?.some(v => v.kind === "closure" || v.isCopy) ? undefined : all;
  }
  /** Whether the stretch goes no further on this way. Otherwise, it notes a better place to end. */
  #stops(state: State, isLast = false) {
    const { flow, block, position, registers } = state.frame;
    const [i, made] = [block.instrs[position], this.#madeAtEnd(state)];
    if (!made) return false;
    if (!state.made && block === this.start.block) return (this.isHopeless = true);
    const saved = state.made - made.length;
    const isBetter = saved > state.saved || !state.ends.length;
    // The usual code would not know that these are numbers.
    const isNumber = (r: Reg) => within(registers.get(r)?.type ?? flow.types[r], NUMBER);
    const computes = !isLast && (i.op === "binary" || i.op === "mov") && i.args.every(isNumber);
    if ((made.length || computes) && !this.lessons.ends.has(i) && !(isLast && isBetter)) {
      if (isBetter) [state.saved, state.ends] = [saved, [i]];
      return false;
    }
    this.saved = Math.max(this.saved, saved);
    state.piece.end = { kind: "exit", origin: { flow, block, i }, registers };
    return true;
  }
  /** The next attempt ends at the last place that has made this way better. */
  #retreat({ ends }: State) {
    const { size } = this.lessons.ends;
    for (const i of ends) this.lessons.ends.add(i);
    if (this.lessons.ends.size > size) this.isOutdated = true;
    else if (!ends.length || !this.isOutdated) this.isHopeless = true;
  }
  #follow(state: State) {
    for (let evaluator = new Evaluator(state, this.advisor); !this.isHopeless;) {
      const { frame } = state;
      const { flow, block, position } = frame;
      const [i, isOuter] = [block.instrs[position], state.frames.length === 1];
      // The head of a loop decides which of its copies runs.
      const isInOtherScan = isOuter && block.scan !== this.start.block.scan;
      if (isOuter && !state.loop && this.#followed && this.#stops(state, isInOtherScan)) return;
      this.#spend(1);
      this.#hasMade ||= state.made > 0;
      // To follow the calls of every function would load much of the program for each batch.
      if (!this.#hasMade && i.op === "call" && state.frames.length === 2 && isSelfContained(flow))
        return this.#retreat(state);
      if (
        isInOtherScan ||
        ++this.#followed > (this.#hasMade ? MAX_FOLLOWED : MAX_APPROACH) ||
        !this.advisor.allows(i, isOuter)
      )
        return this.#retreat(state);
      if (!position && isLoopHead(block) && this.#followed > 1) {
        if (isOuter) state.loop ??= loopAt(block);
        state.made += USUAL_ROUNDS * (this.lessons.made.get(state.rounds.at(-1)?.key!) ?? 0);
      }
      if (isOuter && !state.loop) this.instrs.add(i);
      if (i.fact?.isReached === false || i.guards?.isUnreached) return;
      evaluator.origin = { flow, block, i };
      if (isOuter) state.hasFilled = false;
      if (i.op === "jmp") return this.#goTo(state, evaluator, block.succs[0]);
      try {
        if (i.op === "br") return this.#branch(state, evaluator);
        evaluator.run();
      } catch (reason) {
        if (reason !== FAILS && reason !== IS_BEYOND) throw reason;
        const isRare = this.#isRare(state);
        if (reason === FAILS || isRare.includes(true)) return;
        const mayBeRare = !isOuter && !isRare.includes(false) && !state.frames.slice(1).some(isInLoop);
        return void (mayBeRare ? this.#stuck.push(state) : this.#retreat(state));
      }
      if (i.op === "ret" && state.frames.length === 1 && !state.hasFilled) this.#returned.add(evaluator.origin.i);
      if (i.op === "ret") return void this.#waiting.push(state);
    }
  }
  #branch(state: State, evaluator: Evaluator) {
    const { origin } = evaluator;
    const [test, { succs }] = [evaluator.operand(0), origin.block];
    const truth = evaluator.truthOf(test);
    if (truth !== undefined) return this.#goTo(state, evaluator, succs[+!truth]);
    const ways = succs.map(() => this.#newPiece());
    state.piece.end = { kind: "branch", origin, test: test as Real, ways };
    succs.forEach((to, n) => {
      const copy = Object.assign(state.copy(), { piece: ways[n] });
      this.#goTo(copy, Object.assign(new Evaluator(copy, this.advisor), { origin }), to);
    });
  }
}

function dropUnused(pieces: Piece[], advisor: Advisor) {
  const usesOf = ({ end }: Piece): Term[] => {
    if (end.kind !== "exit") return end.kind === "jump" ? end.values : end.kind === "branch" ? [end.test] : [];
    // Only a packed instance is made from its prototype.
    const partsOf = (v: Virtual) => [...v.fields.values(), ...v.parents.slice(0, advisor.savesCopy(v) ? 2 : 1)];
    return [...end.registers.values(), ...virtualsOf(end.registers.values())!.flatMap(partsOf)];
  };
  const steps = new Map<Term, Step>(pieces.flatMap(({ steps }) => steps).map(step => [step.result, step]));
  const needed = steps.values().flatMap(({ result, operands }) => (result.isSure ? [] : operands));
  const used = new Set([...pieces.flatMap(usesOf), ...needed]);
  for (const v of used) steps.get(v)?.operands.forEach(operand => used.add(operand));
  for (const piece of pieces) piece.steps = piece.steps.filter(({ result }) => !result.isSure || used.has(result));
}

/** The stretch that starts in front of that instruction, if one pays. */
export function planStretch(
  flow: Flow,
  block: Block,
  position: number,
  advisor: Advisor,
  budget: Budget,
): Stretch | undefined {
  const [start, lessons] = [{ flow, block, position, registers: new Map(), given: [] }, new Lessons()];
  for (let n = 0; n < MAX_ATTEMPTS; n++) {
    const { pieces, instrs, saved, isHopeless, isOutdated } = new Attempt(start, advisor, lessons, budget);
    if (isHopeless) return;
    if (isOutdated) continue;
    dropUnused(pieces, advisor);
    const sizeOf = ({ steps, end }: Piece) =>
      steps.filter(({ kind }) => kind !== "edge" && kind !== "register").length +
      (end.kind === "exit" ? virtualsOf(end.registers.values())!.reduce((sum, v) => sum + 2 + v.fields.size, 0) : 0);
    const whole = pieces.reduce((sum, piece) => sum + sizeOf(piece), 1);
    // Arithmetic gains the most, since the usual code would box and test its numbers.
    const operators = pieces.flatMap(({ steps }) => steps).filter(({ kind }) => kind === "arithmetic").length;
    const size = Math.max(whole - STEPS_PER_OPERATOR * operators, whole / MAX_DISCOUNT);
    return size <= STEPS_PER_OBJECT * saved ? { pieces, instrs, size } : undefined;
  }
}
/** Whether it may make an object, or is a read of a method or a getter that may. */
export const mayStartStretch = (flow: Flow, { op, x, args }: RegInstr) =>
  /^(object|closure|make|call|new)$/.test(op) ||
  // An empty one is there to be filled.
  (op === "array" && args.length > 0) ||
  (op === "runtime" && x === "cell") ||
  (op === "get" && !!flow.constants[args[1]]);
