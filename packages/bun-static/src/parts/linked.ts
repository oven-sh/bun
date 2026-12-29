// For BUN_STATIC_VERIFY. Walks each function as the back end has made it, side by side with the bytes that were linked.
// On every way they have to run the same instructions on the same constants, call the same code, and unwind to the same handler.
//
// That covers split.ts, leads.ts, island.ts, the notes and the fixups, whether or not the code ever runs. So it shares nothing with them.

import { RUNTIME } from "../runtime";
import { isSite } from "../words";

export interface Original {
  name: string;
  code: Uint8Array;
  /** For each call: its end, its callee or 0, its note, and its handler or 0. */
  fixups: Uint32Array;
  /** These two are offsets in the linked code. */
  entry: number;
  targetOf(callee: number): number;
  /** Of code that is unwound. The lowest bit of "calls" says which notes may throw. */
  saves?: Uint32Array;
  calls?: Uint32Array;
}
/** What "find_handler" of parts.h has. "base" is the address of the code. */
export interface Notes {
  bytes: Buffer;
  count: number;
  base: number;
}

interface Step {
  kind: "plain" | "nothing" | "jump" | "branch" | "call" | "stop" | "unknown";
  start: number;
  end: number;
  target: number;
  /** The lowest bit makes it the opposite. */
  condition: number;
  /** What it refers to, or -1. */
  constant: number;
  /** Of such an instruction, without the distance. */
  spelling: string;
}
function stepOf(kind: Step["kind"], start: number, end: number, target = -1, condition = 0): Step {
  return { kind, start, end, target, condition, constant: -1, spelling: "" };
}
/** What it writes, then what it reads. The others are registers. */
type Effect = number[];
const MEMORY = 32;

/** Of coverage.ts, after it has pushed x16: movz, movk, strb and a pop. */
const MARK_OF_ARM64 = /^.0..[ab].52.0..[89].72100[26]0039f00741f8/;
function readArm64(code: Buffer, at: number): Step {
  const word = code.readUInt32LE(at);
  const field = (from: number, bits: number) => (word << (32 - from - bits)) >> (32 - bits);
  const [top, end] = [word >>> 24, at + 4];
  if (word === 0xf81f0ff0 && MARK_OF_ARM64.test(code.toString("hex", at + 4, at + 20)))
    return stepOf("nothing", at, at + 20);
  if ((top & 0x7c) === 0x14) return stepOf(top & 0x80 ? "call" : "jump", at, end, at + 4 * field(0, 26));
  if (top === 0x54) return stepOf((word & 14) === 14 ? "jump" : "branch", at, end, at + 4 * field(5, 19), word & 15);
  if ((top & 0x7c) === 0x34) {
    const operands = (word & 31) + (top & 2 ? 32 * ((word >> 19) & 31) : 0);
    return stepOf("branch", at, end, at + 4 * field(5, top & 2 ? 14 : 19), 256 * operands + top);
  }
  if (word >>> 16 === 0xd63f) return stepOf("call", at, end);
  if (word >>> 16 === 0xd65f || top === 0xd4 || !top) return stepOf("stop", at, end);
  if ((top & 0xfe) === 0xd6 || (top & 0x9f) === 0x90) return stepOf("unknown", at, end);
  if (word === 0xd503201f || (word >>> 13 === 0x29400 && (word & 31) === 31)) return stepOf("nothing", at, end);
  const step = stepOf("plain", at, end);
  if ((top & 0x3b) === 0x18) [step.constant, step.spelling] = [at + 4 * field(5, 19), "ldr " + (word & 0xff00001f)];
  else if ((top & 0x9f) === 0x10)
    [step.constant, step.spelling] = [at + 4 * field(5, 19) + ((top >> 5) & 3), "adr " + (word & 31)];
  return step;
}
/** What the next instruction adds to the address of a constant. */
function pagesAfter(code: Buffer, { spelling, start, end }: Step) {
  const [register, next] = [code[start] & 31, spelling.startsWith("adr ") ? code.readUInt32LE(end) : 0];
  return next >>> 22 === 0x245 && (next & 1023) === 33 * register ? ((next >> 10) & 4095) << 12 : 0;
}
function effectOnArm64(code: Buffer, { kind, start }: Step): Effect | undefined {
  const word = code.readUInt32LE(start);
  const [d, n, m, group] = [word & 31, (word >> 5) & 31, (word >> 16) & 31, (word >> 23) & 0xff];
  if (kind === "call") return [30, 29, 31];
  if (group === 0x25 || group === 0xa5) return [d];
  if (group === 0xe5) return [d, d];
  if (group === 0x22 || group === 0xa2) return [d, n];
  if (group === 0x64) return n === 31 ? [d] : [d, n];
  if (group === 0x54) return [d, ...[n, m].filter(register => register !== 31)];
  if ((group & 0x7f) === 0x72 || ((group & 0x7f) === 0x70 && !(word & 0x200c00)))
    return word & (1 << 22) ? [d, n, MEMORY] : [MEMORY, d, n, MEMORY];
}

// By opcode, the size of the immediate: a digit, or a letter from "a" on if a ModRM byte comes first.
const ONE_BYTE =
  "aaaa14..aaaa14..".repeat(4) +
  "................0000000000000000...a....4e1b....1111111111111111" +
  "be.baaaaaaaa.a..0000000000..............14......1111111144444444" +
  "bb.0..be.0..0...aaaa..0.................44.1..........aa......aa";
function readX64(code: Buffer, start: number): Step {
  let [at, width, escape] = [start, 4, 0];
  for (; (code[at] | 1) === 0x67 || (code[at] | 1) === 0xf3 || code[at] === 0x2e; at++)
    if (code[at] === 0x66) width = 2;
  const rex = (code[at] & 0xf0) === 0x40 ? code[at++] : 0;
  if (code[at] === 0xc5) ((escape = 1), (at += 2));
  else if (code[at] === 0xc4) ((escape = code[at + 1] & 3), (at += 3));
  else if (code[at] === 0x0f) escape = (code[++at] | 2) === 0x3a ? 2 + ((code[at++] >> 1) & 1) : 1;
  const op = code[at++];
  let form = [ONE_BYTE[op], "a", "a", "b"][escape];
  if (escape === 1 && (op >> 2 === 0x1c || op === 0xba || (op >= 0xc2 && op <= 0xc6))) form = "b";
  if (escape === 1 && (op >> 4 === 8 || op === 0x0b)) form = op === 0x0b ? "0" : "4";
  if (!form || form === ".") return stepOf("unknown", start, at);
  let [size, relative, register] = [form < "a" ? +form : form.charCodeAt(0) - 97, 0, -1];
  if (form >= "a") {
    const modrm = code[at++];
    register = (modrm >> 3) & 7;
    if ((modrm & 0xc7) === 5) ((relative = at), (at += 4));
    else if (modrm < 0xc0 && (modrm & 7) === 4) at += modrm < 0x40 && (code[at] & 7) === 5 ? 5 : 1;
    at += [0, 1, 4, 0][modrm >> 6];
    if (!escape && (op | 1) === 0xf7 && !register) size = op & 1 ? 4 : 1;
  }
  if (size === 4) size = rex & 8 ? (!escape && op >> 3 === 0x17 ? 8 : 4) : width;
  const [end, whole] = [at + size, 256 * escape + op];
  if (end > code.length) return stepOf("unknown", start, end);
  if (whole >> 4 === 7 || whole >> 4 === 0x18)
    return stepOf("branch", start, end, end + code.readIntLE(at, size), op & 15);
  if (whole === 0xe8 || whole === 0xe9 || whole === 0xeb)
    return stepOf(op === 0xe8 ? "call" : "jump", start, end, end + code.readIntLE(at, size));
  if (whole === 0xff && register >= 2 && register < 6) return stepOf(register === 2 ? "call" : "unknown", start, end);
  if (whole === 0xc3 || whole === 0xcc || whole === 0xd6 || whole === 0x10b) return stepOf("stop", start, end);
  // A mark of coverage.ts.
  const stored =
    whole === 0xc6 && end === start + 8 && code.readUInt16LE(start + 1) === 0x2504 ? code.readUInt32LE(start + 3) : 0;
  if (stored >= RUNTIME.COVERAGE && stored < RUNTIME.CARDS) return stepOf("nothing", start, end);
  if (whole === 0x11f || (whole === 0x90 && !rex)) return stepOf("nothing", start, end);
  const step = stepOf("plain", start, end);
  const hex = (from: number, to: number) => code.toString("hex", from, to);
  const constant = relative && end + code.readInt32LE(relative);
  if (size === 8) step.spelling = "mov " + ((op & 7) + 8 * (rex & 1)) + " " + hex(at, end);
  else if (relative && whole === 0x8b && rex & 8)
    step.spelling = "mov " + (register + 2 * (rex & 4)) + " " + hex(constant, constant + 8);
  else if (relative) [step.constant, step.spelling] = [constant, hex(start, relative) + hex(relative + 4, end)];
  return step;
}
function effectOnX64(code: Buffer, { kind, start }: Step): Effect | undefined {
  if (kind === "call") return [4, 4, 5];
  const rex = (code[start] & 0xf0) === 0x40 ? code[start++] : 0;
  const [op, modrm] = code.subarray(start);
  const [r, m] = [((modrm >> 3) & 7) + 2 * (rex & 4), (modrm & 7) + 8 * (rex & 1)];
  if (op >> 3 === 0x17) return [(op & 7) + 8 * (rex & 1)];
  if (modrm >= 0xc0) return op === 0x89 ? [m, r] : op === 0x31 ? [m, m, r] : undefined;
  if ((modrm & 7) === 4 || (modrm & 0xc7) === 5) return;
  if (op === 0x8b || op === 0x8d) return op === 0x8b ? [r, m, MEMORY] : [r, m];
  if (op === 0x89 || op === 0xc7) return op === 0x89 ? [MEMORY, m, r, MEMORY] : [MEMORY, m, MEMORY];
}
/** For each condition of x64, a bit for each of the 32 states of the flags in which it holds. */
const HOLDS = Array.from({ length: 16 }, (_, condition) => {
  let states = 0;
  for (let flags = 0; flags < 32; flags++) {
    const [o, c, z, s, p] = [0, 1, 2, 3, 4].map(bit => (flags >> bit) & 1);
    states |= ([o, c, z, c | z, s, p, s ^ o, z | (s ^ o)][condition >> 1] ^ (condition & 1)) << flags;
  }
  return states;
});
/** A shift sets the flags for zero, sign and parity as a test of its result would, and not the other two. */
function isSpareTest(code: Buffer, shift: Step | undefined, test: Step) {
  if (!shift || shift.end !== test.start || test.end !== shift.start + 7) return false;
  const [rex, op, modrm, count, ...rest] = code.subarray(shift.start, test.end);
  if ((rex | 1) !== 0x49 || op !== 0xc1 || modrm >> 3 !== 0x1d || !(count % 64)) return false;
  if (rest.join() !== [0x48 + 5 * (rex & 1), 0x85, 0xc0 + 9 * (modrm & 7)].join()) return false;
  const ahead = new Set([test.end]);
  for (const at of ahead) {
    const { kind, end, target, condition } = readX64(code, at);
    const [first, second] = code.subarray(at + +(code[at] >> 4 === 4));
    const selects = first === 0x0f && (second >> 4 === 4 || second >> 4 === 9);
    if (first >> 4 === 1 || ((kind === "branch" || selects) && ![2, 4, 5].includes(((condition || second) & 15) >> 1)))
      return false;
    if (kind === "branch" || kind === "jump") ahead.add(target);
    if (kind === "branch" || kind === "nothing" || selects || first >> 3 === 0x11 || first >> 4 === 0xb) ahead.add(end);
  }
  return true;
}

function noteAt({ bytes, count, base }: Notes, returns: number) {
  let [low, high] = [0, count];
  while (low < high) {
    const middle = (low + high) >> 1;
    bytes.readUInt32LE(4 * middle) < base + returns ? (low = middle + 1) : (high = middle);
  }
  const start = bytes.readUInt32LE(4 * --low) - base;
  let at = bytes.readUInt32LE(4 * (count + low));
  const next = (): number => (bytes[at] < 128 ? bytes[at++] : bytes.readUInt8(at++) - 128 + 128 * next());
  const name = next();
  at += (name >> 1) << (name & 1);
  const saves = Array.from({ length: 2 * next() }, next).join();
  const [ends, handlers] = [[] as number[], [] as number[]];
  for (let word, end = start; (word = next());) {
    (ends.push((end += word >> 1)), handlers.push(word & 1 ? start + next() : 0));
  }
  return { start, end: low + 1 < count ? bytes.readUInt32LE(4 * low + 4) - base : Infinity, saves, ends, handlers };
}

/** Throws at the first difference. Returns how much of each kind it has met. */
export function checkLinked(linked: Buffer, functions: Iterable<Original>, notes?: Notes) {
  const isX64 = process.arch === "x64";
  const [read, effectOf] = isX64 ? [readX64, effectOnX64] : [readArm64, effectOnArm64];
  const met = { functions: 0, rewritten: 0, instructions: 0, handlers: 0, leads: 0, detours: 0, constants: 0 };
  const stepAt = (code: Buffer, at: number) =>
    at < 0 || at >= code.length ? stepOf("unknown", at, at) : read(code, at);
  /** The next instruction that does something, or the goal. That is a jump if there is none. "flags" is as in HOLDS. */
  function settle(code: Buffer, at: number, goal = NaN, flags = -1) {
    for (let jumps = 0; ;) {
      const step = stepAt(code, at);
      if (at === goal) return step;
      if (step.kind !== "nothing" && ++jumps > 2000) return stepOf("jump", at, at);
      const taken = step.kind === "branch" && flags !== -1 ? flags & HOLDS[step.condition] : undefined;
      if (step.kind === "nothing" || taken === 0) at = step.end;
      else if (step.kind === "jump" || taken === flags) at = step.target;
      else return step;
    }
  }
  let note: ReturnType<typeof noteAt> | undefined;

  function check(f: Original, mayBeCopy: boolean) {
    const [whole, { fixups }] = [Buffer.from(f.code.buffer, f.code.byteOffset, f.code.length), f];
    // On ARM64, a way that cannot be taken has no trap, and may run off the end.
    let length = whole.length;
    for (let at = 0, step; !isX64 && at < length; at += 4)
      if (!whole.readInt32LE(at)) length = at;
      else if ((step = read(whole, at)).constant >= 0)
        length = Math.min(length, step.constant + pagesAfter(whole, step));
    const code = whole.subarray(0, length);
    const [calls, seen] = [new Map<number, number>(), new Set<number>()];
    for (let at = 0; at < fixups.length; at += 4) if (!isSite(fixups[at + 2])) calls.set(fixups[at], at);
    let [from, to] = [0, f.entry];
    const pending: [Step, Step][] = [];
    const follow = (a: number, b: number, flags = -1) =>
      pending.push([settle(code, a, NaN, flags), settle(linked, b, NaN, flags)]);
    function expect(holds: unknown, what: string): asserts holds {
      if (holds) return;
      const around = (bytes: Buffer, at: number) =>
        at.toString(16) + ": " + bytes.toString("hex", at - 16, at) + " " + bytes.toString("hex", at, at + 24);
      throw new Error(["The linked code has " + what, f.name, around(code, from), around(linked, to)].join("\n  "));
    }
    /** Returns the handler in the linked code. */
    function unwind(call: number, returns: number) {
      if (!(f.calls?.[fixups[call + 2]]! & 1)) return (expect(!fixups[call + 3], "a handler without a note"), 0);
      if (!note || returns <= note.start || returns > note.end) note = noteAt(notes!, returns);
      const handler = note.handlers[note.ends.findIndex(end => end >= returns)] ?? 0;
      expect(!handler === !fixups[call + 3], handler ? "a handler too many" : "lost a handler");
      expect(note.saves === f.saves!.join(), "other saved registers");
      return ((met.handlers += +!!handler), handler);
    }
    /** What the registers and the memory hold as the callee starts, and the call. */
    function runToCall(bytes: Buffer, step: Step, callee?: number) {
      const state: string[] = [];
      for (let steps = 0, call: Step | undefined; ; steps++) {
        const effect = effectOf(bytes, step);
        expect(
          effect && steps < 32 && !(call && step.kind === "call"),
          call ? "another callee" : "another instruction",
        );
        const spelling = step.kind === "call" ? "call" : bytes.toString("hex", step.start, step.end);
        state[effect[0]] = String(Bun.hash(spelling + effect.slice(1).map(place => state[place])));
        if (step.kind === "call") call = step;
        step = settle(bytes, step === call ? step.target : step.end, call && callee);
        if (call && (callee === undefined || step.start === callee)) return [state.join(), call] as const;
      }
    }
    const calleeAt = (end: number) => calls.has(end) && fixups[calls.get(end)! + 1];
    function arrives(target: number, callee: number) {
      met.detours += +(target !== f.targetOf(callee));
      expect(settle(linked, target, f.targetOf(callee)).start === f.targetOf(callee), "another callee");
    }

    // One that was only copied may also jump through a table.
    const copy = Buffer.from(linked.subarray(f.entry, f.entry + whole.length));
    const callBefore = (end: number) => stepAt(linked, f.entry + end - (isX64 ? 5 : 4));
    for (const end of calls.keys())
      if (calleeAt(end) && callBefore(end).kind === "call") whole.copy(copy, end - 4, end - 4, end);
    if (mayBeCopy && copy.equals(whole)) {
      for (const [end, call] of calls) {
        [from, to] = [end, f.entry + end];
        if (calleeAt(end)) arrives(callBefore(end).target, fixups[call + 1]);
        const handler = unwind(call, to);
        if (handler && handler !== f.entry + fixups[call + 3]) follow(fixups[call + 3], handler);
      }
    } else (met.rewritten++, follow(0, f.entry));

    for (let pair; (pair = pending.pop());)
      for (let [a, b] = pair, last: Step | undefined; ; met.instructions++) {
        [from, to] = [a.start, b.start];
        if (from >= length && !isX64) break;
        if (from !== last?.end && seen.size === seen.add(from * 2 ** 28 + to).size) break;
        expect(a.kind !== "unknown", "an instruction that cannot be moved");
        if (a.kind === "jump" || a.kind === "branch") {
          expect(a.kind === b.kind && (a.condition ^ b.condition) < 2, "another branch");
          if (a.kind === "jump") break;
          const ways = a.condition === b.condition ? [b.target, b.end] : [b.end, b.target];
          [a.target, a.end].forEach((way, n) => follow(way, ways[n], isX64 ? HOLDS[a.condition ^ n] : -1));
          break;
        }
        let isSame = a.kind === b.kind && a.spelling === b.spelling;
        if (a.kind === "call" && calleeAt(a.end)) isSame && arrives(b.target, +calleeAt(a.end));
        else for (let n = a.spelling ? 0 : a.end - from; n--;) isSame &&= code[from + n] === linked[to + n];
        if (!isSame && isX64 && isSpareTest(code, last, a)) {
          [last, a] = [a, settle(code, a.end)];
          continue;
        }
        if (!isSame) {
          const [before, call] = runToCall(code, a);
          expect(calleeAt(call.end), "another instruction");
          const [after, other] = runToCall(linked, b, f.targetOf(+calleeAt(call.end)));
          expect(before === after, "other moves in front of a call");
          (([a, b] = [call, other]), met.leads++);
        }
        if (a.constant >= 0) {
          const [was, is] = [a.constant + pagesAfter(whole, a), b.constant + pagesAfter(whole, a)];
          const bytes = whole.subarray(was, was + 256);
          expect(bytes.length && bytes.equals(linked.subarray(is, is + bytes.length)), "another constant");
          (expect((a.constant - b.constant) % 16 === 0, "a constant that is not aligned"), met.constants++);
        }
        if (a.kind === "stop") break;
        const call = a.kind === "call" ? calls.get(a.end) : undefined;
        const handler = call !== undefined && unwind(call, b.end);
        if (handler) follow(fixups[call + 3], handler);
        [last, a, b] = [a, settle(code, a.end), settle(linked, b.end)];
      }
  }
  for (const f of functions)
    try {
      (met.functions++, check(f, true));
    } catch {
      // What follows a function may happen to look like its dead end, which was dropped.
      check(f, false);
    }
  return met;
}

/** Of what "--assemble --unlinked" gives for inferred code. */
export function* originalsOf(unlinked: Uint8Array, names: string[], starts: number[], base: number) {
  const words = new Uint32Array(new Uint8Array(unlinked).buffer);
  for (let at = 0, n = 0; at < words.length; n++) {
    const [size, packed, saves, count] = words.subarray(at, (at += 4));
    const fixups = words.subarray((at += 2 * saves), (at += 4 * count));
    const code = new Uint8Array(words.buffer, 4 * at, size);
    yield {
      name: names[n],
      code,
      fixups,
      entry: starts[n] - base,
      targetOf: (callee: number) => starts[callee - 1] - base,
    };
    at += Math.ceil(size / 4) + (packed >>> 8);
  }
}
