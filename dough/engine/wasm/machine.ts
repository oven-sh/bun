"use dough";
import { expectTables, expectToLast, fixed, getenv, int, isOpen, leadLike, load16, load32, shut, stack, stackInUse, u64 } from "dough";
import { unbraid } from "dough";
import { weak, wrapU64 } from "dough";
import { collectAll, modules, throwRange } from "../index.ts";
import { Body, DefType, Has, Head, heapOf, Instance, interpreter, isNullable, Module, Op, ref, translate } from "./index.ts";

export const CODE_SIZE = 33554432;
export const DEPTH = 524288;
export const EXIT = 2;
export const RESTORE = 4;
/** Where `on_fault` leads. */
export const OUTSIDE = 0;
export const TOO_DEEP = 7;
/** The size of a head. They come first. */
export const HEAD = 16;
/** So far behind is the gate for those who have arguments in registers of the processor, too. */
export const PASSED = 8;
export const FIRST_FREE = 1 << 21;
/** So often a function is called, or a loop goes round, before another thread braids it. This one waits three times as long. */
export const CALLS = Math.ceil(Number(getenv("DOUGH_BRAID_AFTER") ?? 50) / 3) & 0xfff;
const ROUNDS = (CALLS === 1 ? 1 : CALLS * 10) & 0xffff;

/** What the collector counts for the code and the registers */
const MOSTLY_UNTOUCHED = 5 << 20;

/** Where to go on, and by how much the frame of the caller begins earlier. */
export function linkTo(pc: u32, first: u16): u64 {
  "use inline";
  return u64(pc) | wrapU64(u64(first) << 25n);
}

export function placeIn(link: u64): Int<0, 33554431> {
  "use inline";
  return int(link & 0x1ffffffn);
}

export function framesBelow(link: u64): u16 {
  "use inline";
  return int(link >> 25n) & 0xffff;
}

/** What a module has to give back. */
class Holdings {
  readonly gates: u32[] = [];
  readonly braids: u32[] = [];
}

/** It takes the arguments of the function with that number from the registers at `at`, and puts the results there. */

export class Machine {
  /** What the registers have that are references, by the same numbers as in `words` */
  readonly refs: Stack = stack(589832);
  hasRefs = false;
  /** The translations of all functions. Room for an instruction follows any place below `CODE_SIZE`. */
  readonly code: Fixed<u16> = fixed<u16>(33554464, 0);
  /** The registers of all functions that are running. A window fits above any base up to `DEPTH`. */
  readonly words: Fixed<u64> = fixed<u64>(589832, 0n);
  /** From here on the registers are free, while other code runs. */
  top: u32 = 0;
  /** What was last entered from outside can be put aside. */
  /** Where to go back to from `RESTORE`. */
  readonly callers: Instance[] = [];
  readonly links: u64[] = [];
  /** For a copy that takes over: where the loop is in the module, and the first register of the function. */
  again: i32 = 0;
  from: u32 = 0;
  /** Until it is time to say how much has been done. */
  fuel: i32 = 0;
  /** The way between braids and copies: how often until it is timed, and how often copies have been left */
  untilTimed: i32 = 0;
  waysOut: u32 = 0;
  private modules: Weak<Module> = weak<Module>(16);
  private holdings: Holdings[] = [];
  private moduleCount: u32 = 0;
  private readonly freeGates: u32[] = [];
  private nextGate: u32 = HEAD;
  /** The starts and ends of what is free, the next one last. */
  private free: u32[] = [FIRST_FREE, CODE_SIZE];
  private untilSweep: int = 1 << 22;

  constructor() {
    modules.reserved = MOSTLY_UNTOUCHED;
    expectToLast();
    this.code[EXIT - 1] = this.code[RESTORE - 1] = Op.Ascend;
    this.code[EXIT] = Op.Exit;
    this.code[RESTORE] = Op.Restore;
    this.code[OUTSIDE] = Op.Outside;
    this.code[TOO_DEEP] = Op.TooLarge;
  }

  /** To be said before anything that can start the collector. */
  uses(count: u32): void {
    stackInUse(this.refs, this.hasRefs ? count : 0);
  }

  /** Makes room for the arguments and results of a call from outside. */
  enter(type: DefType): u32 {
    const at = this.top;
    if (at > DEPTH) throwRange("Maximum call stack size exceeded.");
    this.hasRefs ||= type.hasRefs;
    this.top = at + type.link + 1;
    this.uses(this.top);
    return at;
  }

  leave(at: u32): void {
    this.top = at;
    this.uses(at);
  }

  private sweep(): void {
    const old = this.modules;
    const taken: u32[] = [];
    const lengths = new Map<u32, u32>();
    let count = 0;
    for (const m of old) if (m != null) count++;
    this.modules = weak<Module>(count * 2 + 16);
    this.moduleCount = 0;
    this.untilSweep = 1 << 22;
    for (const [k, held] of this.holdings.splice(0).entries()) {
      const m = old[k];
      if (m == null) {
        for (const it of held.braids) unbraid(it);
        this.freeGates.push(...held.gates);
        continue;
      }
      m.holdings = this.holdings.push(held);
      this.modules[this.moduleCount++] = m;
      for (let i = 0; i < m.code.length; i += 2) {
        taken.push(m.code[i]);
        lengths.set(m.code[i], m.code[i + 1]);
        this.untilSweep += m.code[i + 1];
      }
    }
    taken.sort((a, b) => b - a);
    this.free.length = 0;
    let end = CODE_SIZE;
    for (const start of taken) {
      if (start + lengths.get(start)! < end) this.free.push(start + lengths.get(start)!, end);
      end = start;
    }
    this.free.push(FIRST_FREE, end);
  }

  private hasRoom(length: u32): boolean {
    while (this.free.length > 0 && this.free[this.free.length - 1] - this.free[this.free.length - 2] < length) this.free.length -= 2;
    return this.free.length > 0;
  }

  private heldBy(m: Module): Holdings {
    if (m.holdings === 0 && this.moduleCount === this.modules.length) this.sweep();
    if (m.holdings === 0) {
      this.modules[this.moduleCount++] = m;
      m.holdings = this.holdings.push(new Holdings());
    }
    return this.holdings[m.holdings - 1];
  }

  /** With room for a head. */
  newGate(m: Module): u32 {
    if (!this.hasGates) {
      collectAll();
      this.sweep();
      if (!this.hasGates) throwRange("Out of memory");
    }
    return this.oneOfTheGates(m);
  }

  private get hasGates(): boolean {
    return this.freeGates.length > 0 || this.nextGate < FIRST_FREE;
  }

  private oneOfTheGates(m: Module): u32 {
    const gate = this.freeGates.pop() ?? (this.nextGate += HEAD) - HEAD;
    this.untilSweep -= 8 * HEAD;
    this.heldBy(m).gates.push(gate);
    this.close(gate);
    return gate;
  }

  private close(gate: u32): void {
    "use noinline";
    shut(interpreter, gate);
    shut(interpreter, gate + PASSED);
  }

  private lead(gate: u32, like: u32): boolean {
    if (!isOpen(like)) return false;
    leadLike(gate, like);
    leadLike(gate + PASSED, like + PASSED);
    return true;
  }

  /** The copy may turn out not to be worth the way. */
  yieldTo(number: u32, m: Module, body: Body): void {
    if (body.entry !== 0 && isOpen(body.entry) && this.hasGates) this.lead((body.aside ||= this.oneOfTheGates(m)), body.entry);
    body.number = number;
    if (body.entry !== 0) this.writeHead(body);
  }

  takeBack(body: Body): void {
    if (body.number !== 0) body.isBraided = body.aside !== 0 && this.lead(body.entry, body.aside);
    body.number = 0;
    if (body.entry !== 0) this.writeHead(body);
  }

  keep(m: Module, braid: u32): void {
    this.heldBy(m).braids.push(braid);
  }

  /** An image has none. */
  makeGates(): void {
    this.close(OUTSIDE);
    for (const held of this.holdings) for (const gate of held.gates) this.close(gate);
  }

  /** There is a memory for which its braids will not do. */
  needsTests(m: Module): void {
    m.needsTests = true;
    for (const gate of this.heldBy(m).gates) this.close(gate);
    for (const body of m.bodies) {
      if (!body.isBraided) continue;
      body.isBraided = false;
      this.writeHead(body);
    }
  }

  private allocate(m: Module, length: u32): u32 {
    this.heldBy(m);
    if (this.untilSweep < 0) this.sweep();
    if (!this.hasRoom(length)) {
      collectAll();
      this.sweep();
      if (!this.hasRoom(length)) throwRange("Out of memory");
    }
    const start = this.free[this.free.length - 2];
    this.free[this.free.length - 2] += length;
    this.untilSweep -= length;
    const last = m.code.length - 2;
    if (last >= 0 && m.code[last] + m.code[last + 1] === start) m.code[last + 1] += length;
    else m.code.push(start, length);
    return start;
  }

  private translated(m: Module, body: Body): u32 {
    "use gate";
    const shelf = body.isConstant ? null : m.shelf, at = shelf?.placeOf(body) ?? 0;
    return at > 0 ? this.adopt(m, body, shelf!.bytes.subarray(at)) : this.adopt(m, body, translate(m, body));
  }

  private adopt(m: Module, body: Body, made: Uint8Array): u32 {
    const code = this.code, first = m.funcs.length - m.bodies.length, word = (i: int): u32 => load32(made, 4 * i);
    const calls = Head.End + word(Head.Rounds), signatures = calls + word(Head.Calls);
    const casts = signatures + word(Head.Signatures), end = casts + word(Head.Casts);
    const named = (at: int): u32 => load32(made, 4 * end + 2 * at);
    body.hasRefs = (word(Head.Flags) & Has.Refs) !== 0;
    this.hasRefs ||= body.hasRefs;
    for (let i = calls; i < signatures; i++) this.entryOf(m, m.bodies[named(word(i)) - first]);
    const start = this.allocate(m, word(Head.Size));
    const put = (at: int, n: int): void => {
      code[start + at] = n & 0xffff;
      code[start + at + 1] = n >>> 16;
    };
    for (let i = word(Head.Size) - 1; i >= 0; i--) code[start + i] = load16(made, 4 * end + 2 * i);
    for (let i = calls; i < signatures; i++) put(word(i), m.bodies[named(word(i)) - first].entry);
    for (let i = signatures; i < casts; i++) put(word(i), m.types[named(word(i))].id);
    for (let i = casts; i < end; i++) put(word(i), ref(m.types[heapOf(named(word(i)) | 0)].id, isNullable(named(word(i)) | 0)));
    for (let i: int = Head.End; i < calls; i += 2) {
      const share = word(Head.Size) / (16 * code[start + word(i) + 4] + 16);
      code[start + word(i) + 4] = Math.min(Math.ceil(CALLS * share), ROUNDS) & 0xffff;
      body.rounds.push(start + word(i), word(i + 1));
    }
    for (let i = calls; i < signatures && m.work.length > 0; i++) if (!body.callees.includes(named(word(i)))) body.callees.push(named(word(i)));
    [body.last, body.after, body.temporaries] = [start + word(Head.Last), start + word(Head.Size), word(Head.Temporaries)];
    [body.hasZero, body.callsBlindly] = [(word(Head.Flags) & Has.Zero) !== 0, (word(Head.Flags) & Has.BlindCalls) !== 0];
    return (body.plain = start);
  }

  entryOf(m: Module, body: Body): u32 {
    if (body.entry !== 0) return body.entry;
    if (body.isConstant) return (body.entry = this.code[this.translated(m, body)] === Op.Look ? body.plain + 3 : body.plain);
    body.entry = this.newGate(m);
    m.headed.push(body.index);
    this.writeHead(body);
    return body.entry;
  }

  plainEntryOf(m: Module, body: Body): u32 {
    return body.plain !== 0 ? body.plain : this.translated(m, body);
  }

  writeHead(body: Body): void {
    const op = body.number !== 0 ? Op.Native : body.plain === 0 ? Op.First : Op.Enter;
    const { link } = body.type, number = [body.index, body.index >>> 16];
    // An exception that comes out of a copy looks here for the link, even if the copy has been given up since.
    const passed = [Op.Relay, link, link, 0, 0, ...number, body.type.isBrief ? (link + 1) << 8 : 0];
    const head = [op, link, ...number, body.plain, body.plain >>> 16, CALLS, 0, ...passed];
    if (body.number !== 0) this.close(body.entry);
    for (let i = 0; i < head.length; i++) this.code[body.entry + i] = head[i] & 0xffff;
  }
}

let made: Machine | null = null;
export let canSuspend = false;

export function letSuspend(can: boolean): void {
  canSuspend = can;
}

function newMachine(): Machine {
  "use cold";
  expectTables(true);
  const it = new Machine();
  expectTables(false);
  return it;
}

export function machine(): Machine {
  return (made ??= newMachine());
}
