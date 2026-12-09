// Made by tools/from-rust/cc.sh.
import { bitOf, i64 } from "dough";
import { repeated } from "../rust/buf.ts";
import { rotate } from "../rust/lists.ts";
import { AGG, AND, ASM, ATOMIC, A_STACK, CALL, CALL_DIRECT, CALL_MULTI, CALL_PAIR, CMP, CMPXCHG, COPY } from "./constants.ts";
import { FENCE, FRAMEADDR, F_POST, F_TRAP, HAS_CODE, I64, INSN, IR_COMMA, IR_OPAQUE, LADDR, LOAD } from "./constants-2.ts";
import { POSTSET, RMW, SELECT, SETVAR, SPSAVE, STORE } from "./constants-3.ts";
import { S_EVAL, S_JMP, S_LABEL, S_NOP, S_RET2, S_SCOPE, TRAP, VAR, V_ADDR, V_VOLATILE, ZERO } from "./constants-4.ts";
import { FnIr } from "./records-3.ts";
import { SroaPiece } from "./records-6.ts";
import { Tu, Var } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { tuValueOfBytes } from "./vector-lanes.ts";
import { newVar, stmt } from "./stmt.ts";
import { abiParts } from "./abi.ts";
import { cutOf, parts, read, reusable, write } from "./sroa.ts";
import { addOff, comma, iconst, load, mk, mk2, setVar, store, varNode } from "./expr.ts";
import { binWith } from "./expr-2.ts";

export function rewrite(tu: Tu, n: u32): void {
  const d = tu.ir.nodes[n];
  matched: {
    switch (d.op) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case SPSAVE:
      case FRAMEADDR:
      case FENCE:
      case TRAP: {
        break matched;
      }
      case SETVAR:
      case POSTSET: {
        const c = d.b;
        rewrite(tu, c);
        break matched;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
          rewrite(tu, c);
        }
        break matched;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = tu.ir.extra[d.b + i];
            rewrite(tu, c);
          }
          break matched;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = tu.ir.extra[d.b + i];
          rewrite(tu, c);
        }
        break matched;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          rewrite(tu, c);
        }
        break matched;
      }
      case STORE:
      case RMW:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case CMP:
      case IR_COMMA:
      case COPY:
      case ATOMIC:
      case IR_OPAQUE: {
        const all: u32[] = [d.a, d.b];
        for (const c of all) {
          rewrite(tu, c);
        }
        break matched;
      }
    }
    const c = d.a;
    rewrite(tu, c);
  }
  let new_: u32 = 0xffffffff;
  matched2: {
    switch (d.op) {
      case LOAD:
      case STORE:
      case RMW: {
        const x: [u32, u32] | null = cutOf(tu, d.a);
        if (x !== null) {
          const c = x[0];
          const off = x[1];
          let x2: u32;
          if (d.op === LOAD) {
            x2 = read(tu, c, off, d.x);
          } else if (d.op === STORE) {
            x2 = write(tu, c, off, d.x, d.b);
          } else {
            let old: u32 = read(tu, c, off, d.x);
            const post = (d.fl & F_POST) !== 0;
            let first: u32 = 0;
            if (post) {
              const t = newVar(tu, d.ty, 8, 8);
              const next = setVar(tu, t, old);
              const next2 = varNode(tu, t);
              first = next;
              old = next2;
            }
            const v = binWith(tu, d.c & 255, d.ty, (d.c >>> 8) & 255, old, d.b);
            const w = write(tu, c, off, d.x, v);
            const w2 = post ? comma(tu, w, old) : w;
            x2 = comma(tu, first, w2);
          }
          new_ = x2;
        }
        break matched2;
      }
      case COPY:
      case ZERO: {
        const to: [u32, u32] | null = cutOf(tu, d.a);
        const from: [u32, u32] | null = d.op === COPY ? cutOf(tu, d.b) : null;
        done: {
          if (to !== null) {
            const c = to[0];
            const off = to[1];
            if (d.op === ZERO) {
              new_ = parts(tu, c, off, d.c, (s: Tu, at: u32, mt: u8): u32 => {
                const v = tuValueOfBytes(s, mt, repeated(d.b & 255, 64));
                return write(s, c, at, mt, v);
              });
              break done;
            }
          }
          if (to !== null && from !== null) {
            const c = to[0];
            const off = to[1];
            const c2 = from[0];
            const off2 = from[1];
            new_ = parts(tu, c, off, d.c, (s: Tu, at: u32, mt: u8): u32 => {
              const v = read(s, c2, off2 + at - off, mt);
              return write(s, c, at, mt, v);
            });
          } else if (to !== null && from === null) {
            const c = to[0];
            const off = to[1];
            const x: [u32, u32] = reusable(tu, d.b);
            const first = x[0];
            const a = x[1];
            new_ = parts(tu, c, off, d.c, (s: Tu, at: u32, mt: u8): u32 => {
              const a2 = addOff(s, a, i64(at - off));
              const v = load(s, mt, a2, false);
              return write(s, c, at, mt, v);
            });
            new_ = comma(tu, first, new_);
          } else if (to === null && from !== null) {
            const c = from[0];
            const off = from[1];
            const x: [u32, u32] = reusable(tu, d.a);
            const first = x[0];
            const a = x[1];
            new_ = parts(tu, c, off, d.c, (s: Tu, at: u32, mt: u8): u32 => {
              const a2 = addOff(s, a, i64(at - off));
              const v = read(s, c, at, mt);
              return store(s, mt, a2, v, false);
            });
            new_ = comma(tu, first, new_);
          }
        }
        break matched2;
      }
      case CALL: {
        if ((d.x & (CALL_MULTI | CALL_PAIR)) === CALL_MULTI) {
          const c = tu.ir.vars[tu.ir.extra[d.b + 2]].addrs;
          if (c !== 0) {
            const all = abiParts(tu.ir.extra[d.b + 3] & 255);
            const second: [u32, u8] | null = 1 < all.length ? all[1] : null;
            const lo = pieceAt(tu, c - 1, 0);
            const hi = pieceAt(tu, c - 1, second !== null ? second[0] : 8);
            const at = d.b + 2;
            tu.ir.extra[at] = lo;
            const at8 = d.b + 3;
            tu.ir.extra[at8] = (tu.ir.extra[at8] | (hi << 8)) >>> 0;
            tu.ir.nodes[n] = tu.ir.nodes[n].withX(tu.ir.nodes[n].x | CALL_PAIR);
          }
          break matched2;
        }
        break;
      }
    }
  }
  if (new_ !== 0xffffffff) {
    tu.ir.nodes[n] = tu.ir.nodes[new_];
    return;
  }
  countRegistersAgain(tu, n);
}

export function countRegistersAgain(tu: Tu, n: u32): void {
  "use inline";
  const d = tu.ir.nodes[n];
  let most: u8 = 0;
  let twice: boolean = false;
  let fl: u8 = 0;
  matched: {
    switch (d.op) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case SPSAVE:
      case FRAMEADDR:
      case FENCE:
      case TRAP: {
        break matched;
      }
      case SETVAR:
      case POSTSET: {
        const c = d.b;
        const k = tu.ir.nodes[c].fl >> 4;
        twice = k === most || (twice && k < most);
        most = Math.max(most, k);
        fl |= tu.ir.nodes[c].fl & F_TRAP;
        break matched;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
          const k = tu.ir.nodes[c].fl >> 4;
          twice = k === most || (twice && k < most);
          most = Math.max(most, k);
          fl |= tu.ir.nodes[c].fl & F_TRAP;
        }
        break matched;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = tu.ir.extra[d.b + i];
            const k = tu.ir.nodes[c].fl >> 4;
            twice = k === most || (twice && k < most);
            most = Math.max(most, k);
            fl |= tu.ir.nodes[c].fl & F_TRAP;
          }
          break matched;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = tu.ir.extra[d.b + i];
          const k = tu.ir.nodes[c].fl >> 4;
          twice = k === most || (twice && k < most);
          most = Math.max(most, k);
          fl |= tu.ir.nodes[c].fl & F_TRAP;
        }
        break matched;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          const k = tu.ir.nodes[c].fl >> 4;
          twice = k === most || (twice && k < most);
          most = Math.max(most, k);
          fl |= tu.ir.nodes[c].fl & F_TRAP;
        }
        break matched;
      }
      case STORE:
      case RMW:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case CMP:
      case IR_COMMA:
      case COPY:
      case ATOMIC:
      case IR_OPAQUE: {
        const all: u32[] = [d.a, d.b];
        for (const c of all) {
          const k = tu.ir.nodes[c].fl >> 4;
          twice = k === most || (twice && k < most);
          most = Math.max(most, k);
          fl |= tu.ir.nodes[c].fl & F_TRAP;
        }
        break matched;
      }
    }
    const c = d.a;
    const k = tu.ir.nodes[c].fl >> 4;
    twice = k === most || (twice && k < most);
    most = Math.max(most, k);
    fl |= tu.ir.nodes[c].fl & F_TRAP;
  }
  if (d.op !== CALL) {
    tu.ir.nodes[n] = tu.ir.nodes[n].withFl((d.fl & 15) | fl | (Math.max(d.fl >> 4, Math.min(most + bitOf(twice), 15)) << 4));
    return;
  }
}

export function alignedAddress(tu: Tu, v: u32, off: i64): u32 {
  const align = tu.ir.vars[v].align;
  const end = mk(tu, LADDR, I64, 0, 1, v, align - 1, 0);
  const mask = iconst(tu, I64, -i64(align));
  const start = mk2(tu, AND, I64, 0, 0, end, mask, 0);
  tu.ir.nodes[start] = tu.ir.nodes[start].withFl(16);
  return addOff(tu, start, off);
}

export function realignIn(tu: Tu, n: u32): void {
  const d = tu.ir.nodes[n];
  matched: {
    switch (d.op) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case SPSAVE:
      case FRAMEADDR:
      case FENCE:
      case TRAP: {
        break matched;
      }
      case SETVAR:
      case POSTSET: {
        const c = d.b;
        realignIn(tu, c);
        break matched;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
          realignIn(tu, c);
        }
        break matched;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = tu.ir.extra[d.b + i];
            realignIn(tu, c);
          }
          break matched;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = tu.ir.extra[d.b + i];
          realignIn(tu, c);
        }
        break matched;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          realignIn(tu, c);
        }
        break matched;
      }
      case STORE:
      case RMW:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case CMP:
      case IR_COMMA:
      case COPY:
      case ATOMIC:
      case IR_OPAQUE: {
        const all: u32[] = [d.a, d.b];
        for (const c of all) {
          realignIn(tu, c);
        }
        break matched;
      }
    }
    const c = d.a;
    realignIn(tu, c);
  }
  if (!(d.op === VAR || d.op === SETVAR || d.op === POSTSET || d.op === LADDR)) {
    countRegistersAgain(tu, n);
    return;
  }
  if (tu.ir.vars[d.a].addrs === 0 || (d.op === LADDR && d.x !== 0)) return;
  const off: i64 = d.op === LADDR ? i64(d.b | 0) : i64(0);
  const behind = tu.ir.vars[d.a].addrs;
  let address: u32;
  if (behind === 1) {
    address = alignedAddress(tu, d.a, off);
  } else {
    const start = varNode(tu, behind - 1);
    address = addOff(tu, start, off);
  }
  const isVolatile = (tu.ir.vars[d.a].fl & V_VOLATILE) !== 0;
  let new_: u32;
  switch (d.op) {
    case LADDR: {
      new_ = address;
      break;
    }
    case VAR: {
      new_ = load(tu, d.x, address, isVolatile);
      break;
    }
    case SETVAR: {
      new_ = store(tu, d.x, address, d.b, isVolatile);
      break;
    }
    default: {
      const t = newVar(tu, d.ty, 16, 16);
      const old = load(tu, d.x, address, isVolatile);
      const old2 = setVar(tu, t, old);
      const new2 = store(tu, d.x, address, d.b, isVolatile);
      const both2 = comma(tu, old2, new2);
      const again = varNode(tu, t);
      new_ = comma(tu, both2, again);
    }
  }
  tu.ir.nodes[n] = tu.ir.nodes[new_];
}

export function realignInFirst(tu: Tu, count: u32): void {
  for (let i = 0; i < count; i++) {
    const s = tu.ir.stmts[i];
    tu.f.weight = s.pad;
    switch (s.op) {
      case S_NOP:
      case S_LABEL:
      case S_JMP: {
        break;
      }
      case S_SCOPE: {
        tu.f.scope = s.a;
        break;
      }
      case S_RET2: {
        const all: u32[] = [s.a, s.b];
        for (const item of all) {
          realignIn(tu, item);
        }
        break;
      }
      default: {
        realignIn(tu, s.a);
      }
    }
  }
}

/** The first of each is wherever the second points to. */
export function leaveBehind(tu: Tu, count: u32, frame: u32, variables: [u32, u32][]): void {
  for (const d of tu.ir.vars) {
    d.addrs = 0;
  }
  for (const item of variables) {
    const v = item[0];
    const pointer = item[1];
    tu.ir.vars[v].addrs = pointer + 1;
  }
  const end = tu.ir.nodes.length;
  for (let n = 0; n < end; n++) {
    if (tu.ir.nodes[n].op === FRAMEADDR) {
      const new_ = varNode(tu, frame);
      tu.ir.nodes[n] = tu.ir.nodes[new_];
    }
  }
  realignInFirst(tu, count);
  for (const item of variables) {
    const v = item[0];
    const d = tu.ir.vars[v];
    const next = Math.min(d.align, 16);
    d.size = Math.min(d.size, 16);
    d.align = next;
    d.weight = 0;
  }
  for (const d of tu.ir.vars) {
    d.same = 0;
  }
}

/** The frame is aligned to 16 bytes. What wants more gets room to move in. */
export function realign(tu: Tu, f: FnIr): void {
  tu.realigned.length = 0;
  const wantsMore = (d: Var): boolean => d.align > 16 && (d.fl & V_ADDR) !== 0;
  if (!tu.ir.vars.some(x => wantsMore(x))) return;
  const old = tu.ir.stmts.length;
  tu.f.scope = f.scope0;
  tu.f.weight = 16;
  const count = f.nparams;
  for (let i = 0; i < count; i++) {
    const at = f.params + i * 4;
    const v = tu.ir.extra[at + 0];
    const place = tu.ir.extra[at + 1];
    const off = tu.ir.extra[at + 2];
    const mt = tu.ir.extra[at + 3];
    if (place >= A_STACK) {
      tu.ir.vars[v].align = Math.min(tu.ir.vars[v].align, 16);
    } else if (wantsMore(tu.ir.vars[v])) {
      const t = newVar(tu, mt & 255, Math.max(MT_SIZE[mt], 8), 16);
      const lhs = 0;
      tu.ir.extra[at] = t;
      const at7 = at + 2;
      tu.ir.extra[at7] = lhs;
      const to = alignedAddress(tu, v, i64(off));
      const value = varNode(tu, t);
      const s = store(tu, mt & 255, to, value, false);
      stmt(tu, S_EVAL, 0, s, 0);
    }
  }
  const end = tu.ir.vars.length;
  for (let v = 1; v < end; v++) {
    const d = tu.ir.vars[v].copy();
    if (d.mt === AGG && (wantsMore(d) || wantsMore(tu.ir.vars[d.same]))) tu.ir.vars[v].same = 0;
    const next = bitOf(wantsMore(d));
    tu.ir.vars[v].addrs = next;
    if (wantsMore(d)) tu.realigned.push(v);
  }
  realignInFirst(tu, f.stmt1);
  for (const v of tu.realigned) {
    const d = tu.ir.vars[v];
    d.mt = AGG;
    d.size = d.size + d.align;
    d.align = 16;
  }
  const n = tu.ir.stmts.length;
  rotate(tu.ir.stmts, 0, n, old);
  f.stmt1 = n;
  f.var1 = tu.ir.vars.length;
  f.node1 = tu.ir.nodes.length;
}

export function pieceAt(tu: Tu, c: u32, off: u32): u32 {
  const cut = tu.cuts[c].copy();
  const from = cut.first;
  const to = from + cut.count;
  let found: SroaPiece | null = null;
  for (let i = from; i < to; i++) {
    const item = tu.pieces[i];
    if (item.off === off) {
      found = item;
      break;
    }
  }
  const v = found !== null ? found.var_ : 0;
  tu.ir.vars[v].weight += tu.f.weight;
  return v;
}
