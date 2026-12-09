// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, latin1, u64 } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import { Buf, encodeUtf16 } from "./own/buf.ts";
import { bytesOf16, bytesOf64, twoBytes } from "../rust/buf.ts";
import { allFrom } from "../rust/lists.ts";
import { A_CAS_N, A_FETCH_ADD, A_LOAD_N, A_STORE_N, A_XCHG_N, C_EQ } from "./constants.ts";
import { I32, I64, KPTR } from "./constants-2.ts";
import { NOP, Q_CONST, RELAXED, RELEASE, STR } from "./constants-3.ts";
import { S_BOOL_CAS, S_BRT, S_RELEASE, S_TAS, S_VAL_CAS, T_BOOL, T_CHAR, T_VOID } from "./constants-4.ts";
import { Ex } from "./records-2.ts";
import { Holds } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { BYTES___CFCONSTANTSTRINGCLASSREFEREN } from "./literals-2.ts";
import { ATOMIC_BUILTIN_TABLE } from "./tables.ts";
import { tokK } from "./lex.ts";
import { label, place, stmt } from "./stmt.ts";
import { callOfGeneric } from "./intrinsic-generic.ts";
import { vtOf } from "./ir.ts";
import { err } from "./pp.ts";
import { gaddr, iconst, load, loadAtomic, memx, rvx, store, storeAtomic } from "./expr.ts";
import { bin, cmp, rv, stash } from "./expr-2.ts";
import { conv, discard, tuExt } from "./expr-3.ts";
import { assign } from "./expr-4.ts";
import { stringBytes } from "./expr-5.ts";
import { kind, ptrTo, withoutAtomic } from "./types.ts";
import { linkGlobal, linkWrite } from "./link.ts";
import { defines, linkAddress, linkPlace, linkPointer, linkString } from "./link-2.ts";
import { arg, keptArg, keptPointerArg } from "./builtin.ts";
import { atomic, cas, dropArgs, orderArg } from "./builtin-2.ts";

/** The first argument has been read. */
export function atomicBuiltin(tu: Tu, id: u32, b: u32, p: Ex): Ex {
  const ty = withoutAtomic(tu, tu.types[p.ty >>> 2].base);
  const mt = tu.types[ty >>> 2].mt;
  if (mt > I64 || kind(tu, ty) > KPTR) return callOfGeneric(tu, id, [p]);
  switch (b) {
    case A_LOAD_N: {
      const n = orderArg(tu) === RELAXED ? load(tu, mt, p.n, true) : loadAtomic(tu, mt, p.n);
      return rvx(n, ty);
    }
    case A_STORE_N: {
      const v = arg(tu);
      const order: i64 = orderArg(tu);
      const v2 = conv(tu, v, ty);
      const n = order === RELAXED ? store(tu, mt, p.n, v2, true) : storeAtomic(tu, mt, p.n, v2, order === RELEASE);
      return rvx(n, T_VOID);
    }
    case A_XCHG_N:
    case S_TAS: {
      const v = arg(tu);
      dropArgs(tu);
      return atomic(tu, p, v, NOP);
    }
    case A_CAS_N: {
      const e = keptPointerArg(tu);
      const d = keptArg(tu);
      dropArgs(tu);
      const want = rv(tu, memx(e.n, ty)).n;
      const want2 = stash(tu, want);
      const d2 = conv(tu, d, ty);
      const d3 = stash(tu, d2);
      const old = cas(tu, p, want2, d3);
      const ok = cmp(tu, C_EQ, old, want2);
      const done = label(tu);
      stmt(tu, S_BRT, 0, ok, done);
      const s = assign(tu, memx(e.n, ty), rvx(old, ty));
      discard(tu, s);
      place(tu, done);
      return rvx(ok, T_BOOL);
    }
    case S_BOOL_CAS:
    case S_VAL_CAS: {
      const e = keptArg(tu);
      const d = keptArg(tu);
      dropArgs(tu);
      const e2 = conv(tu, e, ty);
      const d2 = conv(tu, d, ty);
      const e3 = stash(tu, e2);
      const d3 = stash(tu, d2);
      const old = cas(tu, p, e3, d3);
      return b === S_VAL_CAS ? rvx(old, ty) : rvx(cmp(tu, C_EQ, old, e3), T_BOOL);
    }
    case S_RELEASE: {
      dropArgs(tu);
      const zero = iconst(tu, vtOf(mt), 0n);
      return rvx(storeAtomic(tu, mt, p.n, zero, true), T_VOID);
    }
    default: {
      const i = b - A_FETCH_ADD;
      const op = ATOMIC_BUILTIN_TABLE[i % 5];
      const v = keptArg(tu);
      dropArgs(tu);
      const old = atomic(tu, p, v, op);
      if ((0 + Math.trunc(i / 5)) % 2 === 0) return old;
      const v2 = conv(tu, v, ty);
      const vt = vtOf(mt);
      const n = bin(tu, op, vt, old.n, v2);
      return rvx(mt < I32 ? tuExt(tu, mt, n) : n, ty);
    }
  }
}

export function stringOfCoreFoundation(tu: Tu): Ex {
  "use cold";
  let bytes: Buf = new Buf();
  if (tokK(tu.tok) !== STR || stringBytes(tu, bytes) !== T_CHAR) return err(tu, "string required");
  let len: usize = bytes.length - 1;
  const to = len;
  const isAscii = allFrom(0, to, i => {
    const it = bytes.room[i];
    return it >= 1 && it <= 127;
  });
  if (!isAscii) {
    const text = latin1(bytes.bytes());
    const all = encodeUtf16(text);
    const all2 = new Buf();
    for (const part of all) {
      const all3 = bytesOf16(part);
      for (const item of all3) {
        all2.push(item);
      }
    }
    bytes = all2;
    len = 0 + Math.trunc(bytes.length / 2) - 1;
  }
  const l = tu.g.link;
  const text = linkString(l, bytes.bytes(), 2n - u64(bitOf(isAscii)));
  const g = linkGlobal(l, bytesOf(`CFSTR ${text} ${isAscii}`), false);
  if (!defines(l, g)) {
    linkPlace(l, g, 32n, 8n, tu.initDepth, Holds.Variables);
    const at = int((linkAddress(l, g) - l.base) & 0xffffffffn);
    const class_ = linkGlobal(l, BYTES___CFCONSTANTSTRINGCLASSREFEREN, false);
    linkPointer(l, at, class_, 0n);
    linkWrite(l, at + 8, twoBytes(isAscii ? 200 : 208, 7));
    linkPointer(l, at + 16, 0, i64(text));
    linkWrite(l, at + 24, bytesOf64(u64(len)));
  }
  const ty = ptrTo(tu, T_VOID | Q_CONST);
  return rvx(gaddr(tu, g, 0n), ty);
}
