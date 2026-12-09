"use dough";
// When a function is braided, and by which thread.
import { alsoShared, expectTables, fixed, inOneGo, isMade, isPreserved, isShared, takePlait } from "dough";
import { askFor, collect, expectEffort, Goods, helpersSoFar, isOverbooked, isWorthOrdering, noteEffort, order, Order, shortAnswer } from "../index.ts";
import type { Answer, Letter } from "../index.ts";
import { Body, braided, CALLS, CAN, CODE_SIZE, decode, Instance, Machine, Module, noteBraid, OUTSIDE } from "./index.ts";

/** So many calls, or ten times as many rounds, until it looks again */
const LATER = 1000;
const SOON = 8;
const FEWEST_UNITS = 10;
const HUGE = 50000;
const LARGE = 10000;
const MOST_PUT_OFF = 16;
/** That the other thread keeps */
const MOST_MODULES = 8;
const FORGOTTEN = "forgotten";

const enum Word {
  Module,
  Func,
  Entry,
  Plain,
  Last,
  Temporaries,
  HasZero,
  NeedsTests,
  IsShared,
  Gates,
  Heads,
  /** Then the gates, the place and the function of each new head, and the numbers of the types if the module comes along. */
  Size,
}

function finish(m: Machine, module: Module, body: Body, made: u32, rounds: u32[], gates: u32[]): void {
  body.isBraided = true;
  body.isPlainForGood = made === 0;
  for (const [i, pc] of rounds.entries()) {
    m.code[pc - 3] = gates[i] & 0xffff;
    m.code[pc - 2] = gates[i] >>> 16;
  }
  if (made !== 0) m.keep(module, made);
  if (body.number !== 0) m.writeHead(body);
  if (module.work.length > 0) module.braided.push(body.index), noteBraid();
}

let hasBraided = false;
let staysHere = false;
let modulesTold = 0;

class Ordered extends Order {
  private readonly needsTests: boolean;
  /** One for each loop */
  readonly gates: u32[] = [];

  constructor(
    private readonly m: Machine,
    private readonly module: Module,
    private readonly body: Body,
  ) {
    super();
    this.needsTests = module.needsTests;
    for (let i = 0; i < body.rounds.length; i += 2) this.gates.push(m.newGate(module));
  }

  receive(answer: Answer | null): void {
    const isWanted = answer?.trouble === "" && this.needsTests === this.module.needsTests, made = takePlait(this.ticket, isWanted);
    this.body.ticket = 0;
    staysHere ||= isWanted && made === 0;
    if (made !== 0) finish(this.m, this.module, this.body, made, [...answer!.wanted].map<u32>(pc => pc >>> 0), this.gates);
  }
}

const another = (bytes: Uint8Array): Uint8Array => (isShared(bytes) ? alsoShared(bytes) : bytes.slice());

function letterFor(m: Machine, instance: Instance, body: Body, gates: u32[]): Letter {
  const module = instance.module, first = module.funcs.length - module.bodies.length;
  const isNew = module.toldTo !== helpersSoFar || modulesTold - module.toldAs > MOST_MODULES;
  if (isNew) [module.toldTo, module.toldAs, module.told] = [helpersSoFar, modulesTold++, 0];
  const heads = module.headed.length - module.told;
  const words = new Int32Array(Word.Size + gates.length + 2 * heads + (isNew ? module.types.length : 0));
  words.set([module.toldAs, body.index, body.entry, body.plain, body.last, body.temporaries]);
  words.set([Number(body.hasZero), Number(module.needsTests), Number(instance.memory.limits.isShared), gates.length, heads], Word.HasZero);
  words.set(gates, Word.Size);
  let at = Word.Size + gates.length;
  for (; module.told < module.headed.length; module.told++) {
    words[at++] = module.bodies[module.headed[module.told] - first].entry;
    words[at++] = module.headed[module.told];
  }
  if (isNew) for (const type of module.types) words[at++] = type.id;
  const halves = new Uint16Array(body.after - body.plain);
  for (let i = 0; i < halves.length; i++) halves[i] = m.code[body.plain + i];
  return { what: Goods.Braid, ticket: 0, words, halves, bytes: isNew ? another(module.bytes) : new Uint8Array(0) };
}

/** `free`: the first register that is not in use. When to ask again, or 0. */
export function braidAt(m: Machine, instance: Instance, func: u32, free: u32): u16 {
  "use noinline";
  const [module, body] = [instance.module, instance.bodyOf(func)];
  m.uses(free);
  collect(false);
  if (body.isBraided || !CAN) return 0;
  if (isPreserved()) return LATER;
  if (body.ticket !== 0) return askFor(body.ticket), SOON;
  if (!isMade(OUTSIDE)) m.makeGates();
  const size = body.after - body.plain;
  if (size >= HUGE && body.putOff === 0) expectEffort();
  if (hasBraided && !staysHere && isWorthOrdering(size >= FEWEST_UNITS)) {
    const it = new Ordered(m, module, body);
    order(it, letterFor(m, instance, body, it.gates), true);
    body.ticket = it.ticket;
    return SOON;
  }
  if (body.putOff++ === 0 && CALLS > 1) return 2 * CALLS;
  if (hasBraided && !staysHere && size >= FEWEST_UNITS && isOverbooked() && body.putOff < MOST_PUT_OFF) return 4 * SOON;
  const gates: u32[] = [], rounds: u32[] = [];
  const newGate = (): u32 => gates[gates.push(m.newGate(module)) - 1];
  const made = braided(m.code, module, body, instance.memory.limits.isShared, newGate, rounds, 0);
  hasBraided ||= made !== 0;
  noteEffort(size);
  finish(m, module, body, made, rounds, gates);
  return 0;
}

/** A round may take long in a large function. */
export function braidAtLoop(m: Machine, instance: Instance, func: u32, free: u32): u16 {
  "use noinline";
  const body = instance.bodyOf(func);
  return ((body.after - body.plain < LARGE ? 10 : 2) * braidAt(m, instance, func, free)) & 0xffff;
}

// ── in the other thread ──

const modules = new Map<int, Module>();
let copies: Fixed<u16> | null = null;

/** In the order of the letters */
export function takeNotice(letter: Letter): void {
  "use gate";
  expectTables(true);
  const code = (copies ??= fixed<u16>(CODE_SIZE + 32, 0)), words = letter.words;
  expectTables(false);
  const heads = Word.Size + words[Word.Gates], types = heads + 2 * words[Word.Heads];
  for (let at = heads; at < types; at += 2) {
    code[words[at] + 2] = words[at + 1] & 0xffff;
    code[words[at] + 3] = words[at + 1] >>> 16;
  }
  if (letter.bytes.length === 0) return;
  const made = decode(another(letter.bytes), true);
  for (const [i, type] of made.types.entries()) made.typesInCode.set(words[types + i], type);
  modules.set(words[Word.Module], made);
  modules.delete(words[Word.Module] - MOST_MODULES - 1);
}

export function braidedFor(letter: Own<Letter>): Answer {
  "use gate";
  const { words, halves } = letter, module = modules.get(words[Word.Module]), code = copies!, answer = shortAnswer("", 0);
  if (module === undefined) return shortAnswer(FORGOTTEN, 0);
  const body = module.bodies[words[Word.Func] - (module.funcs.length - module.bodies.length)];
  [body.entry, body.plain, body.last] = [words[Word.Entry] >>> 0, words[Word.Plain] >>> 0, words[Word.Last] >>> 0];
  [body.temporaries, body.hasZero] = [words[Word.Temporaries] >>> 0, words[Word.HasZero] !== 0];
  module.needsTests = words[Word.NeedsTests] !== 0;
  for (let i = 0; i < halves.length; i++) code[body.plain + i] = halves[i];
  let next: int = Word.Size;
  const rounds: u32[] = [];
  const ticket = letter.ticket >>> 0, newGate = (): u32 => words[next++] >>> 0;
  inOneGo(1 << 26, () => braided(code, module, body, words[Word.IsShared] !== 0, newGate, rounds, ticket));
  answer.wanted = new Int32Array(rounds);
  return answer;
}
