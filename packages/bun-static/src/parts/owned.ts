// Where the objects of a function live, as far as borrows.ts has proven that. See "Ownership" in DESIGN.md.

import type { Reg } from "../lower";
import { FUNCTIONS, SHORTCUTS } from "../runtime";

export type Kind = "object" | "array" | "closure" | "cell" | "instance" | "map" | "set" | "string" | "other";
/**
 * frame: each object is dead before the site runs again, and when the function exits or suspends.
 * region: all are dead when the function exits or suspends.
 * caller: it may be part of the result, and belongs to the region of the caller.
 * coroutine: as "frame", but it lives across a suspension.
 */
export type Home = "frame" | "region" | "caller" | "coroutine";
/** A function has up to two variants, in which its caller owns some of what it returns. With 2, a built-in's caller also owns what is new inside of the result. */
export type Depth = 0 | 1 | 2;

export interface Site {
  /** That of its instruction. */
  index: number;
  kind: Kind;
  /** The operation, the function of the runtime, or the code of a built-in. The proof is only for what that, or the `callee`, makes. */
  maker: string;
  home: Home;
  /** Of one in a region: the head of the innermost loop around it, if its objects are dead there. */
  loop?: number;
  /** Of one in a frame: the ranges of the indices of the instructions during which its objects may be needed. */
  needed?: [from: number, to: number][];
  /** Some of its objects may have to be left to the collector. So none goes into a frame, whatever the callers do with the others. */
  needsRegion: boolean;
  isWritten: number;
  /** It may gain keys or elements. */
  grows: boolean;
  /** Of one in a coroutine: which of the slots behind its registers owns it, and the blocks at whose end that drops it. */
  box?: { slot: number; drops: number[] };
  /** Of a call: the function has to be compiled with its plan of this depth. The other fields are about all of its "caller" sites. */
  callee?: number;
  result?: Depth;
  /** If the maker is a built-in, "callee" is its callback. Then what the built-in itself makes may have to be on the heap. */
  keepsResult?: boolean;
  /** The proof has left out a use behind a test that the object fails. drops.ts cannot tell that, and may refuse it. */
  isPruned?: boolean;
  /** By their results, the calls that may find it inside of another object. No tail call among those can leave its frame. */
  pins?: Reg[];
  /** It may be passed round a ring of tail calls. So it is only in a frame that is too shallow for their loop to leave. */
  mayGoRound?: boolean;
}
export interface Plan {
  /** By the register that the instruction sets. */
  sites: Map<Reg, Site>;
  /** Of a variant: it is compiled beside the function. */
  isCopied?: boolean;
}
/** The makers that a coroutine can own, and how many. */
export const [BOXED, MAX_BOXES] = [/^(object|array|closure|cell|record|make)$/, 24];
export const boxesOf = ({ sites }: Plan) =>
  sites.values().reduce((n, { box }) => Math.max(n, box ? box.slot + 1 : 0), 0);
/** With --check. See dangling.h of the runtime. */
export const FINDS_DANGLING = !!process.env.BUN_STATIC_DANGLING;
export const NO_PLAN: Plan = { sites: new Map() };

/** Other names under which the runtime makes what a maker does. The last three are for a walk that has become a loop. */
const ALIASES: Record<string, string> = {
  object: "packed",
  instance: "packed_instance",
  binary: "add",
  map: "list",
  filter: "array",
  flat_map: "array",
};
const familyOf = (stub: string) => stub.replace(/^sealed_|\d$/g, "");
const FAMILIES = new Set(
  FUNCTIONS.keys().flatMap(name => (/^part_owned_/.test(name) ? [familyOf(name.slice(11))] : [])),
);
export const shortcutOf = (code: string) => SHORTCUTS.get(code.replace("new ", "").replace("#", ".prototype."));
const families = new Map<string, string[]>();
/** The one table of what the runtime can make for an owner. No other maker is planned, and no other function is emitted for this one. */
export const familiesOf = (maker: string) =>
  families.getOrInsertComputed(maker, () => {
    const name = shortcutOf(maker) ?? maker;
    return [name, ALIASES[name]].filter(name => FAMILIES.has(name));
  });
/** What a site may call in place of a function of the runtime that makes its result. */
export function ownedStub({ maker, callee, result, keepsResult }: Site, stub: string) {
  if (keepsResult || !familiesOf(maker).includes(familyOf(stub))) return;
  const names = result === 2 && !callee ? ["all_owned_" + stub, "owned_" + stub] : ["owned_" + stub];
  return names.find(name => FUNCTIONS.has("part_" + name));
}
