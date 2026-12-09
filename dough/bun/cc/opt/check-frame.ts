// Finds out whether the allocator has left the instructions as they were, and whether all has its own place in the frame.
import type { Fn } from "./ir.ts";
import { Base, bit, Form, M, Machine, Mf, needsFrame, R, WORDS_OF_BOUND } from "./machine.ts";

const isAdded = (it: M): boolean => it.form === Form.Copy || (it.form >= Form.Reload && it.form <= Form.TearDown);

/** What tells in which order it takes its operands. */
const wayOf = (it: M): int => (it.form === Form.Cmov ? it.x : it.fl & Mf.Swapped);

export class Selected {
  private readonly code: M[][];
  private readonly ways = new Map<M, int>();
  private readonly values: i32[];
  private readonly recipes: (M | null)[];
  private readonly changes: u32;

  constructor(m: Machine) {
    this.code = m.blocks.map(b => b.code.slice());
    for (const b of m.blocks) for (const it of b.code) this.ways.set(it, wayOf(it));
    this.values = m.value.slice();
    this.recipes = m.remake.slice();
    this.changes = m.changes;
  }

  private hasItsValues(m: Machine, it: M): boolean {
    const a = it.at + it.defs;
    const was = this.values;
    const isSwapped = (it.fl & Mf.Commutes) !== 0 && m.value[a] !== was[a];
    for (let n = it.at; n < it.at + it.count; n++)
      if (m.value[n] !== was[isSwapped && (n === a || n === a + 1) ? 2 * a + 1 - n : n]) return false;
    if (it.form !== Form.Cmov && (it.defs > 0 || it.base !== Base.None)) return true;
    return isSwapped === (wayOf(it) !== this.ways.get(it)) || was[a] === was[a + 1];
  }

  faults(m: Machine): string[] {
    const found: string[] = [];
    this.code.forEach((was, k) => {
      const now = m.blocks[k].code.filter(it => !isAdded(it));
      if (now.length !== was.length || now.some((it, n) => it !== was[n] || !this.hasItsValues(m, it)))
        found.push(`block ${k} has other instructions`);
    });
    if (this.recipes.some((it, v) => it !== m.remake[v])) found.push("a value is made anew in another way");
    if ((this.changes & ~m.changes) !== 0) found.push("what it calls changes more registers than the callers are told");
    return found;
  }
}

export function faultsOfFrame(m: Machine, fn: Fn): string[] {
  const [homes, slots, found] = [new Set<i32>(), new Set<i32>(), [] as string[]];
  let [calls, pushed, changes] = [false, 0, 0];
  const address = (base: Base, symbol: i32): void => void (base === Base.Slot && slots.add(symbol));
  for (const b of m.blocks) {
    for (const it of b.code) {
      const from = it.form === Form.Reload ? it.x : it.form === Form.Transfer ? it.symbol : 0;
      if (from < 0) address(m.remake[m.value[it.at]]!.base, m.remake[m.value[it.at]]!.symbol);
      else if (from > 0) homes.add(from);
      if (it.form === Form.Spill || it.form === Form.Transfer) homes.add(it.x);
      if (!isAdded(it) && it.form !== Form.Insn) address(it.base, it.symbol);
      for (let k = 0; it.form === Form.Insn && k < it.disp; k++)
        address(m.bounds[it.symbol + 7 + k * WORDS_OF_BOUND], m.bounds[it.symbol + 8 + k * WORDS_OF_BOUND]);
      for (let n = it.at; n < it.at + it.count; n++) {
        if (it.form === Form.SetUp || (!isAdded(it) && m.reg[n] === R.Memory && m.value[n] !== 0 && m.remake[m.value[n]] === null))
          homes.add(m.home[m.value[n]]);
        if (n < it.at + it.defs || it.form === Form.Swap) changes |= bit(m.reg[n]);
      }
      changes |= it.clobbers;
      calls ||= needsFrame(it);
      if (it.base === Base.Aside && m.frame !== m.extent && (it.form === Form.Call || fn.slots.some(s => s.escapes)))
        found.push("it pushes where values are");
      if (it.form === Form.SetUp) pushed = Math.max(pushed, it.count * 8);
    }
  }
  const taken = new Uint8Array(m.extent);
  const take = (what: string, at: int, size: int, align: int): void => {
    const isAligned = align > 16 ? at % align === 0 : (at - m.extent + (m.room === 0 && !(m.isArm64 && m.beginsAligned) ? 24 : 16)) % align === 0;
    if (at < 0 || at + size > taken.length || !isAligned || taken.subarray(at, at + size).includes(1))
      found.push(`${what} has no place of its own`);
    else taken.fill(1, at, at + size);
  };
  take("what is passed", 0, m.outgoing, 8);
  if (m.hasFramePointer) take("the frame pointer", m.extent - 8, 8, 8);
  for (const k of homes) take(`home ${k}`, m.placeOfHome[k], m.sizeOfHome[k], Math.min(m.sizeOfHome[k], 16));
  for (const k of slots) take(`object ${k}`, m.placeOfSlot[k], fn.slots[k].size, fn.slots[k].align);
  if (m.frame !== m.extent && (calls || m.pushes || m.hasFramePointer || m.extent > 128 || m.frame !== pushed))
    found.push("the frame is too small");
  if (calls && (m.frame + (m.room === 0 && !m.beginsAligned ? 8 : 0)) % 16 !== 0 && m.alignment <= 16)
    found.push("the stack is not aligned");
  if ((changes & ~m.changes) !== 0) found.push("more registers are changed than the callers are told");
  return found;
}
