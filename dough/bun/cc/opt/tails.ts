// What ways end with: copied where a jump takes too long, and shared where it does not.
import { Form, M, Machine, MBlock, Mf, R } from "./machine.ts";

const MOST_COPIED = 5;
const MOST_ON_THE_WAY = 14;
const OFTEN_ENOUGH = 0.1;
const MOST_COMPARED = 12;
const MOST_WAYS = 100000;
const SHARE_OF_CHOICES = 0.001;
const SHARE_OF_OTHERS = 0.1;

function isOften(m: Machine, b: MBlock): boolean {
  return !b.isCold && (b.frequency >= OFTEN_ENOUGH || m.isStencil);
}

/** A jump to a few instructions that end in a jump of their own is replaced by them. */
export function copyTails(m: Machine): void {
  m.blocks.forEach((b, k) => {
    const next = k + 1 < m.blocks.length ? m.blocks[k + 1] : null;
    for (let turn = 0; turn < 2 && b.end.form === Form.Jump && b.succ[0] !== next; turn++) {
      const to = b.succ[0];
      const isWorth =
        to.end.form === Form.Branch
          ? isOften(m, b) && next !== null && to.succ.includes(next)
          : to.end.form !== Form.Table && (isOften(m, b) || to.code.length < 3);
      if (
        to === b ||
        to.code.length > MOST_COPIED ||
        !isWorth ||
        to.code.some(it => it.form === Form.Insn || it.form === Form.Call || (it.form === Form.TearDown && it.count > 2))
      )
        break;
      b.code.pop();
      b.code.push(...to.code);
      b.succ = to.succ.slice();
      b.chance = to.chance;
      to.pred.splice(to.pred.indexOf(b), 1);
      for (const s of b.succ) s.pred.push(b);
    }
  });
  m.blocks = m.blocks.filter((b, k) => k === 0 || b.pred.length > 0);
}

/** Adds the blocks from `b` on, if a jump through a table comes soon. */
function findTable(b: MBlock, way: MBlock[], room: int): boolean {
  if (b.code.length > room || b.isCold || way.includes(b) || b.succ.at(0) === b.succ.at(1) || (b.end.fl & Mf.OrParity) !== 0) return false;
  if (b.code.some(it => it.form === Form.Insn || it.form === Form.Call || it.form === Form.SetUp || it.form === Form.TearDown))
    return false;
  way.push(b);
  if (b.end.form === Form.Table) return true;
  if ((b.chance >= 0.5 ? b.succ : b.succ.toReversed()).some(to => findTable(to, way, room - b.code.length))) return true;
  way.pop();
  return false;
}

/** A loop that has ended with what is gone ends with what lay ahead of it. */
export function mendEnds(m: Machine, laid: MBlock[]): void {
  const kept = new Set<MBlock>(m.blocks);
  for (const b of m.blocks) while (b.endOfLoop !== null && !kept.has(b.endOfLoop!)) b.endOfLoop = laid[laid.indexOf(b.endOfLoop!) - 1];
}

/** The cases of a switch in a loop choose the next one by themselves, and who often jumps to a switch has one of its own. */
export function copyChoices(m: Machine): void {
  if (m.tables.length === 0) return;
  const all: MBlock[] = [];
  m.blocks.forEach((b, k) => {
    all.push(b);
    const warm = b.end.form === Form.Branch && (b.end.fl & Mf.OrParity) === 0 ? b.succ.filter(it => !it.isCold) : b.succ;
    if (b.isCold || b.end.form === Form.Table || warm.length !== 1) return;
    const way: MBlock[] = [];
    if (warm[0] === m.blocks.at(k + 1) || !findTable(warm[0], way, MOST_ON_THE_WAY) || way.includes(b)) return;
    const last = way[way.length - 1];
    if (b.frequency < last.frequency * (last.of.dominates(b.of) ? SHARE_OF_CHOICES : SHARE_OF_OTHERS)) return;
    if (way[0].pred.length * last.succ.length > MOST_WAYS) return;
    way[0].pred.splice(way[0].pred.indexOf(b), 1);
    let from = b;
    for (const it of way) {
      const copy = new MBlock(0, it.of, b.frequency, false);
      copy.code = it.code.slice();
      copy.succ = it.succ.slice();
      copy.chance = it.chance;
      copy.hasFrame = it.hasFrame;
      copy.pred.push(from);
      for (const s of copy.succ) if (s !== way.at(way.indexOf(it) + 1) || it === last) s.pred.push(copy);
      from.succ[from.succ.indexOf(it)] = copy;
      all.push((from = copy));
    }
  });
  const isLeft = (b: MBlock, k: int): boolean => k > 0 && b.pred.length === 0;
  for (m.blocks = all.slice(); m.blocks.some(isLeft);) {
    const left = m.blocks.filter(isLeft);
    m.blocks = m.blocks.filter((b, k) => !isLeft(b, k));
    // The table goes by where the first leads.
    for (const b of left) if (!m.tables.includes(b)) for (const s of b.succ) s.pred.splice(s.pred.indexOf(b), 1);
  }
  mendEnds(m, all);
}

/** The blocks from `b` on, if there is a short way out of the function, from which only what is cold branches off. */
function wayOut(b: MBlock): MBlock[] {
  const way: MBlock[] = [];
  for (let size = 0; ;) {
    size += b.code.length;
    if (
      size > MOST_ON_THE_WAY ||
      b.code.some(it => it.form === Form.Insn || it.form === Form.Call || (it.count > 2 && it.form === Form.TearDown))
    )
      return [];
    way.push(b);
    if (b.succ.length === 0) return way;
    const warm = b.succ.filter(it => !it.isCold);
    if (warm.length !== 1 || b.end.form === Form.Table || (b.end.fl & Mf.OrParity) !== 0) return [];
    b = warm[0];
  }
}

/** Who would jump there gets one of its own. */
export function copyWaysOut(m: Machine): void {
  const all: MBlock[] = [];
  m.blocks.forEach((b, k) => {
    all.push(b);
    if (!isOften(m, b) || b.end.form !== Form.Jump || b.succ[0] === m.blocks.at(k + 1)) return;
    const way = wayOut(b.succ[0]);
    if (way.length > 0) way[0].pred.splice(way[0].pred.indexOf(b), 1);
    let from = b;
    for (const it of way) {
      const copy = new MBlock(0, it.of, b.frequency, false);
      copy.code = it.code.slice();
      copy.succ = it.succ.slice();
      copy.chance = it.chance;
      copy.hasFrame = it.hasFrame;
      copy.pred.push(from);
      for (const s of copy.succ) if (s.isCold) s.pred.push(copy);
      from.succ[from.succ.indexOf(it)] = copy;
      all.push((from = copy));
    }
  });
  m.blocks = all;
}

function areSame(m: Machine, x: M, y: M): boolean {
  if (x === y) return true;
  if (x.form !== y.form || x.code !== y.code || x.size !== y.size || x.count !== y.count || x.defs !== y.defs || x.x !== y.x) return false;
  if (x.base !== y.base || x.disp !== y.disp || x.symbol !== y.symbol || x.imm !== y.imm || x.fl !== y.fl) return false;
  if (x.regAt !== y.regAt || x.thirdAt !== y.thirdAt || x.baseAt !== y.baseAt || x.indexAt !== y.indexAt) return false;
  if (x.shift !== y.shift || x.mask !== y.mask || x.clobbers !== y.clobbers) return false;
  for (let n = 0; n < x.count; n++) {
    const [v, w, r] = [m.value[x.at + n], m.value[y.at + n], m.reg[x.at + n]];
    if (r !== m.reg[y.at + n] || m.kind[v] !== m.kind[w]) return false;
    const goesByValue = r >= R.Memory || x.form === Form.Transfer || (x.form === Form.Reload && x.x < 0);
    if (v !== w && goesByValue) return false;
  }
  return true;
}

/** How many of the last instructions are the same. What reads the flags stays with what sets them. */
function sameAtEnd(m: Machine, x: MBlock, y: MBlock): int {
  let [count, waits] = [0, false];
  for (let k = 1; k <= x.code.length && k <= y.code.length; k++) {
    const it = x.code[x.code.length - k];
    if (!areSame(m, it, y.code[y.code.length - k])) break;
    waits = (it.fl & Mf.ReadsFlags) !== 0 || (waits && (it.fl & Mf.SetsFlags) === 0);
    if (!waits) count = k;
  }
  return count;
}

const isWorthAJump = (b: MBlock, count: int): boolean => count > 2 || b.code.slice(-count).some(it => it.form === Form.TearDown);

function retarget(b: MBlock, to: MBlock): void {
  for (const from of b.pred) {
    from.succ[from.succ.indexOf(b)] = to;
    to.pred.push(from);
  }
  b.pred.length = 0;
}

/** Returns whether another turn may find more. */
export function shareTails(m: Machine): boolean {
  const blocks = m.blocks;
  blocks.forEach((b, k) => void (b.index = k));
  const falls = (from: MBlock, to: MBlock): boolean => from.index + 1 === to.index && from.isCold === to.isCold;
  const jumps = (b: MBlock): int => (b.end.form === Form.Jump && !falls(b, b.succ[0]) ? 1 : 0);
  const groups = new Map<int, MBlock[]>();
  for (const b of blocks) {
    if (b.index === 0 || b.code.length < 2 || b.end.form === Form.Table) continue;
    const last = b.code[b.code.length - 2];
    let key = (b.end.form * 64 + last.form) ^ (last.disp << 12) ^ (last.x << 20);
    for (const s of b.succ) key = Math.imul(key, 31) ^ s.index;
    if (groups.has(key)) groups.get(key)!.push(b);
    else groups.set(key, [b]);
  }
  /** By block: the one that has got what it has ended with. */
  const rest = new Map<MBlock, MBlock>();
  const cut = (b: MBlock, count: int): MBlock => {
    if (count === b.code.length) return b;
    const it = new MBlock(b.index, b.of, b.frequency, b.isCold);
    it.hasFrame = b.hasFrame;
    it.code = b.code.splice(b.code.length - count);
    for (const one of b.code) if (one.form === Form.SetUp || one.form === Form.TearDown) it.hasFrame = one.form === Form.SetUp;
    it.succ = b.succ.slice();
    it.chance = b.chance;
    for (const s of it.succ) s.pred[s.pred.indexOf(b)] = it;
    b.code.push(new M(Form.Jump, 0, 0));
    b.succ = [it];
    it.pred.push(b);
    rest.set(b, it);
    return it;
  };
  const rank = (b: MBlock): int => (b.isCold ? 2 : 0) + (b.succ.length === 1 ? jumps(b) : 0);
  let did = false;
  for (const all of groups.values()) {
    if (all.length < 2) continue;
    const kept: MBlock[] = [];
    for (const b of all.sort((x, y) => rank(x) - rank(y) || y.code.length - x.code.length || x.index - y.index)) {
      let [best, most] = [b, 1];
      for (const it of kept.slice(-MOST_COMPARED)) {
        const count = it.succ.length === b.succ.length && it.succ.every((s, k) => s === b.succ[k]) ? sameAtEnd(m, b, it) : 0;
        if (count > most) [best, most] = [it, count];
      }
      const isWhole = most === b.code.length;
      const added = (isWhole && !b.pred.some(from => falls(from, b)) ? 0 : 1) + jumps(best) - jumps(b) + (b.succ.length > 1 ? 1 : 0);
      if (best === b || b.endOfLoop !== null || (added > 0 && (isOften(m, b) || !isWorthAJump(b, most)))) {
        kept.push(b);
        continue;
      }
      const to = cut(best, most);
      kept[kept.indexOf(best)] = to;
      to.frequency += b.frequency;
      for (const s of b.succ) s.pred.splice(s.pred.indexOf(b), 1);
      b.code.length -= most;
      b.code.push(new M(Form.Jump, 0, 0));
      b.succ = [to];
      if (isWhole) retarget(b, to);
      else to.pred.push(b);
      did = true;
    }
  }
  if (!did) return false;
  const all: MBlock[] = [];
  const lastOf = blocks.map(b => {
    for (let it: MBlock | undefined = b; it !== undefined; it = rest.get(it)) if (it.pred.length > 0 || it.index === 0) all.push(it);
    return all[all.length - 1];
  });
  for (const b of all) if (b.endOfLoop !== null) b.endOfLoop = lastOf[b.endOfLoop!.index];
  m.blocks = all;
  return true;
}
