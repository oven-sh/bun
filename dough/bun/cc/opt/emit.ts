// The code of a function, with jumps as short as they can be.
import type { Bytes } from "../../rust/bytes.ts";
import type { Patterns } from "./texts.ts";
import { alsoHolding, ALWAYS, chain, sharpened } from "./chains.ts";
import { Encoder } from "./encode.ts";
import { MANY_TURNS } from "./inline.ts";
import { Mend, SHIFT_OF_MEND } from "./holes.ts";
import { Base, Form, M, Machine, MBlock, Mf, Near, R } from "./machine.ts";
import { withSpools } from "./spools.ts";
import { Unit } from "./outline.ts";
import { copyChoices, copyTails, copyWaysOut, mendEnds, shareTails } from "./tails.ts";

export const enum Part {
  Hot,
  Cold,
  Pool,
  Shared,
  Goals,
}
/** As the base of a fix: `Base.Table` plus the part. */
export const IN_PART = Base.Table;
export const LINE = 64;
const IF_NAN = 10;
const WORTH_MINDING = 0.05;
/** In nops that run once a call */
const PRICE_OF_BYTE = 0.1;
const WORTH_PLACING = 2;
const PAGE = 4096;

/**
 * What guesses the way mixes where a jump ends with where it goes, and at times keeps of two bits only whether they differ. If that is the
 * same for two jumps, it cannot tell which has been taken. `ends`, `goals`: the bits in which these differ.
 */
function lookAlike(ends: int, goals: int): boolean {
  const mixed = ((ends >> 3) & 3) | (((ends >> 7) & 3) << 2) | (((ends >> 11) & 3) << 4);
  const it = (mixed ^ (goals & 63)) | (((ends >> 5) & 3) << 6) | (((ends >> 9) & 3) << 8);
  return ends < PAGE && ((it ^ (it >> 1)) & 0x155) === 0;
}

/** Wherever the function comes to lie. */
function mayLookAlike(end: int, other: int, goals: int): boolean {
  const from = (start: int): boolean => ((end + start) ^ (other + start)) < 2 * LINE && lookAlike((end + start) ^ (other + start), goals);
  return from(0) || from(LINE);
}
const LONGEST = 15;
const PREFIXES = 4;
const IDLE = 0x2e;
const NOPS = [
  [0x90],
  [0x66, 0x90],
  [15, 31, 0],
  [15, 31, 64, 0],
  [15, 31, 68, 0, 0],
  [0x66, 15, 31, 68, 0, 0],
  [15, 31, 128, 0, 0, 0, 0],
  [15, 31, 132, 0, 0, 0, 0, 0],
  [0x66, 15, 31, 132, 0, 0, 0, 0, 0],
  [0x66, 0x2e, 15, 31, 132, 0, 0, 0, 0, 0],
];

export class Emitted {
  constructor(
    /** The parts, one after the other. */
    readonly bytes: Bytes,
    readonly cold: i32,
    readonly pool: i32,
    readonly alignment: i32,
    /** Where in `bytes`, the base, the symbol, the addend. */
    readonly fixes: Gc<i32[]>,
    readonly changes: u32,
    readonly pieces: Bytes,
    /** Of what is to be short: see outline.ts. */
    readonly marks: Gc<Uint16Array> = new Uint16Array(0),
    /** Of a stencil: where each jump begins and ends that should not reach a multiple of 32. */
    readonly jumps: Gc<i32[]> = [],
    /** As the machine has them. */
    readonly numbers: Gc<i32[]> = [],
    /** How many prefixes its first instruction takes, if that is not one with a jump. */
    readonly room: i32 = 0,
    /** How much of what is cold lies by itself, ahead of the rest. */
    readonly near: i32 = 0,
    /** For tables of addresses, which lie apart: places in what is hot, or the complement of places in what is cold. */
    readonly goals: Gc<i32[]> = [],
  ) {}
}

/** Some processors decode anew, each time, what lies around a jump that reaches a multiple of 32. How far it has to move. */
const pushOf = (from: int, to: int): int => (from >> 5 === to >> 5 ? 0 : -from & 31);

/** How many prefixes that mean nothing it takes. What may fault is known by its first byte. */
function roomIn(it: M, bytes: Uint8Array, from: int, to: int, most: int): int {
  const isPlain = it.form <= Form.Cmov || it.form === Form.Reload || it.form === Form.Spill;
  const isVector = it.form === Form.Insn && (bytes[from] === 0xc4 || bytes[from] === 0xc5 || bytes[from] === 0x62);
  return to > from && (isPlain || isVector) && (bytes[from] & 0xfe) !== 0x64 && bytes[from] !== 0x3e
    ? Math.max(Math.min(most, LONGEST - (to - from)), 0)
    : 0;
}

/** The processor takes it and the jump behind it for one instruction. */
function fuses(it: M, cc: int, bytes: Uint8Array, at: int): boolean {
  if ((it.fl & Mf.SetsFlags) === 0 || it.form > Form.AddImm || cc === ALWAYS) return false;
  while (bytes[at] === 0x66 || (bytes[at] & 0xf0) === 0x40) at++;
  const [code, isRegister] = [bytes[at], bytes[at + 1] >= 0xc0];
  if ((code & 0xfe) === 0x84 || (code & 0xfe) === 0xa8 || ((code & 0xfe) === 0xf6 && isRegister)) return true;
  // Overflow, sign and parity go with tests only.
  if (cc < 2 || (cc >= 8 && cc < 12)) return false;
  return code < 0x40 ? code !== 15 && (isRegister || (code & 7) > 1 || code >= 0x38) : isRegister && (code <= 0x83 || code >= 0xfe);
}

function putNops(bytes: Bytes, at: int, end: int): void {
  while (at < end) {
    const size = Math.min(end - at, LONGEST);
    for (let k = NOPS.length; k < size; k++) bytes[at++] = 0x66;
    for (const it of NOPS[Math.min(size, NOPS.length) - 1]) bytes[at++] = it;
  }
}

const isJump = (b: MBlock): boolean =>
  b.code.length === 1 &&
  b.end.form === Form.Tail &&
  b.end.x === 0 &&
  b.end.base !== Base.Word &&
  (b.end.fl & (Mf.ClearsUpper | Mf.Closes)) === 0;

/** Who would jump there jumps to where it leads. */
const isBareIn = (m: Machine, b: MBlock): boolean => (b.code.length === 1 && b.end.base === Base.Aside) || (m.isStencil && isJump(b));

/** Of a stencil. It returns the block that goes on to the next instruction. */
export function endWithUsualWay(m: Machine): MBlock | undefined {
  const goesOn = (b: MBlock): boolean =>
    b.end.form === Form.Tail && b.end.base === Base.Hole && b.end.symbol >> SHIFT_OF_MEND === Mend.Next;
  const last = m.blocks
    .filter(b => !b.isCold && goesOn(b))
    .sort((x, y) => y.frequency - x.frequency)
    .at(0);
  const warm = m.blocks.filter(b => !b.isCold);
  if (last !== undefined && last !== m.blocks[0] && isJump(last)) {
    m.blocks = [...warm.filter(b => b !== last), last, ...m.blocks.filter(b => b.isCold)];
    const isAlike = (b: MBlock): boolean => isJump(b) && goesOn(b) && b.end.symbol === last.end.symbol;
    for (const b of warm) if (b.end.form === Form.Branch) b.succ = b.succ.map(to => (isAlike(to) ? last : to));
  }
  // What lies behind the usual way out lies apart.
  if (last !== undefined) for (const b of m.blocks.slice(m.blocks.indexOf(last) + 1)) b.isCold = true;
  return last;
}

/** What asks the runtime for room or to take note, and goes on, is seldom run, but it is run. What lies around it would be loaded for it. */
function bringNear(m: Machine): void {
  const blocks = m.blocks;
  const isCall = (it: M): boolean => it.form === Form.Call || it.form === Form.Tail;
  const plain = blocks.filter(b => b.isCold && b.code.every(it => !isCall(it) || (it.fl & Mf.Serves) !== 0));
  if (!plain.some(b => b.code.some(isCall))) return;
  for (const b of blocks) for (const to of b.isCold ? [] : b.succ) to.near |= Near.IsEntered;
  for (const b of plain) {
    b.near |= Near.IsPlain;
    if (b.end.form === Form.Ret || b.succ.some(to => !to.isCold)) b.near |= Near.GoesBack;
    if (b.code.some(isCall)) b.near |= Near.IsBehind | Near.IsAhead;
  }
  for (let changes = true; changes;) {
    changes = false;
    for (const b of plain)
      for (const to of b.succ) {
        if ((to.near & Near.IsPlain) === 0) continue;
        const down = b.near & ~to.near & (Near.IsEntered | Near.IsBehind);
        const up = to.near & ~b.near & (Near.GoesBack | Near.IsAhead);
        to.near |= down;
        b.near |= up;
        changes ||= (down | up) !== 0;
      }
  }
  let firstCold = blocks.length;
  while (firstCold > 1 && blocks[firstCold - 1].isCold) firstCold--;
  const cold = blocks.slice(firstCold);
  m.blocks = [...blocks.slice(0, firstCold), ...cold.filter(b => b.isNear), ...cold.filter(b => !b.isNear)];
}

/** Of numbers that seem to be equal, and only of those, it is asked whether one is NaN. The flags are still there. */
function doubtAside(m: Machine): void {
  const asks = (b: MBlock, k: int): boolean =>
    b.end.form === Form.Branch && (b.end.fl & Mf.OrParity) !== 0 && b.succ[0] === m.blocks.at(k + 1) && b.chance > 0.5;
  const askers = new Set<MBlock>(m.blocks.filter(asks));
  if (askers.size === 0) return;
  const branch = (cc: i32): M => {
    const it = new M(Form.Branch, 0, 0);
    [it.x, it.fl] = [cc, Mf.ReadsFlags];
    return it;
  };
  m.blocks = m.blocks.flatMap(same => {
    const b = same.pred.at(0);
    if (b === undefined || same.pred.length > 1 || !askers.has(b) || b.succ[0] === same || same.endOfLoop !== null) return [same];
    const doubt = new MBlock(0, same.of, same.frequency, same.isCold);
    [doubt.code, doubt.pred, doubt.succ, doubt.chance, doubt.near] = [[branch(IF_NAN)], [b], b.succ.slice(), 0, same.near];
    b.succ[0].pred.push(doubt);
    same.pred[0] = b.succ[1] = doubt;
    b.code[b.code.length - 1] = branch(b.end.x);
    return [doubt, same];
  });
}

export function emit(m: Machine, patterns: Patterns, mindsEdges: boolean, renames: boolean): Emitted {
  copyWaysOut(m);
  if (!m.isSmall && !m.isStencil) copyChoices(m);
  for (let turn = 0; turn < 3 && !m.isStencil && shareTails(m); turn++);
  const laid = m.blocks.slice();
  copyTails(m);
  const last = m.isStencil ? endWithUsualWay(m) : undefined;
  m.blocks = m.blocks.filter((b, k) => k === 0 || !isBareIn(m, b) || b === last || b.pred.some(it => it.end.form === Form.Table));
  mendEnds(m, laid);
  if (!m.isStencil && !renames && !m.blocks[0].isCold) bringNear(m);
  if (!m.isStencil && !m.isSmall) doubtAside(m);
  return renames ? withSpools(m, () => write(m, patterns, false)) : write(m, patterns, mindsEdges);
}

/** `from`, `fixes`: what there has been ahead of it. */
function noteUnit(m: Machine, it: M, out: Encoder, from: int, fixes: int, units: u16[]): void {
  let [size, kind] = [out.at - from, Unit.Plain];
  // The piece does not mind where the stack pointer is.
  if (it.form === Form.Call && it.base === Base.Aside && size === 5) return void units.push(size);
  const isDirect = size === 5 && it.base === Base.Symbol && it.x === 0;
  if (it.form === Form.Call) kind = isDirect ? Unit.Call : Unit.Stays;
  else if (it.form === Form.TearDown) kind = Unit.Closing;
  else if (it.form === Form.Ret || (it.form === Form.Tail && isDirect)) kind = Unit.Last;
  else if (it.form > Form.Div && it.form !== Form.Reload && it.form !== Form.Spill && it.form !== Form.Swap) kind = Unit.Stays;
  for (let n = fixes; n < out.fixes.length; n += 4) if (out.fixes[n + 1] >= Base.Aside) kind = Unit.Stays;
  for (let n = it.at; n < it.at + it.count; n++) if (m.reg[n] === R.Sp) kind = Unit.Stays;
  if (kind === Unit.Plain && (out.onStack < 0 || out.onStack - from > 15)) kind = Unit.Stays;
  for (; size > 255; size -= 255) units.push(255 | (kind = Unit.Stays));
  if (size > 0) units.push(size | kind | (kind === Unit.Plain && out.onStack > 0 ? (out.onStack - from) * Unit.Stack : 0));
}

/** Whoever copies a stencil can make it shorter, and minds the edges. */
function write(m: Machine, patterns: Patterns, mindsEdges: boolean): Emitted {
  const isBare = (b: MBlock): boolean => isBareIn(m, b);
  const noted: Gc<i32[]> = [];
  const push = (from: int, to: int): int => (m.isStencil ? noted.push(from | 0, to | 0) & 0 : pushOf(from, to));
  const blocks = m.blocks;
  const out = new Encoder(m, patterns);
  const count = blocks.length;
  let firstCold = count;
  while (firstCold > 1 && blocks[firstCold - 1].isCold) firstCold--;
  let firstFar = firstCold;
  while (firstFar < count && blocks[firstFar].isNear) firstFar++;
  const partOf = (b: MBlock): int => (b.index < firstCold ? 0 : b.index < firstFar ? 1 : 2);
  // By block: where its bytes, its fixes and its jumps begin.
  const [start, firstFix, firstJump] = [new Int32Array(count + 1), new Int32Array(count + 1), new Int32Array(count + 1)];
  const [conditions, targets, sizes]: [u8[], MBlock[], u8[]] = [[], [], []];
  blocks.forEach((b, k) => void (b.index = k));
  // What must not reach a multiple of 32: where it begins and ends in the encoder, how far it moves. A block's last includes its jump.
  const [begins, ends, pushes]: [i32[], i32[], u8[]] = [[], [], []];
  const roomAhead: i32[] = [];
  /** By block: nobody runs through what lies ahead of it. */
  const isApart = [false];
  const [firstUnit, firstRoom] = [new Int32Array(count + 1), new Int32Array(count + 1)];
  // Where instructions begin that take prefixes, and how many. Nops ahead of a jump that follows a jump.
  const [roomAt, rooms, gaps]: [i32[], u8[], u8[]] = [[], [], []];
  const keeps: boolean[] = [];
  const [units, firstMark]: [u16[], Int32Array] = [[], new Int32Array(count + 1)];
  // Of jumps that can go by way of others: about where they are, what else holds if they are taken, by which they go.
  const [places, holding, via]: [i32[], u32[], i32[]] = [[], [], []];
  const alike = new Map<int, i32[]>();
  const blockOf: i32[] = [];
  /** How often, if that is in a loop that matters. */
  const taken: number[] = [];
  let bytesOfJumps = 0;
  const leaves = (to: MBlock): boolean => to.end.base !== Base.Hole || to.end.symbol >> SHIFT_OF_MEND === Mend.Again;
  const isSeldom = (b: MBlock, to: MBlock): boolean =>
    isBare(to) ? leaves(to) : m.isSmall ? to.pred.length > 2 && to.index > b.index : b.index < firstCold && to.index >= firstCold;
  let alignment = !m.isSmall && (firstCold > 1 || !blocks[0].isCold) ? 16 : 1;
  for (const b of blocks) {
    const jump = (cc: int, to: MBlock): void => {
      conditions.push(cc);
      targets.push(to);
      blockOf.push(b.index);
      gaps.push(0);
      sizes.push(isBare(to) || partOf(to) !== partOf(b) ? (cc === ALWAYS ? 5 : 6) : 2);
      places.push(out.at + bytesOfJumps);
      bytesOfJumps += sizes[sizes.length - 1];
      via.push(0);
      const share = b.succ.length !== 2 ? 1 : to === b.succ[0] ? b.chance : 1 - b.chance;
      taken.push(out.turnsOften && !isSeldom(b, to) && !isBare(to) ? b.frequency * share : 0);
      holding.push(isSeldom(b, to) ? alsoHolding(b, cc) : 0);
      if (!isSeldom(b, to)) return;
      const goal = to.end.base === Base.Aside ? to.end.disp : to.end.symbol;
      const key = isBare(to) ? ~((goal * 16 + to.end.base) * 3 + partOf(b)) : to.index;
      if (!alike.has(key)) alike.set(key, []);
      alike.get(key)!.push(sizes.length - 1);
    };
    const next = b.index + 1 === count || b.index + 1 === firstCold || b.index + 1 === firstFar ? null : blocks[b.index + 1];
    const end: M = b.end;
    const branches = end.form === Form.Branch && b.succ[0] !== b.succ[1];
    const isSecondUsual = branches && b.succ[0].isCold !== b.succ[1].isCold ? b.succ[0].isCold : b.chance < 0.5;
    const flips = branches && (b.succ[0] === next || (b.succ[1] !== next && isSecondUsual));
    if (branches && (end.fl & Mf.OrParity) === 0 && isSeldom(b, b.succ[flips ? 1 : 0]))
      end.x = sharpened(b, flips ? end.x ^ 1 : end.x) ^ (flips ? 1 : 0);
    keeps.length = 0;
    for (let k = b.code.length - 1, isLive = false; k >= 0; k--) {
      keeps.push(isLive);
      isLive = (b.code[k].fl & Mf.ReadsFlags) !== 0 || (isLive && (b.code[k].fl & Mf.SetsFlags) === 0);
    }
    out.hasFrame = b.hasFrame;
    const turns = m.isSmall && b.of.loop !== null && b.of.loop!.inner.length === 0;
    out.isShort = m.isSmall && !turns;
    const least = m.mayBeHot ? 0 : Math.max(m.isStencil ? 0 : m.staysDecodedFrom, WORTH_MINDING);
    const minds = (mindsEdges || m.isStencil) && !b.isCold && b.frequency >= least;
    out.turnsOften = minds && mindsEdges && b.of.loop !== null;
    if (minds && mindsEdges) alignment = Math.max(alignment, 32);
    let [test, tested, free, last] = [out.at, b.end, 0, 0];
    const unit = (from: int): void => {
      begins.push(from);
      ends.push(out.at);
      pushes.push(0);
      roomAhead.push(from === test ? free - last : free);
      free = 0;
    };
    for (const it of b.code) {
      const [from, fixes] = [out.at, out.fixes.length];
      out.onStack = 0;
      out.encode(it, keeps.pop()!);
      if (m.isSmall) noteUnit(m, it, out, from, fixes, units);
      if (turns && out.at > from) units[units.length - 1] = (units[units.length - 1] & 255) | Unit.Stays;
      if (!minds || out.at === from) continue;
      if (it.form === Form.Call || it.form >= Form.Table) unit(out.jumpAt);
      test = from;
      tested = it;
      free += last = roomIn(it, out.bytes, from, out.at, m.isStencil ? 2 * PREFIXES : PREFIXES);
      if (last === 0) continue;
      roomAt.push(from);
      rooms.push(last);
    }
    if (branches) {
      const doubts = (end.fl & Mf.OrParity) !== 0;
      if (doubts && (flips || m.isStencil)) jump(IF_NAN, b.succ[0]);
      jump(flips ? end.x ^ 1 : end.x, b.succ[flips ? 1 : 0]);
      if (doubts && !flips && !m.isStencil) jump(IF_NAN, b.succ[0]);
      if (b.succ[flips ? 0 : 1] !== next) jump(ALWAYS, b.succ[flips ? 0 : 1]);
    } else if ((end.form === Form.Jump || end.form === Form.Branch) && b.succ[0] !== next) jump(ALWAYS, b.succ[0]);
    if (minds && targets.length > firstJump[b.index]) unit(fuses(tested, conditions[firstJump[b.index]], out.bytes, test) ? test : out.at);
    isApart.push(targets.length > firstJump[b.index] ? conditions[targets.length - 1] === ALWAYS : end.form >= Form.Table);
    firstUnit[b.index + 1] = begins.length;
    firstRoom[b.index + 1] = roomAt.length;
    start[b.index + 1] = out.at;
    firstFix[b.index + 1] = out.fixes.length;
    firstJump[b.index + 1] = targets.length;
    firstMark[b.index + 1] = units.length;
    if (b.isCold || m.isStencil) b.endOfLoop = null;
    if (b.endOfLoop !== null) alignment = LINE;
  }
  // It is going to begin with a line.
  if (alignment === 32 && start[firstCold] > LINE && !m.isStencil) alignment = LINE;
  for (const it of alike.values()) chain(it, places, conditions, holding, via);
  via.forEach((it, k) => void (sizes[k] = it === 0 ? sizes[k] : 2));
  const isShort = (first: int, last: int): boolean => {
    let size = start[last + 1] - start[first];
    for (let k = firstJump[first]; k < firstJump[last + 1] && size <= 2 * LINE; k++) size += sizes[k];
    return size <= 2 * LINE;
  };
  const goalOf = (k: int): i32 => (via[k] === 0 ? targets[k].offset : places[via[k] - 1]);
  const endOf = (k: int): int => places[k] + sizes[k] - 1;
  /** By block: the first from which it is got to without a jump. */
  const runOf: int[] = [];
  blocks.forEach((_, k) => void runOf.push(k === 0 || isApart[k] ? k : runOf[k - 1]));
  const areMixedUp = (n: int, k: int): boolean =>
    taken[n] > 0 &&
    taken[k] > 0 &&
    runOf[targets[n].index] === runOf[targets[k].index] &&
    mayLookAlike(endOf(n), endOf(k), goalOf(n) ^ goalOf(k));
  /** How often nops run. */
  let idle = 0.0;
  /** Returns where it ends. */
  const lay = (b: MBlock, at: int): int => {
    const [first, last, jumps] = [firstUnit[b.index], firstUnit[b.index + 1], firstJump[b.index]];
    b.offset = at;
    at -= start[b.index];
    for (let k = first; k < last; k++) {
      pushes[k] = push(at + begins[k], at + ends[k] + (k + 1 === last && jumps < firstJump[b.index + 1] ? sizes[jumps] : 0));
      at += pushes[k];
      if (k === first && isApart[b.index] && b.endOfLoop === null) {
        b.offset += pushes[k];
        pushes[k] = 0;
      }
      if (pushes[k] > roomAhead[k]) idle += b.frequency;
    }
    at += start[b.index + 1];
    for (let k = jumps; k < firstJump[b.index + 1]; k++) {
      const least = at + (k > jumps && first < last ? push(at, at + sizes[k]) : 0);
      places[k] = least;
      while (k > jumps && places[k] - at <= LONGEST && areMixedUp(k - 1, k)) {
        places[k] += 8 - (endOf(k) & 7);
        places[k] += push(places[k], places[k] + sizes[k]);
      }
      if (places[k] - at > LONGEST) places[k] = least;
      if (places[k] > least) idle += taken[k];
      gaps[k] = places[k] - at;
      at = places[k] + sizes[k];
    }
    return at;
  };
  const pack = (b: MBlock, at: int): int => {
    b.offset = at;
    at += start[b.index + 1] - start[b.index];
    for (let k = firstJump[b.index]; k < firstJump[b.index + 1]; at += sizes[k++]) places[k] = at;
    return at;
  };
  /** Where the blocks from `head` to ahead of `last` run through the fewest nops and multiples of 32. */
  const placeOf = (head: MBlock, last: int, first: int): int => {
    const entered = isApart[head.index] || head.index === 0 ? 0 : Math.min(blocks[head.index - 1].frequency, head.frequency);
    const ofLine = alignment === LINE ? 1 : 0;
    const steps = (from: int, to: int): number => ((to >> 5) - (from >> 5)) * 2 + ((to >> 6) - (from >> 6)) * ofLine;
    // A loop may turn more often than it has been seen to.
    const more = m.mayBeHot && head.endOfLoop !== null ? Math.max(MANY_TURNS / Math.max(head.frequency, 0.001), 1) : 1;
    let [best, least] = [first, Infinity];
    for (let from = first; from < first + alignment; from++) {
      let [end, crossed] = [from, (steps(first - 1, from) * entered) / more];
      idle = (entered / more) * (((from - first + LONGEST - 1) / LONGEST) | 0);
      for (let k = head.index; k < last && idle + crossed < least; k++) {
        const [b, ahead] = [blocks[k], end - 1];
        end = lay(b, end);
        if (k > head.index && !isApart[k]) crossed += steps(ahead, b.offset) * Math.min(blocks[k - 1].frequency, b.frequency);
        const parts = firstJump[k + 1] - firstJump[k] === 2 ? endOf(firstJump[k]) : end - 1;
        if (end > b.offset) crossed += steps(b.offset, parts) * b.frequency;
        if (parts < end - 1)
          crossed += steps(parts, end - 1) * b.frequency * (targets[firstJump[k]] === b.succ[0] ? 1 - b.chance : b.chance);
      }
      const price = idle + crossed + ((end - first) * PRICE_OF_BYTE) / more;
      if (price < least) [best, least] = [from, price];
    }
    return best;
  };
  /** What lies ahead of `head` is run through seldom or never. */
  const placeOfRun = (head: MBlock, first: int): int => {
    let [last, most] = [head.index + 1, head.frequency];
    for (; last < firstCold && !isApart[last] && blocks[last].endOfLoop === null && start[last] - start[head.index] < 2 * LINE; last++)
      most = Math.max(most, blocks[last].frequency);
    return most < Math.max(m.staysDecodedFrom, WORTH_PLACING) ? first : placeOf(head, last, first);
  };
  const grow = (k: int): boolean => {
    sizes[k] = conditions[k] === ALWAYS ? 5 : 6;
    via[k] = 0;
    return true;
  };
  let [cold, far, pool] = [0, 0, 0];
  // What is too far with nothing in between is found first.
  for (let grows = true, isTight = true; grows || isTight;) {
    let at = 0;
    isTight &&= grows;
    noted.length = 0;
    for (const b of blocks) {
      if (isTight) at = pack(b, at);
      if (isTight) continue;
      if (b.index === firstCold) cold = at;
      if (b.index === firstFar) far = at;
      const end = b.endOfLoop;
      if (end !== null && isShort(b.index, end.index)) at = placeOf(b, end.index + 1, at);
      else if ((end !== null || isApart[b.index]) && mindsEdges && b.index < firstCold) at = placeOfRun(b, at);
      at = lay(b, at);
    }
    pool = at;
    grows = false;
    for (let k = 0; k < sizes.length; k++) {
      const distance = goalOf(k) - places[k] - sizes[k];
      if (sizes[k] === 2 && (distance < -128 || distance > 127)) grows = grow(k);
    }
  }
  if (firstCold === count) cold = pool;
  if (firstFar === count) far = pool;
  const tableAt: i32[] = [];
  let size = (m.pool.length + 15) & -8;
  const goals: Gc<i32[]> = [];
  for (const b of m.tables) {
    tableAt.push(b.hasAddresses ? goals.length * 8 : size);
    if (!b.hasAddresses) size += b.cases.length * 4;
    else for (const to of b.cases.map(which => b.succ[which])) goals.push(to.index < firstCold ? to.offset : ~(to.offset - cold));
  }
  if (m.pool.length === 0 && m.tables.every(b => b.hasAddresses)) size = 0;
  const bytes: Bytes = new Uint8Array(pool + size);
  const fixes: Gc<i32[]> = [];
  const aim = (at: int, to: MBlock, addend: int): void =>
    void fixes.push(
      at,
      IN_PART + (to.index < firstCold ? Part.Hot : Part.Cold),
      to.index < firstCold ? to.offset : to.offset - cold,
      addend,
    );
  let at = 0;
  for (const b of blocks) {
    putNops(bytes, at, b.offset);
    at = b.offset;
    let [from, fix, room] = [start[b.index], firstFix[b.index], firstRoom[b.index]];
    const copyUpTo = (to: int): void => {
      bytes.set(out.bytes.subarray(from, to), at);
      for (; fix < firstFix[b.index + 1] && out.fixes[fix] < to; fix += 4) {
        const [base, symbol] = [out.fixes[fix + 1], out.fixes[fix + 2]];
        fixes.push(
          out.fixes[fix] - from + at,
          base === Base.Table && m.tables[symbol].hasAddresses ? IN_PART + Part.Goals : base >= Base.Pool ? IN_PART + Part.Pool : base,
          base === Base.Table ? tableAt[symbol] : symbol,
          out.fixes[fix + 3],
        );
      }
      at += to - from;
      from = to;
    };
    for (let k = firstUnit[b.index]; k < firstUnit[b.index + 1]; k++) {
      let left: int = pushes[k];
      for (; room < firstRoom[b.index + 1] && roomAt[room] < begins[k]; room++) {
        const count = Math.min(left, rooms[room]);
        if (count === 0) continue;
        copyUpTo(roomAt[room]);
        bytes.fill(IDLE, at, at + count);
        at += count;
        left -= count;
      }
      if (left === 0) continue;
      copyUpTo(begins[k]);
      putNops(bytes, at, at + left);
      at += left;
    }
    copyUpTo(start[b.index + 1]);
    for (let k = firstJump[b.index]; k < firstJump[b.index + 1]; k++) {
      putNops(bytes, at, at + gaps[k]);
      at += gaps[k];
      const [cc, distance] = [conditions[k], goalOf(k) - at - sizes[k]];
      if (sizes[k] === 6) bytes[at++] = 15;
      bytes[at++] = sizes[k] === 2 ? (cc === ALWAYS ? 0xeb : 0x70 | cc) : cc === ALWAYS ? 0xe9 : 0x80 | cc;
      const shrinks = m.isStencil && b.index < firstCold;
      if (sizes[k] === 2) {
        if (shrinks) fixes.push(at, Base.Hole, Mend.Near << SHIFT_OF_MEND, goalOf(k));
        bytes[at++] = distance & 255;
      } else {
        const { base, symbol, disp } = targets[k].end;
        if (isBare(targets[k])) fixes.push(at, base, symbol, base === Base.Aside ? disp : -4);
        else if (shrinks || partOf(targets[k]) !== partOf(b)) aim(at, targets[k], -4);
        for (let n = 0; n < 32; n += 8) bytes[at++] = (distance >> n) & 255;
      }
    }
  }
  for (let k = 0; k < m.pool.length; k++) bytes[pool + k] = m.pool[k];
  for (let k = 0; k < m.distances.length; k += 3) fixes.push(pool + m.distances[k], Base.Symbol, m.distances[k + 1], m.distances[k + 2]);
  m.tables.forEach((b, k) => (b.hasAddresses ? [] : b.cases).forEach((which, n) => aim(pool + tableAt[k] + n * 4, b.succ[which], n * 4)));
  const marks: u16[] = [];
  for (const b of m.isSmall ? blocks : []) {
    marks.push(...units.slice(firstMark[b.index], firstMark[b.index + 1]));
    for (let k = firstJump[b.index]; k < firstJump[b.index + 1]; k++)
      marks.push(sizes[k] | (sizes[k] === 2 || !isBare(targets[k]) ? Unit.Jump : sizes[k] === 5 ? Unit.Last : Unit.Plain));
  }
  const marked = (b: MBlock): int => firstMark[b.index] + firstJump[b.index];
  for (const b of m.isSmall ? blocks : []) {
    if (b.end.form === Form.Table) for (const to of b.succ) marks[marked(to)] |= Unit.Goal;
    for (let k = firstJump[b.index]; k < firstJump[b.index + 1]; k++) {
      if (via[k] !== 0) marks[firstMark[blockOf[via[k] - 1] + 1] + via[k] - 1] |= Unit.Goal;
      else if (!isBare(targets[k])) marks[marked(targets[k])] |= Unit.Goal;
    }
  }
  const room = m.isStencil && blocks[0].offset === 0 && firstRoom[1] > 0 && roomAt[0] === 0 && begins.at(0) !== 0 ? rooms[0] : 0;
  return new Emitted(
    bytes,
    cold,
    pool,
    alignment,
    fixes,
    m.changes,
    new Uint8Array(m.pieces),
    new Uint16Array(marks),
    noted,
    m.numbers.slice(),
    room,
    far - cold,
    goals,
  );
}
