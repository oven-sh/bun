// The order of the blocks: what runs one after the other lies so, and what hardly ever runs lies elsewhere.
import { type Block, type Loop, Op } from "./ir.ts";
import { Form, frequencyOf, Machine, MBlock } from "./machine.ts";

/** A block that runs less often than the head of its loop by this much lies outside of it. */
const SELDOM = 16;
/** So many turns do not make up for the padding. */
const FEW = 4;

function skipEmpty(m: Machine): void {
  const isEmpty = (b: MBlock): boolean => b.code.length === 1 && b.end.form === Form.Jump;
  for (const b of m.blocks) b.pred.length = 0;
  const work = [m.blocks[0]];
  const seen = new Uint8Array(m.blocks.length);
  seen[0] = 1;
  while (work.length > 0) {
    const b = work.pop()!;
    for (let n = 0; n < b.succ.length; n++) {
      for (let steps = 0; steps < 16 && isEmpty(b.succ[n]); steps++) b.succ[n] = b.succ[n].succ[0];
      const to = b.succ[n];
      to.pred.push(b);
      if (seen[to.index] === 0) work.push(to);
      seen[to.index] = 1;
    }
  }
  m.blocks = m.blocks.filter(b => seen[b.index] === 1);
}

class Chains {
  // By block.
  private readonly next: (MBlock | null)[] = [];
  private readonly first: MBlock[] = [];
  private readonly last: MBlock[] = [];
  private readonly leader: i32[] = [];

  constructor(blocks: MBlock[]) {
    blocks.forEach((b, k) => {
      b.index = k;
      this.next.push(null);
      this.first.push(b);
      this.last.push(b);
      this.leader.push(k);
    });
  }

  of(b: MBlock): i32 {
    let k = b.index;
    while (this.leader[k] !== k) k = this.leader[k] = this.leader[this.leader[k]];
    return k;
  }

  private append(a: i32, b: i32): void {
    this.next[this.last[a].index] = this.first[b];
    this.last[a] = this.last[b];
    this.leader[b] = a;
  }

  join(from: MBlock, to: MBlock): void {
    const [a, b] = [this.of(from), this.of(to)];
    if (a !== b && this.last[a] === from && this.first[b] === to && to.index !== 0) this.append(a, b);
  }

  /** Makes one of those to which the blocks belong, beginning with that of the first. */
  gather(blocks: MBlock[]): void {
    for (const b of blocks) if (this.of(b) !== this.of(blocks[0])) this.append(this.of(blocks[0]), this.of(b));
  }

  list(b: MBlock): MBlock[] {
    const all: MBlock[] = [];
    for (let at: MBlock | null = this.first[this.of(b)]; at !== null; at = this.next[at.index]) all.push(at);
    return all;
  }
}

function joinAlongEdges(chains: Chains, blocks: MBlock[], isMember: (b: MBlock) => boolean, head: MBlock | null): void {
  const [from, to, weight]: [MBlock[], MBlock[], number[]] = [[], [], []];
  for (const b of blocks) {
    if (b.end.form === Form.Table) continue;
    for (const s of b.succ) {
      if (!isMember(s) || s === b || s.isCold !== b.isCold) continue;
      // Of ways that are taken as often, a jump is what is best done without, and a branch back to the head costs nothing more.
      from.push(b);
      to.push(s);
      weight.push(
        b.succ.length === 1 ? b.frequency * 1.05 : b.frequency * (b.succ[0] === s ? b.chance : 1 - b.chance) * (s === head ? 0.9 : 1),
      );
    }
  }
  for (const k of weight.map((_, n): i32 => n).sort((x, y) => weight[y] - weight[x] || x - y)) chains.join(from[k], to[k]);
}

/** Behind a branch lies the shorter way, and where ways join lies behind them all. */
function layOutShort(m: Machine): void {
  const bulk = new Int32Array(m.blocks.reduce<int>((most, b) => Math.max(most, b.of.order + 1), 0));
  for (const b of m.blocks) bulk[b.of.order] += b.code.length;
  for (const b of m.blocks.slice().sort((x, y) => y.of.order - x.of.order)) {
    if (b.of.order === 0 || b.of.mark === -1) continue;
    bulk[b.of.idom.order] += bulk[b.of.order];
    b.of.mark = -1;
  }
  const lengthOf = (b: MBlock): int => (b.pred.length > 1 ? 1 << 30 : b.pred[0].of === b.of ? b.code.length : bulk[b.of.order]);
  m.blocks.forEach((b, k) => void (b.index = k));
  const [seen, post, stack] = [new Uint8Array(m.blocks.length), [] as MBlock[], [m.blocks[0]]];
  seen[0] = 1;
  while (stack.length > 0) {
    let next: MBlock | null = null;
    for (const s of stack[stack.length - 1].succ) if (seen[s.index] === 0 && (next === null || lengthOf(s) > lengthOf(next))) next = s;
    if (next === null) post.push(stack.pop()!);
    else seen[stack[stack.push(next) - 1].index] = 1;
  }
  m.blocks = post.toReversed();
  for (const b of m.blocks) [b.isCold, b.frequency] = [false, 0];
}

/** The blocks that hardly ever run are last. */
export function layOut(m: Machine): void {
  skipEmpty(m);
  if (m.isSmall) return layOutShort(m);
  if (m.hasOnlyLoopsAtHand) for (const b of m.blocks.slice(1)) b.isCold ||= b.of.loop === null;
  const rank = (b: MBlock): int => b.of.order * 2 + (b.pred.length === 1 && b.pred[0].of === b.of ? 1 : 0);
  m.blocks.sort((x, y) => rank(x) - rank(y) || x.index - y.index);
  const chains = new Chains(m.blocks);
  const members = new Map<Loop, MBlock[]>();
  const heads = new Map<Loop, MBlock>();
  for (const b of m.blocks) {
    const loop = b.of.loop;
    if (loop !== null && !members.has(loop)) members.set(loop, []);
    if (loop !== null && loop.head === b.of && !heads.has(loop)) heads.set(loop, b);
  }
  /** By block: the case of a switch to which it belongs. What is not seldom there stays with it. */
  const cases = new Map<Block, Block>();
  for (const b of m.blocks) {
    const chosen = b.of.idom.end.op === Op.Switch ? b.of : cases.get(b.of.idom);
    if (chosen !== undefined) cases.set(b.of, chosen);
    const often = chosen !== undefined && b.frequency * SELDOM >= chosen.frequency ? Math.max(b.frequency, chosen.frequency) : b.frequency;
    let loop = b.isCold ? null : b.of.loop;
    while (loop !== null && (!heads.has(loop) || often * SELDOM < loop.head.frequency)) loop = loop.outer;
    if (loop !== null) members.get(loop)!.push(b);
  }
  const mark = new Int32Array(m.blocks.length);
  let clock = 0;
  for (const loop of [...heads.keys()].sort((x, y) => y.depth - x.depth || x.head.order - y.head.order)) {
    const blocks = members.get(loop)!;
    if (blocks.length === 0) continue;
    clock++;
    blocks.sort((x, y) => x.index - y.index);
    for (const b of blocks) mark[b.index] = clock;
    joinAlongEdges(chains, blocks, b => mark[b.index] === clock, heads.get(loop)!);
    chains.gather(blocks);
    const all = chains.list(blocks[0]);
    let entered: number = 0.0;
    for (const from of heads.get(loop)!.pred) if (mark[from.index] !== clock) entered += frequencyOf(from, heads.get(loop)!);
    const calls = all.some(b => b.frequency * 2 > loop.head.frequency && b.code.some(it => it.form === Form.Call));
    if (!calls && (loop.inner.length === 0 || all[0].frequency > 8) && (m.mayBeHot || loop.head.frequency > entered * FEW))
      all[0].endOfLoop = all[all.length - 1];
    // From outside only its ends count, and from where it is left.
    let outer = loop.outer;
    while (outer !== null && !heads.has(outer)) outer = outer.outer;
    if (outer !== null) members.get(outer)!.push(all[0], ...(all.length > 1 ? [all[all.length - 1]] : []));
  }
  joinAlongEdges(chains, m.blocks, () => true, null);
  const hot = m.blocks.filter(b => !b.isCold || b.index === 0);
  const isSeldom = (b: MBlock): boolean => b.frequency < 0.02 && chains.of(b) !== chains.of(hot[0]);
  const late = hot.filter(isSeldom);
  chains.gather(hot.filter(b => !isSeldom(b)));
  chains.gather([hot[0], ...late, ...m.blocks.filter(b => b.isCold)]);
  m.blocks = chains.list(hot[0]);
}
