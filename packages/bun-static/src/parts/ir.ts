// The register code of every function, in shared memory. Any thread can read it, and so does static_tier/solver.

import { isConstructor } from "../open/lower";
import { lastUpTo } from "../origins";
import type { RegInstr } from "../ssa";
import { isUnary, type Flow } from "./flow";
import { HOLE, idOf, Link } from "./lower";

/** Flags of a function. The runtime calls one that IS_ROOT. */
export const [
  IS_ASYNC,
  IS_GENERATOR,
  IS_CLASS,
  IS_DERIVED,
  CONSTRUCTS,
  IS_SLOPPY,
  IS_SYSTEM,
  RUNS_ONCE,
  IS_ROOT,
  IS_PACKED,
  /** The lower of two bits. */
  READER,
] = Array.from({ length: 11 }, (_, n) => 1 << n);
/** How the "x" of an instruction is stored. */
const [SPECIAL, INTEGER, NUMBER, TEXT, LINK, FUNCTION, KEYS, CALL] = Array(8).keys();
const SPECIALS: unknown[] = [undefined, null, false, true, HOLE];
/** Flags of an instruction. */
const [SPREAD, HAS_TARGET, IS_COUNTED, IS_UNARY, IS_UPDATE] = [1, 2, 4, 8, 16];
/** The words in front of a part: the numbers of its functions and of its strings, and where their tables and the characters are. */
const HEADER = 5;

export interface IrInstr extends RegInstr {
  /** Its position among those of all blocks, by which facts.ts knows it. */
  index: number;
  isUnary: boolean;
}
export interface IrBlock {
  id: number;
  /** How often it has run. */
  heat: number;
  instrs: IrInstr[];
  succs: IrBlock[];
  preds: IrBlock[];
  handler: IrBlock | null;
}
/** As its Flow, with the same numbers. The "known" of a call only has an id, and "forget" has no "x". */
export interface IrFunction {
  id: number;
  name: string;
  flags: number;
  parent: number;
  captures: number;
  registers: number;
  /** Registers, or -1. */
  self: number;
  promise: number;
  constants: (IrInstr | undefined)[];
  blocks: IrBlock[];
}

let scratch = new Int32Array(1 << 18);
/** "heatOf" says where precision is worth the solver's time. */
export function encode(flows: Iterable<Flow>, heatOf: (flow: Flow) => ArrayLike<number> | undefined): Int32Array {
  const strings = new Map<string, number>();
  const text = (s: string) => strings.getOrInsert(s, strings.size);
  let [words, at] = [scratch, HEADER];
  function reserve(count: number) {
    if (at + count > words.length) ((scratch = new Int32Array(2 * (at + count))).set(words), (words = scratch));
  }
  function instruction(i: RegInstr, dst: number) {
    const { op, args, x } = i;
    let kind = SPECIAL;
    let value = 0;
    let flags = 0;
    if (typeof x === "string") ((kind = TEXT), (value = text(x)));
    else if (typeof x === "number")
      Object.is(x, x | 0)
        ? ((kind = INTEGER), (value = x))
        : ((kind = NUMBER), (value = text(x === 0 ? "-0" : `${x}`)));
    else if (x === undefined) value = 0;
    else if (typeof x !== "object" || !x) value = Math.max(SPECIALS.indexOf(x), 0);
    else if (x instanceof Link)
      x.name[0] === "f" ? ((kind = FUNCTION), (value = +x.name.slice(1))) : ((kind = LINK), (value = text(x.name)));
    else if (x.keys) ((kind = KEYS), (value = x.room ?? x.spare ?? x.keys.length));
    else {
      ((kind = CALL), (value = x.isCounted ? x.more : (x.known?.id ?? 0)));
      flags = (x.spread ? SPREAD : 0) | (x.hasTarget ? HAS_TARGET : 0) | (x.isCounted ? IS_COUNTED : 0);
    }
    if ((op === "binary" || op === "tonumber") && isUnary(i))
      flags = IS_UNARY | (i.node.type === "UpdateExpression" ? IS_UPDATE : 0);
    reserve(4 + 2 * args.length);
    words[at++] = kind | (flags << 3) | (text(op) << 8);
    words[at++] = dst;
    words[at++] = value;
    words[at++] = args.length;
    for (let n = 0; n < args.length; n++) words[at++] = args[n];
    if (kind === KEYS) for (const key of x.keys) words[at++] = typeof key === "string" ? text(key) : ~text(key[0]);
  }
  const put = (...all: number[]) => (reserve(all.length), all.forEach(word => (words[at++] = word)));

  const starts = Array.from(flows, flow => {
    const [{ lowering, blocks, constants, uses }, start, heat] = [flow, at, heatOf(flow)];
    const { fn } = lowering;
    const { node, classNode, parent } = fn;
    const traits = [
      node.async,
      node.generator,
      classNode,
      classNode?.superClass,
      isConstructor(fn),
      fn.isSloppy,
      lowering.part.isSystem,
      lowering.runsOnce(fn),
      !parent || node.module,
      lowering.struct,
      lowering.reader & 1,
      lowering.reader & 2,
    ];
    put(
      idOf(fn),
      text(fn.name),
      traits.reduce((bits, trait, n) => bits | (+!!trait << n), 0),
      parent ? idOf(parent) : 0,
    );
    put(
      lowering.captured.length,
      lowering.nextReg,
      lowering.self ?? -1,
      node.async ? lowering.promise : -1,
      0,
      blocks.length,
      0,
    );
    for (let r = 0; r < constants.length; r++)
      if (uses[r] && constants[r]) (instruction(constants[r]!, r), words[start + 8]++);
    for (const b of blocks) {
      reserve(4 + b.succs.length);
      words[at++] = heat ? Math.min(heat[b.id], 2 ** 31 - 1) : 0;
      words[at++] = b.handler?.id ?? -1;
      words[start + 10] += words[at++] = b.instrs.length;
      words[at++] = b.succs.length;
      for (const to of b.succs) words[at++] = to.id;
      for (const i of b.instrs) instruction(i, i.dst);
    }
    return start;
  }).sort((a, b) => words[a] - words[b]);

  reserve(2 * starts.length + strings.size + 1);
  words.set([starts.length, strings.size, at, at + 2 * starts.length]);
  for (const start of starts) words[at++] = words[start];
  for (const start of starts) words[at++] = start;
  let length = (words[at++] = 0);
  for (const s of strings.keys()) words[at++] = length += s.length;
  words[4] = at;
  const part = new Int32Array(new SharedArrayBuffer(4 * (at + Math.ceil(length / 2))));
  part.set(words.subarray(0, at));
  Buffer.from(part.buffer).write([...strings.keys()].join(""), 4 * at, "utf16le");
  return part;
}

class PartReader {
  ids: Int32Array;
  #strings = new Map<number, string>();
  #ops: string[] = [];
  #bytes?: Buffer;
  constructor(
    public words: Int32Array,
    /** The number of its first function in the program. */
    public first: number,
  ) {
    this.ids = idsOf(words);
  }
  #read = (n: number) => {
    const { words } = this;
    return (this.#bytes ??= Buffer.from(words.buffer, 4 * words[4])).toString(
      "utf16le",
      2 * words[words[3] + n],
      2 * words[words[3] + n + 1],
    );
  };
  forget() {
    if (this.#strings.size) this.#strings.clear();
  }
  text = (n: number) => this.#strings.get(n) ?? this.#strings.getOrInsertComputed(n, this.#read);
  decode(position: number): IrFunction {
    const [{ words, text }, ops] = [this, this.#ops];
    let at = words[words[2] + words[0] + position];
    function take(count: number) {
      if (count === 1) return [words[at++]];
      if (count === 2) return [words[at++], words[at++]];
      const list: number[] = [];
      while (list.length < count) list.push(words[at++]);
      return list;
    }
    function instruction(index: number): IrInstr {
      const head = words[at++];
      const dst = words[at++];
      let x: any = words[at++];
      const args = take(words[at++]);
      // A key is quicker to compare.
      const op = (ops[head >>> 8] ??= Object.keys({ [text(head >>> 8)]: 0 })[0]);
      const kind = head & 7;
      const flags = head >> 3;
      if (kind === SPECIAL) x = SPECIALS[x];
      else if (kind === TEXT) x = text(x);
      else if (kind === NUMBER) x = +text(x);
      else if (kind === LINK || kind === FUNCTION) x = new Link(kind === LINK ? text(x) : `f${x}`);
      else if (kind === KEYS)
        x = {
          keys: take(args.length - +(op === "fields")).map(n => (n < 0 ? [text(~n)] : text(n))),
          room: x,
          spare: x,
        };
      else if (kind === CALL) {
        const isCounted = !!(flags & IS_COUNTED);
        x = {
          spread: !!(flags & SPREAD),
          hasTarget: !!(flags & HAS_TARGET),
          isCounted,
          more: isCounted ? x : 0,
          known: x && !isCounted ? { id: x } : undefined,
        };
      }
      return {
        op,
        args,
        dst,
        x,
        index,
        isUnary: !!(flags & IS_UNARY),
        site: 0,
        node: undefined,
        fact: undefined,
        type: 0,
      };
    }
    const [id, name, flags, parent, captures, registers, self, promise, constantCount, blockCount] = take(11);
    const constants: IrFunction["constants"] = new Array(registers).fill(undefined);
    for (let n = 0; n < constantCount; n++) constants[words[at + 1]] = instruction(-1);
    const blocks: IrBlock[] = Array.from({ length: blockCount }, (_, id) => ({
      id,
      heat: 0,
      instrs: [],
      walk: 0,
      inShortLoop: false,
      isTight: false,
      isCounted: false,
      scan: undefined,
      succs: [],
      preds: [],
      handler: null,
    }));
    let index = 0;
    for (const b of blocks) {
      const [heat, handler, count, succs] = take(4);
      b.heat = heat;
      b.succs = take(succs).map(n => (blocks[n].preds.push(b), blocks[n]));
      if (handler >= 0) (b.handler = blocks[handler]).preds.push(b);
      while (b.instrs.length < count) b.instrs.push(instruction(index++));
    }
    return { id, name: text(name), flags, parent, captures, registers, self, promise, constants, blocks };
  }
}

let [readers, firstIds]: [PartReader[], Int32Array] = [[], new Int32Array(0)];
/** Of the functions of a part. */
export const idsOf = (part: Int32Array) => part.subarray(part[2], part[2] + part[0]);
/** In the order that numbers the functions. */
export const inOrder = (parts: Int32Array[]) => parts.filter(part => part[0]).sort((a, b) => a[a[2]] - b[b[2]]);
export function useParts(parts: Int32Array[]) {
  let count = 0;
  readers = inOrder(parts).map(part => new PartReader(part, (count += part[0]) - part[0]));
  firstIds = Int32Array.from(readers, ({ ids }) => ids[0]);
}
export const forgetTexts = () => readers.forEach(reader => reader.forget());
function locate(id: number): [PartReader, number] | undefined {
  const reader = readers[lastUpTo(firstIds, id)];
  const position = reader && lastUpTo(reader.ids, id);
  return reader?.ids[position] === id ? [reader, position] : undefined;
}
/** Of a function among all, or -1. */
export function numberOfFunction(id: number) {
  const found = locate(id);
  return found ? found[0].first + found[1] : -1;
}
/** Decodes it anew. */

export function functionOf(id: number): IrFunction | undefined {
  const found = locate(id);
  return found?.[0].decode(found[1]);
}
export function flagsOf(id: number) {
  const [{ words }, position] = locate(id)!;
  return words[words[words[2] + words[0] + position] + 2];
}
