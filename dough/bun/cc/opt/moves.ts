// Moves that happen at once are put in an order.
import { ctz64, u64 } from "dough";
import { fits32 } from "./ir.ts";
import { bit, but, Form, M, Machine, one, R, UPPER } from "./machine.ts";

/** A place is a register, or `R.Memory` plus the number of a home. */
export const ANEW = -1;

export class Moves {
  private readonly to: i32[] = [];
  private readonly from: i32[] = [];
  private readonly value: i32[] = [];
  /** Of what arrives. */
  private readonly size: u8[] = [];
  /** By place: how many moves are yet to read it. */
  private readonly readers: Int32Array;

  constructor(private readonly m: Machine) {
    this.readers = new Int32Array(R.Memory + m.sizeOfHome.length + 1);
  }

  get isEmpty(): boolean {
    return this.to.length === 0;
  }

  /** Where it is if it is in no register. */
  placeOf(v: i32): i32 {
    return this.m.remake[v] !== null ? ANEW : R.Memory + this.m.home[v];
  }

  add(to: i32, from: i32, v: i32, as: i32 = v): void {
    if (to === from) return;
    this.to.push(to);
    this.from.push(from);
    this.value.push(v);
    this.size.push(this.m.sizeOf(as));
    if (from >= 0) this.readers[from]++;
  }

  cancel(to: i32): void {
    const k = this.to.indexOf(to);
    if (k < 0) return;
    this.readers[this.from[k]]--;
    this.remove(k);
  }

  private with(form: Form, v: i32, r: i32, isResult: boolean): M {
    const it = new M(form, 0, 0);
    this.m.reg[(isResult ? this.m.def(it, v) : this.m.use(it, v)).at] = r;
    return it;
  }

  load(r: i32, from: i32, v: i32): M {
    const it = this.with(Form.Reload, v, r, true);
    it.x = from - R.Memory;
    return it;
  }

  store(to: i32, r: i32, v: i32): M {
    const it = this.with(Form.Spill, v, r, false);
    it.x = to - R.Memory;
    return it;
  }

  private pair(form: Form, to: i32, v: i32, from: i32, other: i32): M {
    const it = this.m.use(this.with(form, v, to, true), other);
    this.m.reg[it.at + 1] = from;
    return it;
  }

  private perform(k: int, spare: u64, out: M[]): void {
    const [to, from, v] = [this.to[k], this.from[k], this.value[k]];
    if (from >= 0) this.readers[from]--;
    if (to < R.Memory) out.push(from >= 0 && from < R.Memory ? this.pair(Form.Copy, to, v, from, v) : this.load(to, from, v));
    else if (from >= 0 && from < R.Memory) out.push(this.store(to, from, v));
    else {
      const [recipe, fitting] = [this.m.remake[v], spare & this.m.kindOf(this.m.isVector(v))];
      const isNumber = recipe !== null && from < 0 && recipe.form === Form.Const && (this.size[k] === 4 || fits32(recipe.imm));
      if (fitting !== 0n && !isNumber) return void out.push(this.load(ctz64(fitting), from, v), this.store(to, ctz64(fitting), v));
      const it = this.with(Form.Transfer, v, R.Memory, false);
      it.x = to - R.Memory;
      it.symbol = from - R.Memory;
      it.size = isNumber ? this.size[k] : 8;
      const through = this.m.isArm64 ? 0n : but(spare & this.m.kindOf(true), UPPER);
      if (from >= 0 && !this.m.isVector(v) && through !== 0n) it.clobbers = bit(ctz64(through));
      this.m.pushes ||= !isNumber && it.clobbers === 0;
      out.push(it);
    }
  }

  private remove(k: int): void {
    const last = this.to.length - 1;
    this.to[k] = this.to[last];
    this.from[k] = this.from[last];
    this.value[k] = this.value[last];
    this.size[k] = this.size[last];
    this.to.length = this.from.length = this.value.length = this.size.length = last;
  }

  private redirect(from: i32, now: i32): void {
    for (let k = 0; k < this.from.length; k++) if (this.from[k] === from) this.from[k] = now;
    this.readers[now] += this.readers[from];
    this.readers[from] = 0;
  }

  /** All that are left go in circles. Returns the registers that now have what they are to get. */
  private breakCircle(spare: u64, out: M[], isCold: boolean): u64 {
    const [to, from, v] = [this.to[0], this.from[0], this.value[0]];
    const other = this.value[this.from.indexOf(to)];
    const isDirect = to < R.Memory && from < R.Memory;
    // An exchange is shorter than three moves, and slower.
    const fitting = 
      spare & this.m.kindOf(this.m.isVector(other)) & (isDirect && to < this.m.file.firstVector ? (isCold ? 0n : this.m.file.notSaved) : spare);
    if (isDirect && fitting === 0n) {
      out.push(this.pair(Form.Swap, to, v, from, other));
      this.readers[from]--;
      this.remove(0);
      const scratch = this.readers.length - 1;
      this.redirect(from, scratch);
      this.redirect(to, from);
      this.redirect(scratch, to);
      let settled = one(to);
      for (let k = this.to.length - 1; k >= 0; k--) {
        if (this.to[k] !== this.from[k]) continue;
        settled |= one(this.to[k]);
        this.readers[this.from[k]]--;
        this.remove(k);
      }
      return settled;
    }
    const aside = fitting !== 0n ? ctz64(fitting) : R.Memory;
    if (aside === R.Memory) this.m.sizeOfHome[0] = Math.max(this.m.sizeOfHome[0], this.m.sizeOf(other), 8);
    this.add(aside, to, other);
    this.perform(this.to.length - 1, spare, out);
    this.remove(this.to.length - 1);
    this.redirect(to, aside);
    return 0n;
  }

  private unread(among: u64): u64 {
    for (let left = among; left !== 0n; left &= left - 1n) if (this.readers[ctz64(left)] > 0) among = but(among, one(ctz64(left)));
    return among;
  }

  /** `idle`: registers that hold nothing that counts, apart from these moves. Memory comes first, while there are registers to help. */
  flush(idle: u64, out: M[], isCold: boolean): void {
    let spare = idle;
    for (const to of this.to) if (to < R.Memory) spare |= one(to);
    while (this.to.length > 0) {
      let [next, isStuck] = [-1, true];
      for (let turn = 0; turn < 2; turn++) {
        for (let k = 0; k < this.to.length;) {
          const isDirect = this.from[k] >= 0 && this.from[k] < R.Memory;
          if (this.readers[this.to[k]] > 0 || this.to[k] < R.Memory || (turn === 0 && !isDirect)) k++;
          else {
            this.perform(k, isDirect ? 0n : this.unread(spare), out);
            this.remove(k);
            isStuck = false;
          }
        }
      }
      for (let k = 0; k < this.to.length; k++)
        if (this.readers[this.to[k]] === 0 && this.to[k] < R.Memory && (next < 0 || this.from[k] >= R.Memory)) next = k;
      if (!isStuck) continue;
      if (next < 0) spare = but(spare, this.breakCircle(this.unread(spare), out, isCold));
      else {
        spare = but(spare, one(this.to[next]));
        this.perform(next, 0n, out);
        this.remove(next);
      }
    }
  }
}
