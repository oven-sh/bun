"use dough";
import { EMPTY, fixed, takesAdditions, weak } from "dough";
import { NO_CACHE } from "./index.ts";
import type { Cache, Closure, JS, JSObject, JSSymbol, NativeFunction, Shape } from "./index.ts";

/** What is known of a value that does not change. */
export const enum Settled {
  No,
  Closure,
  Native,
  Object,
  Symbol,
  Text,
  Int,
  Double,
  Literal,
  /** False, true or null. */
  Unit,
  /** An object, and its pattern. */
  RegExp,
  /** A function of WebAssembly, and its `kinds` */
  Brief,
  /** In profiles: it comes from a getter that only passes on something that does not change. */
  Forwarded,
  /** Not the value, but the function that gets it. */
  Getter,
}

/** For what is loaded later. */
export const ROOM_IN_TABLES = 32768;

export function roomInTable(i: int): u32 {
  return i === Settled.Literal + 6 ? 1024 : i === Settled.Literal + 5 ? 8192 : ROOM_IN_TABLES;
}

/** The compiler replaces it. */
export function sizeOfTable(i: int): u32 {
  "use noinline";
  return takesAdditions() ? roomInTable(i) : 0;
}

export const knownScopes = fixed<Fixed<JS> | null>(sizeOfTable(Settled.No), null);
export const knownClosures = fixed<Closure | null>(sizeOfTable(Settled.Closure), null);
export const knownNatives = fixed<NativeFunction | null>(sizeOfTable(Settled.Native), null);
export const knownObjects = fixed<JSObject | null>(sizeOfTable(Settled.Object), null);
export const knownSymbols = fixed<JSSymbol | null>(sizeOfTable(Settled.Symbol), null);
export const knownTexts = fixed<string | null>(sizeOfTable(Settled.Text), null);
export const knownInts = new Int32Array(sizeOfTable(Settled.Int));
export const knownDoubles = new Float64Array(sizeOfTable(Settled.Double));
export const knownShapes = fixed<Shape | null>(sizeOfTable(Settled.Literal), null);
export const knownStages = fixed<Shape | null>(sizeOfTable(Settled.Literal + 1), null);
export const knownValues = fixed<JS | Empty>(sizeOfTable(Settled.Literal + 2), EMPTY);
export const knownCaches = fixed<Cache>(sizeOfTable(Settled.Literal + 4), NO_CACHE);

/** What runs a function keeps it alive, but for a copy that needs it no more. */
export const frames: Weak<Closure> = weak<Closure>(65536);
export const framePositions = new Uint32Array(65536);
/** Where the registers of the interpreter begin */
export const frameBases = new Uint32Array(65536);
/** The `place` of what a copy has called without knowing it */
export const nativesCalled = new Uint16Array(65536);
/** What that calls in turn, and above it what this calls, if the frame is still at that position */
export const nativesHanded = new Uint32Array(65536);
export const handedAt = new Uint32Array(65536);
/** 1 if native code is constructing the function, which is no class */
export const framesMaking = new Uint8Array(65536);
export const enum Making {
  Nothing,
  Runs,
  /** For the prototype */
  Asks,
}
