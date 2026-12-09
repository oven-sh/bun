// What the caller gets back is stored at one place and loaded at few, if that does not happen much more often.
import type { Block } from "./ir.ts";
import { bit, Form, M, Machine, MBlock, needsFrame, R } from "./machine.ts";
import type { Residence } from "./spill.ts";

const AT_MOST = 2;

function aboveAll(blocks: MBlock[], original: int): Block {
  const above = (b: MBlock): Block => (b.index < original ? b.of : b.pred[0].of);
  let at = above(blocks[0]);
  for (const b of blocks) while (!at.dominates(above(b))) at = at.idom;
  return at;
}

/** The only way into a loop, if all that needs a frame lies behind it. */
function findDoor(framed: MBlock[], original: int): MBlock | null {
  const it = framed.find(b => b.index >= original && b.succ[0].of.headsLoop && !b.succ[0].of.loop!.has(b.pred[0].of));
  if (it === undefined) return null;
  const head = it.succ[0].of;
  const isBehind = (b: MBlock): boolean => b === it || head.dominates(b.index < original ? b.of : b.pred[0].of);
  return it.succ[0].pred.every(isBehind) && framed.every(isBehind) ? it : null;
}

/** `top`: what lies above all that needs a frame. */
function storeOnce(m: Machine, where: Residence, v: i32, sites: MBlock[], original: int, top: Block, door: MBlock | null): void {
  const price = sites.reduce<number>((all, b) => all + b.frequency, 0.0);
  let best: Block | null = null;
  for (let at = aboveAll(sites, original); ; at = at.idom) {
    if (at.loop === null && m.blocks[at.order].frequency <= price * AT_MOST) best = at;
    if (at.order === 0 || (at.loop === null && at.dominates(top))) break;
  }
  if (best === null) return;
  const isStore = (it: M): boolean => it.form === Form.Spill && m.value[it.at] === v;
  const store = sites[0].code.find(isStore)!;
  for (const b of sites) b.code = b.code.filter(it => !isStore(it));
  if (door !== null && best.dominates(top) && sites.every(b => b === door || door.succ[0].of.dominates(aboveAll([b], original)))) {
    door.code.unshift(store);
    return where.storeAhead(v, door.succ[0].of);
  }
  m.blocks[best.order].code.splice(best.order === 0 ? 1 : 0, 0, store);
  if (best.order === 0) where.isStoredAtOnce[v] = 1;
  else where.storeAhead(v, best);
}

function writes(m: Machine, it: M, r: int): boolean {
  for (let n = it.at; n < it.at + it.defs; n++) if (m.reg[n] === r) return true;
  return (it.clobbers & bit(r)) !== 0 || (it.form === Form.Swap && m.reg[it.at + 1] === r);
}

/** Nothing but the end of the function uses it. */
function loadLate(m: Machine, where: Residence, v: i32, original: int): void {
  const lastWrite = (b: MBlock): int => b.code.findLastIndex(it => writes(m, it, m.kept[v]));
  const isLoad = (b: MBlock, at: int): boolean => at >= 0 && b.code[at].form === Form.Reload && m.value[b.code[at].at] === v;
  for (const b of m.blocks.slice(1, original)) {
    if (b.of.headsLoop || !where.isStoredBefore(v, b) || !where.entry[b.index].some(it => it >> 1 === v)) continue;
    const from = b.pred.filter(it => it.succ.length === 1 && isLoad(it, lastWrite(it)));
    const often = from.reduce<number>((all, it) => all + it.frequency, 0.0);
    const isLost = lastWrite(b) >= 0;
    if (from.length === 0 || (!isLost && often * AT_MOST < b.frequency)) continue;
    const loads = from.map(it => it.code.splice(lastWrite(it), 1)[0]);
    if (!isLost) b.code.splice(b.succ.length > 1 ? 0 : b.code.length - 1, 0, loads[0]);
  }
}

/** Room has been made, but nobody has taken it. */
function leaveAlone(m: Machine, where: Residence): void {
  const [enter, arrives] = [m.blocks[0].code[0], new Map<i32, int>()];
  for (let n = enter.at; n < enter.at + enter.defs; n++) arrives.set(m.value[n], m.reg[n]);
  const isOwn = (it: M): boolean => (it.form === Form.Spill || it.form === Form.Reload) && arrives.get(m.value[it.at]) === m.reg[it.at];
  let taken: u32 = ~m.file.leftAlone >>> 0;
  for (const b of m.blocks) {
    for (const all of b.brought) for (const v of all) taken = (taken | bit(arrives.get(v) ?? R.Memory)) >>> 0;
    for (const it of b.code) {
      if (isOwn(it) || it.form === Form.Enter) continue;
      taken = (taken | it.clobbers) >>> 0;
      for (let n = it.at; n < it.at + it.count; n++) {
        const first = arrives.get(m.value[n]) ?? m.reg[n];
        if (first !== m.reg[n]) taken = (taken | bit(first)) >>> 0;
        if (n < it.at + (it.form === Form.Swap ? 2 : it.defs) && m.reg[n] < R.Memory) taken = (taken | bit(m.reg[n])) >>> 0;
      }
    }
  }
  const isIdle = (it: M): boolean => isOwn(it) && (taken & bit(m.reg[it.at])) === 0;
  for (const b of m.blocks) {
    for (const it of b.code) if (isIdle(it)) where.needsRoom[m.value[it.at]] = where.isStoredAtOnce[m.value[it.at]] = 0;
    b.code = b.code.filter(it => !isIdle(it));
  }
}

/** Ahead of the frame. `original`: how many blocks there have been before edges were split. */
export function gatherKept(m: Machine, where: Residence, original: int): void {
  if (m.isStencil || m.comesBack) return;
  const sites = new Map<i32, MBlock[]>();
  const strays = new Set<i32>();
  const framed: MBlock[] = [];
  leaveAlone(m, where);
  for (const b of m.blocks) {
    if (!b.isCold && b.code.some(it => it.form === Form.Spill || needsFrame(it))) framed.push(b);
    for (const it of b.code) {
      if (it.form !== Form.Copy && it.form < Form.Reload) continue;
      for (let n = it.at; n < it.at + it.count; n++) if (m.kept[m.value[n]] >= 0 && m.kept[m.value[n]] !== m.reg[n]) strays.add(m.value[n]);
      const v = it.form === Form.Spill ? m.value[it.at] : 0;
      if (m.kept[v] < 0) continue;
      if (sites.has(v)) sites.get(v)!.push(b);
      else sites.set(v, [b]);
    }
  }
  const top = framed.length === 0 ? m.blocks[0].of : aboveAll(framed, original);
  const door = findDoor(framed, original);
  for (const [v, all] of sites) {
    if (strays.has(v) || m.kept[v] >= m.file.firstVector) continue;
    if (where.isStoredAtOnce[v] === 0) storeOnce(m, where, v, all, original, top, door);
    loadLate(m, where, v, original);
  }
}
