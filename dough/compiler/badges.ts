"use dough";
// This comes after the proof, so it is trusted. See "Badges" in nucleus/README.md.
import { K } from "./ast.ts";
import type { Emitter } from "./emit.ts";
import { Ins, Place } from "./ir.ts";
import { TK } from "./types.ts";

export const OF_BADGES = ["award", "badgeOf", "isShowing", "seemsShowing", "showing", "pinOn"];

/** What comes ahead of the operands. */
export function aboutBadge(e: Emitter, ins: Ins): string[] {
  const c = e.p.badged, from = ins.args[0].type;
  const fail = (what: string): never => e.p.fail("class", what, ins.askedIn ?? e.module, ins.askedIn === null ? ins.pos : ins.askedAt);
  if (c === null || (ins.dst?.type.kind !== TK.Bool && ins.ty !== c.type)) return fail("This is for the class that is Badged");
  if (c.subs.length > 0 || c.tail === null || c.isValue || c.isShared || c.isDeclared || e.p.guest?.hostedAs(c)) fail("What is Badged has a Tail, and nothing extends it");
  if (ins.name === "pinOn") return [];
  if (ins.name === "award" || ins.name === "badgeOf") return [e.l.struct(c)];
  if (from.kind !== TK.Any && (from.kind !== TK.Class || from.cls!.isValue)) fail("This looks at a value or an instance");
  return [from.kind !== TK.Any ? "1" : (ins.name === "isShowing" ? "IS_CELL(" : "SEEMS_CELL(") + e.atom(ins.args[0]) + ")"];
}

/** A field of an instance, a store to which takes the badge off. */
export function sheds(place: Place): boolean {
  const mark = place.projs.at(-1)?.field?.decl?.c;
  return mark?.kind === K.TRef && mark.str === "Sheds" && place.deref && place.projs.length === 1 && place.base.type.kind === TK.Class;
}
