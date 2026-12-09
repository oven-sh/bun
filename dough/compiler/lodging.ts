"use dough";
// This comes after the proof, so it is trusted. See "Lodgers" in nucleus/README.md.
import type { Emitter } from "./emit.ts";
import { Ins, Op, Place, Var } from "./ir.ts";
import type { Layout } from "./layout.ts";
import { isRef } from "./program.ts";
import { ClassInfo, Field, TK } from "./types.ts";

export function mayLodge(f: Field | null): boolean {
  return f !== null && isRef(f.decl?.c ?? null, "Lodging") && f.type.kind === TK.Array;
}

/** How many have the numbers after its own. They have its methods. */
export function lodgersOf(c: ClassInfo): int {
  return c.subs.filter(it => it.lodges && it.cid > c.cid && it.cid <= c.lastCid).length;
}

/** The field that its list begins in. It is the last of the cell. */
export function roomOf(l: Layout, c: ClassInfo): Field {
  const [own, lists] = [c.fields.filter(f => f.owner === c), c.fields.filter(mayLodge)];
  const [room, list] = [own.at(0)?.type, lists.at(0)?.type];
  const isPlain = c.subs.length === 0 && c.tail === null && !c.isValue && !c.isShared && !c.isDeclared && !c.isStage && !c.needsFace && l.p.guest === null;
  const fits = own.length === 1 && lists.length === 1 && own[0].isPinned && list!.kind === TK.Array && list!.room === 0 && room!.elem === list!.elem && room!.room > 0 && room!.room % 2 === 0;
  if (!isPlain || !fits || l.sizeOf(list!.elem!) !== 8 || !l.p.types.isCopy(list!.elem!) || l.hasTurns(list!.elem!)) l.p.fail("class", "What Lodges adds room for an even number of words to a class with one Lodging list of them, and nothing extends it", c.module!, c.decl!.pos);
  return own[0];
}

/** Where the room begins, if nothing follows it. */
export function wayToRoom(l: Layout, c: ClassInfo): string {
  const [room, at] = [roomOf(l, c), "__builtin_offsetof(" + l.struct(c) + "," + l.fieldName(roomOf(l, c)) + ")"];
  return at + "+0*sizeof(char[" + at + "%16==0&&" + at + "+" + 8 * room.type.room + "==" + l.sizeOfCell(c) + "?1:-1])";
}

/** Both are fields of one instance. */
export function mustLodgeAtHome(e: Emitter, ins: Ins): void {
  const placeOf = (v: Var): Place | null => {
    const o = e.origin(v), it = o.defs === 1 && o.def?.op === Op.Borrow ? o.def.place! : null;
    return it !== null && it.deref && it.projs.length === 1 && it.base.type.kind === TK.Class && e.origin(it.base).defs === 1 ? it : null;
  };
  const [list, room] = [placeOf(ins.args[0]), placeOf(ins.args[1])], c = room?.projs[0].field?.owner;
  const isAtHome = list !== null && room !== null && c?.lodges === true && e.origin(list.base) === e.origin(room.base) && mayLodge(list.projs[0].field) && room.projs[0].field === roomOf(e.l, c);
  if (!isAtHome) e.p.fail("class", "This takes the list and the room of an instance that Lodges", ins.askedIn ?? e.module, ins.askedIn === null ? ins.pos : ins.askedAt);
}
