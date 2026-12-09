// Where a stencil names registers is what differs if they are others. See ../spools.ts.
import { load32 } from "dough";
import type { Emitted } from "../emit.ts";
import { Hole, Mend, SHIFT_OF_MEND } from "../holes.ts";
import { Base, bit, Machine, R } from "../machine.ts";
import { changedIn, NAMEABLE_ON_ARM64, Spool } from "../spools.ts";
import { Refused } from "../variables.ts";
import * as N from "./neon.ts";
import { FAR, FIRST_VECTOR, realOf, X } from "./words.ts";

const FIELDS = [0, 5, 10, 16];
const FIRST = 4;
/** As nucleus/arm64.h tells it, but for what is loaded from the code */
const goesFar = (word: int): boolean =>
  (word & 0x0a000000) === 0x08000000 && (word & 0x3b000000) !== 0x18000000 && [realOf(FAR), X.Value].includes((word >> 5) & 31);

export function unlessFar(it: Emitted): Emitted {
  for (let at = 0; at < it.pool; at += 4) if (goesFar(load32(it.bytes, at))) throw new Refused("it would be taken for far");
  return it;
}

const WITH_LANE = [N.EXTRACT, N.EXTRACT | N.Q, N.INSERT, N.INSERT_LANE, N.LANE_ALONE];
const isMove = (word: int): boolean =>
  (word & 0x7fbefc00) === 0x1e260000 || (word & 0xffbffc00) === 0x1e204000 || ((word & ~0x1f03ff) === N.OR && ((word >> 16) & 31) === ((word >> 5) & 31));

/** Where the instruction has the number of a lane or of places, above that how many bits, and whether it counts backwards. 0 if it is not what such stencils say. */
function placeOfNumber(word: int): int {
  const [code, lanes] = [word & ~0x3ff, word & ~0x1f03ff];
  if (lanes === (N.SLIDE | (3 << 11))) return 11 | (15 << 8);
  for (let size = 0; size < 4; size++) {
    const bits = 8 << size;
    if (code === N.left(bits, 3)) return 16 | ((bits - 1) << 8);
    if ((code & ~N.U) === N.right(bits, 3)) return 16 | ((bits - 1) << 8) | (1 << 31);
    if (WITH_LANE.includes(lanes) && (word & 0x1f0000) === N.laneAt(size, 1)) return (17 + size) | ((15 >> size) << 8);
  }
  return 0;
}

function leaveNumberOpen(it: Emitted, unit: int): void {
  const all: int[] = [];
  for (let at = 0; at < it.pool; at += 4) if ((load32(it.bytes, at) & N.KIND) === N.KIND && !isMove(load32(it.bytes, at) | 0)) all.push(at);
  const place = all.length === 1 ? placeOfNumber(load32(it.bytes, all[0]) | 0) : 0;
  if (place === 0) throw new Refused("not one number");
  it.fixes.push(all[0], Base.Hole, (Mend.Byte << SHIFT_OF_MEND) | (Hole.Byte + unit), place);
}

export function withSpools(m: Machine, write: () => Emitted): Emitted {
  const changed = changedIn(m);
  const [own, names] = [m.reg.slice(), m.usable & NAMEABLE_ON_ARM64];
  const renamed = (to: (r: int) => int): Emitted => {
    for (let n = 0; n < own.length; n++) m.reg[n] = own[n] < R.X16 && (names & bit(own[n])) !== 0 ? to(own[n]) & 255 : own[n];
    return write();
  };
  const first = renamed(r => r);
  const before = first.fixes.length;
  const alike = (it: Emitted): Emitted => {
    if (it.bytes.length !== first.bytes.length || it.fixes.some((n, k) => n !== first.fixes[k])) throw new Refused("a register matters");
    return it;
  };
  const firstOfKind = (r: int): int => (r < FIRST_VECTOR ? FIRST : FIRST_VECTOR);
  for (let r = 0; r < R.X16; r++) {
    if ((names & bit(r)) === 0) continue;
    const last = alike(renamed(it => (it === r ? firstOfKind(r) + 7 : it)));
    const differs = realOf(r) ^ realOf(firstOfKind(r) + 7);
    const how = (Mend.Spool << SHIFT_OF_MEND) | ((r & 3) + 1) | (r >= FIRST_VECTOR ? Spool.IsVector : 0);
    const more = (realOf(r) << Spool.ShiftOfOwn) | ((changed & bit(r)) !== 0 ? Spool.Changes : 0);
    for (let at = 0; at < first.pool; at += 4) {
      let bits = load32(first.bytes, at) ^ load32(last.bytes, at);
      for (const by of FIELDS) {
        if (((bits >> by) & 31) !== differs) continue;
        bits ^= differs << by;
        first.fixes.push(at, Base.Hole, how, by | more);
      }
      if (bits !== 0) throw new Refused("a register in an unknown place");
    }
  }
  const other = (r: int): int => firstOfKind(r) + ((r * 3 + 5) & 7);
  const wanted = alike(renamed(other)).bytes;
  const mended = new Int32Array(first.pool >> 2);
  for (let n = before; n < first.fixes.length; n += 4) {
    const [how, add] = [first.fixes[n + 2], first.fixes[n + 3]];
    const r = ((how & Spool.IsVector) !== 0 ? FIRST_VECTOR : FIRST) + (how & 7) - 1;
    mended[first.fixes[n] >> 2] ^= (realOf(r) ^ realOf(other(r))) << (add & 31);
  }
  if (mended.some((it, k) => it !== (load32(first.bytes, k * 4) ^ load32(wanted, k * 4)))) throw new Error("registers are not renamed as they should");
  if (m.numberFrom !== 0) leaveNumberOpen(first, m.numberFrom);
  return first;
}
