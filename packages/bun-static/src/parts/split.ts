// Cuts a function's machine code into pieces, so that the blocks which few runs need are not on the pages of those which all need.

import { RUNTIME } from "../runtime";
import { moveRows } from "../stale";
import { isSite } from "../words";
import { ARM64 } from "./arm64";
import { CALLEE, END, FIXUP, HANDLER, NOTE, type Piece } from "./assemble";
import { IS_ENTERED, IS_KNOWN, positionOfMark, type FunctionCoverage } from "./coverage";
import { BUILT, FRINGE, NOT_TAKEN, SELDOM, SPARE, UNUSED } from "./groups";
import type { Leads } from "./leads";
import { ALWAYS, type Instruction, type Machine } from "./machine";
import { X64 } from "./x64";

/** A callee from this on is a piece of the same function, and the last four bytes of the jump are the offset in that. */
export const FIRST_PIECE = 2 ** 31;
export const MACHINE = process.arch === "x64" ? X64 : ARM64;
/** Fewer bytes are not worth the jumps. Those that no run has needed may also cost another input a page. */
const [MIN_MOVED, MIN_UNUSED] = [48, 96];
/** What is left of those goes to a spare piece: so many bytes in a row, if the function has so many of them. */
const [MIN_SPARE, MIN_SPARED] = [8, 32];

/** A way of this weight gets its own copy of so many bytes. */
const [MIN_COPYING, MAX_TAIL] = [24, 20];

const sizeOf = (i: Instruction) => (i.weight === undefined ? (i.bytes?.length ?? i.end - i.start) : 0);
const needsConstant = (i: Instruction) => !!i.constant && !i.bytes;
interface Block {
  /** Without its jump. */
  instructions: Instruction[];
  branch?: { condition: number; to: Block };
  next?: Block;
  handlers: Block[];
  weight?: number;
  isCold?: boolean;
  /** Undefined unless the coverage has seen its function run. */
  hasRun?: boolean;
  size: number;
  group: number;
  piece: number;
  offset: number;
  /** For `inferGroups`. */
  before: number;
  after: number;
}

const isPlain = (i: Instruction) =>
  i.weight === undefined && i.target === undefined && i.constant === undefined && !i.stops && !i.bytes;
function isPadding(code: Buffer, from: number, to: number) {
  while (from < to && !code[from]) from++;
  return from === to;
}
/** The constants follow the instructions. */
function blocksOf(code: Buffer, fixups: Uint32Array, machine: Machine) {
  const [unusual, starts] = [[] as Instruction[], [0]];
  const isBoundary = new Uint8Array(code.length + 1);
  let [length, constants] = [0, code.length];
  for (isBoundary[0] = 1; constants - length >= 16 || !isPadding(code, length, constants); isBoundary[length] = 1) {
    let end = machine.skip(code, length);
    if (!end) {
      const i = machine.decode(code, length);
      if (!i) return;
      if (!isPlain(i)) unusual.push(i);
      if (i.constant !== undefined) constants = Math.min(constants, i.constant);
      if (i.target !== undefined) starts.push(i.target);
      end = i.end;
    }
    if ((length = end) > constants) return;
  }
  for (let call = 0; call < fixups.length; call += FIXUP) {
    if (!isBoundary[fixups[call + END]] || (call && fixups[call + END] <= fixups[call - FIXUP + END])) return;
    if (fixups[call + HANDLER]) starts.push(fixups[call + HANDLER]);
  }
  for (const start of starts) if (!isBoundary[start] || start === length) return;
  for (const i of unusual) if ((i.stops || i.target !== undefined) && i.end < length) starts.push(i.end);

  const [blocks, blockAt] = [[] as Block[], new Map<number, Block>()];
  for (const offset of starts.sort((a, b) => a - b)) {
    if (blocks.length && blocks[blocks.length - 1].offset === offset) continue;
    const b: Block = {
      instructions: [],
      branch: undefined,
      next: undefined,
      handlers: [],
      weight: undefined,
      isCold: false,
      hasRun: undefined,
      size: 0,
      group: -1,
      piece: 0,
      offset,
      before: 0,
      after: 0,
    };
    (blocks.push(b), blockAt.set(offset, b));
  }
  for (let n = 0, at = 0, call = 0, next = 0; n < blocks.length; n++) {
    const b = blocks[n];
    if (n + 1 < blocks.length) b.next = blocks[n + 1];
    for (const end = b.next?.offset ?? length; at < end;) {
      const returns = call < fixups.length ? fixups[call + END] : length + 1;
      // Those that are only copied count as one, up to a call.
      const to = Math.min(end, returns, next < unusual.length ? unusual[next].start : end);
      const i: Instruction =
        to > at ? { start: at, end: to, bytes: undefined, call: undefined, lead: undefined } : unusual[next++];
      if ((at = i.end) === returns) {
        if (fixups[call + HANDLER]) b.handlers.push(blockAt.get(fixups[call + HANDLER])!);
        ((i.call = call), (call += FIXUP));
      }
      b.size += sizeOf(i);
      if (i.stops) b.next = blockAt.get(i.target!);
      else if (i.target !== undefined) b.branch = { condition: i.condition!, to: blockAt.get(i.target)! };
      if (i.weight !== undefined) b.weight = Math.min(b.weight ?? Infinity, i.weight);
      // A block with instructions is taken to have a size.
      else if (i.target === undefined && sizeOf(i)) b.instructions.push(i);
    }
  }
  return { blocks, blockAt, isBoundary, constants: constants & -16, skipped: constants & 15 };
}

/** Makes the blocks set their marks, or reads those. Returns whether the function is known not to have run. */
function cover(blocks: Block[], coverage: FunctionCoverage, machine: Machine, group: number) {
  const numbers = new Map<Block | undefined, number>(blocks.map((b, n) => [b, n + 1]));
  let hash = 0;
  for (const { next, branch } of blocks)
    for (const to of [next, branch?.to]) hash = Math.imul(hash + (numbers.get(to) ?? 0), 0x01000193) ^ (hash >>> 15);
  const [{ marks, records, tally }, count] = [coverage, group === UNUSED ? 1 : blocks.length];
  const at = (block: number) => positionOfMark(coverage, hash, block);
  if (records) {
    marks[at(IS_KNOWN)] = 2;
    for (let n = IS_ENTERED; n < count; n++) {
      const bytes = machine.marking(RUNTIME.COVERAGE + at(n));
      blocks[Math.max(n, 0)].instructions.unshift({ start: -1, end: -1, bytes });
    }
    return false;
  }
  if (tally && group < BUILT) Atomics.add(tally, marks[at(IS_KNOWN)] ? 1 : 0, 1);
  if (!marks[at(IS_KNOWN)]) return false;
  if (!(marks[at(IS_ENTERED)] & marks[at(0)] & 1)) return true;
  for (let n = 0; n < count; n++) blocks[n].hasRun = !!(marks[at(n)] & 1);
  return false;
}

/** The rest of the function, if that is straight and not much longer than a jump to it. */
function tailFrom(first: Block) {
  const tail = { instructions: [] as Instruction[], size: 0 };
  for (let [b, steps] = [first as Block | undefined, 0]; b; b = b.next) {
    if (b.branch || b.handlers.length || ++steps > 4 || (tail.size += b.size) > MAX_TAIL) return;
    tail.instructions.push(...b.instructions);
  }
  return tail;
}

/** Follows the likely ways from the entry, then from the heaviest way that is left. Leaves out the blocks that only jump. */
function inOrder(blocks: Block[]) {
  const weightOf = (b: Block | undefined, depth = 0): number =>
    !b || depth > 3
      ? Infinity
      : (b.weight ?? Math.max(weightOf(b.next, depth + 1), b.branch ? weightOf(b.branch.to, depth + 1) : 0));
  const corrected = (b?: Block) => (b?.hasRun === false ? 0 : Math.max(weightOf(b), +!!b?.hasRun));
  const weights = new Map(blocks.map(b => [b, b.branch && [corrected(b.next), corrected(b.branch.to)]]));
  const past = (b: Block, depth = 0): Block =>
    b.instructions.length || b.branch || !b.next || depth > 8 ? b : past(b.next, depth + 1);
  const placed = new Set<Block>();
  /** By weight. */
  const waiting: Block[][] = [];
  waiting[(blocks[0].weight ??= 1)] = [blocks[0]];
  for (let weight = blocks[0].weight; weight >= 0;) {
    let b = waiting[weight]?.shift();
    if (!b) weight--;
    const own = weight;
    while (b && !placed.has(b)) {
      placed.add(b);
      b.isCold = !own;
      (waiting[0] ??= []).push(...b.handlers);
      b.next &&= past(b.next);
      if (!b.branch) {
        const tail = own >= MIN_COPYING && placed.has(b.next!) && tailFrom(b.next!);
        if (tail)
          Object.assign(b, {
            instructions: b.instructions.concat(tail.instructions),
            size: b.size + tail.size,
            next: undefined,
          });
        b = b.next;
        continue;
      }
      const [ways, [first, second]] = [[b.next!, (b.branch.to = past(b.branch.to))], weights.get(b)!];
      const side = +(first >= second);
      const least = Math.min(first, second) < 255 ? Math.min(first, second) : own;
      (waiting[least] ??= []).push(ways[side]);
      weight = Math.max(weight, least);
      b = placed.has(ways[1 - side]) && least ? ways[side] : ways[1 - side];
    }
  }
  return [...placed];
}

/** One without a call is needed by no more runs than what leads to it, or than what it leads to. */
function inferGroups(blocks: Block[]) {
  for (const b of blocks) {
    b.before = b.group < 0 ? UNUSED : b.group;
    b.after = b.group < 0 && !b.next ? 0 : b.before;
  }
  let changed = true;
  function lead(from: Block, to?: Block) {
    if (to && to.group < 0 && from.before < to.before) ((to.before = from.before), (changed = true));
  }
  while (changed) {
    changed = false;
    for (const b of blocks) {
      (lead(b, b.next), lead(b, b.branch?.to));
      for (const to of b.handlers) lead(b, to);
    }
    for (const b of blocks.toReversed()) {
      const after = Math.min(b.next?.after ?? UNUSED, b.branch?.to.after ?? UNUSED);
      if (b.group < 0 && after < b.after) ((b.after = after), (changed = true));
    }
  }
  for (const b of blocks) b.group = Math.max(b.before, b.after);
}

interface Jump {
  condition: number;
  to: Block;
  size: number;
  end: number;
  via?: Jump;
}
/** A check that fails takes a short jump to a later one, which has the same target and is then taken too. */
function chain(steps: { b: Block; jumps: Jump[] }[], machine: Machine) {
  const later = new Map<Block, Jump[]>();
  for (const { b, jumps } of steps.toReversed())
    for (const jump of b.isCold ? [] : jumps) {
      const shortest = machine.sizeOfJump(jump.condition, 0);
      if (!jump.to.isCold || jump.size === shortest || jump.condition === ALWAYS) continue;
      const near =
        later
          .get(jump.to)
          ?.filter(({ end, size }) => machine.sizeOfJump(jump.condition, end - size - jump.end) === shortest) ?? [];
      if ((jump.via = near.find(other => machine.implies!(jump.condition, other.condition))))
        ((jump.end -= jump.size - shortest), (jump.size = shortest));
      later.set(jump.to, [...near, jump]);
    }
}
/** Gives each block its piece, and returns the groups of those. "runs" has how many runs have needed each group. */
function piecesOf(blocks: Block[], first: number, groupOf: (call: number) => number, runs: Uint8Array) {
  const isRarer = (group: number, than: number) => runs[group] < 0.75 * runs[than];
  function findGroups(read: (group: number) => number) {
    for (const b of blocks) {
      b.group = -1;
      for (const { call } of b.instructions)
        if (call !== undefined && groupOf(call) >= 0) b.group = Math.min(b.group >>> 0, read(groupOf(call) % SELDOM));
      if (b.hasRun && b.group >= BUILT) b.group = -1;
    }
    blocks[0].group = first;
    inferGroups(blocks);
    for (const b of blocks) if (b.hasRun && b.group >= BUILT) b.group = b.before < BUILT ? b.before : first;
  }
  findGroups(group => group % NOT_TAKEN);

  const groups: number[] = [];
  function assign(range: Block[], group: number) {
    if (!groups.includes(group)) groups.push(group);
    for (const b of range) b.piece = groups.indexOf(group);
    for (let from = 0, to; from < range.length; from = to + 1) {
      let [size, best] = [0, UNUSED];
      for (to = from; to < range.length && isRarer(range[to].group, group); to++)
        [size, best] = [size + range[to].size, Math.min(best, range[to].group)];
      if (size >= (best === UNUSED ? MIN_UNUSED : MIN_MOVED)) assign(range.slice(from, to), best);
    }
  }
  assign(blocks, first);
  findGroups(group => Math.min(group, UNUSED));
  const isSpare = (b?: Block) => !!b && (b.group >= BUILT || b.hasRun === false) && groups[b.piece] < BUILT;
  const spare: Block[] = [];
  let spared = 0;
  for (let from = 0, to; from < blocks.length; from = to + 1) {
    let size = 0;
    for (to = from; isSpare(blocks[to]); to++) size += blocks[to].size;
    if (size >= MIN_SPARE) for (spared += size; from < to;) spare.push(blocks[from++]);
  }
  if (spared >= MIN_SPARED) {
    for (const b of spare) b.piece = groups.length;
    const before = [...groups.splice(0), SPARE];
    for (const b of blocks) {
      if (!groups.includes(before[b.piece])) groups.push(before[b.piece]);
      b.piece = groups.indexOf(before[b.piece]);
    }
  }
  return groups;
}
/** Likewise for code that only has weights. */
function piecesByWeight(blocks: Block[], first: number) {
  // The entry is cold if the back end has found that it leads to a way which the profile has not seen.
  const spare = blocks.filter((b, n) => n && !(b.hasRun ?? !b.isCold));
  if (spare.reduce((sum, b) => sum + b.size, 0) < MIN_UNUSED) return [first];
  for (const b of spare) b.piece = 1;
  return [first, SPARE];
}
export function split(
  whole: Piece,
  groupOf: (note: number) => number,
  runs: Uint8Array | undefined,
  machine = MACHINE,
  leads?: Leads,
  coverage?: FunctionCoverage,
): Piece[] {
  const code = Buffer.from(whole.code.buffer, whole.code.byteOffset, whole.code.length);
  const calls = whole.fixups;
  const found = blocksOf(code, calls, machine);
  if (!found) return [whole];
  // A site is listed like a call, but does not tell when it runs.
  const groupAt = (call: number) => (isSite(calls[call + NOTE]) ? -1 : groupOf(calls[call + NOTE]));
  let { blocks } = found;
  for (const b of leads ? blocks : [])
    for (const i of b.instructions) {
      const callee = i.call !== undefined && groupAt(i.call) & SELDOM && calls[i.call + CALLEE];
      if (!callee) continue;
      b.size -= leads!.take(code, found.isBoundary, i, callee);
      if (!runs) b.isCold = true;
    }
  const isIdle = coverage && cover(blocks, coverage, machine, whole.group);
  const first = blocks[0].hasRun ? Math.min(whole.group, FRINGE) : whole.group;
  let groups = [first];
  if (whole.group !== UNUSED) {
    blocks = inOrder(blocks);
    groups = runs ? piecesOf(blocks, first, groupAt, runs) : piecesByWeight(blocks, first);
  }

  const plans = groups.map((_, piece) => {
    const own = groups.length > 1 ? blocks.filter(b => b.piece === piece) : blocks;
    // A note can only name a handler in its piece, and none at its start. A block that only jumps may take no room.
    const pads = new Map<Block, Block>();
    const leading = own.slice(0, own.findIndex(b => b.instructions.length) + 1);
    const padFor = (to: Block) => pads.getOrInsert(to, { ...to, instructions: [], branch: undefined, next: to, piece });
    for (const b of own) for (const to of b.handlers) if (to.piece !== piece || leading.includes(to)) padFor(to);
    if (!machine.branchesFar)
      own.forEach((b, n) => {
        if (b.branch && b.branch.to.piece !== piece) b.branch.to = padFor(b.branch.to);
        else if (b.branch && b.branch.to === own[n + 1] && b.next && b.next.piece !== piece) b.next = padFor(b.next);
      });
    const all = pads.size ? [...own, ...pads.values()] : own;
    const jump = (condition: number, to: Block): Jump => ({
      condition,
      to,
      size: machine.sizeOfJump(condition, 0),
      end: 0,
      via: undefined,
    });
    const steps = all.map((b, n) => {
      const { branch, next } = b;
      if (branch && next && branch.to === own[n + 1])
        return { b, jumps: [jump(machine.invert(branch.condition), next)] };
      const jumps = branch ? [jump(branch.condition, branch.to)] : [];
      if (next && next !== all[n + 1]) jumps.push(jump(ALWAYS, next));
      return { b, jumps };
    });
    for (const b of all) b.size = b.instructions.reduce((size, i) => size + sizeOf(i), 0);
    for (let isChained = !machine.implies || (!!runs && whole.group === UNUSED); ;) {
      let size = 0;
      for (const { b, jumps } of steps) {
        b.offset = size;
        size += b.size;
        for (const jump of jumps) jump.end = size += jump.size;
      }
      let fits = true;
      for (const { jumps } of steps)
        for (const jump of jumps) {
          const needed = machine.sizeOfJump(
            jump.condition,
            jump.to.piece === piece ? jump.to.offset - jump.end : Infinity,
          );
          if (needed > jump.size && !jump.via) [jump.size, fits] = [needed, false];
        }
      if (fits && isChained) return { steps, pads, size };
      if (fits) (chain(steps, machine), (isChained = true));
    }
  });
  return plans.map(({ steps, pads, size }, piece) => {
    const hasConstants = steps.some(({ b }) => b.instructions.some(needsConstant));
    const constants = (size + 15) & -16;
    const out = Buffer.alloc(hasConstants ? constants + code.length - found.constants : size);
    if (hasConstants) code.copy(out, constants + found.skipped, found.constants + found.skipped);
    const [fixups, live, leads] = [[] as number[], [] as number[], [] as (string | undefined)[]];
    for (const { b, jumps } of steps) {
      let at = b.offset;
      for (const i of b.instructions) {
        const { start, end, bytes, call } = i;
        const shift = at - start;
        if (bytes) for (let from = 0; from < bytes.length;) out[at++] = bytes[from++];
        else for (let from = start; from < end;) out[at++] = code[from++];
        if (needsConstant(i)) machine.adjust(out, start + shift, constants - found.constants - shift);
        // Of what has been rewritten, only the end is known.
        if (whole.live) moveRows(whole.live, bytes ? end - 1 : start, end, at, live);
        if (call === undefined) continue;
        const handler = calls[call + HANDLER] && found.blockAt.get(calls[call + HANDLER]);
        leads.push(i.lead);
        fixups.push(at, calls[call + CALLEE], calls[call + NOTE], handler ? (pads.get(handler) ?? handler).offset : 0);
      }
      for (const { condition, to, size, end, via } of jumps) {
        if (via) {
          machine.writeJump(out, end, size, condition, via.end - via.size - end);
          continue;
        }
        machine.writeJump(out, end, size, condition, to.piece === piece ? to.offset - end : 0);
        if (to.piece === piece) continue;
        out.writeInt32LE(to.offset, end - 4);
        (fixups.push(end, FIRST_PIECE + to.piece, 0, 0), leads.push(undefined));
      }
    }
    return {
      group: isIdle && groups[piece] < BUILT ? SPARE : groups[piece],
      code: out,
      leads,
      fixups: new Uint32Array(fixups),
      live: new Uint32Array(live),
      alignment: hasConstants ? 16 : machine.alignment,
    };
  });
}
