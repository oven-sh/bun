// The rows that a JSON document is parsed to
import type { Bytes } from "../rust/bytes.ts";
import type { Data } from "./expr.ts";

export class PropertyJSON implements Value {
  constructor(
    readonly key: Bytes,
    readonly keyLoc: i32,
    readonly value: Data,
  ) {}
}

export class JsonTape {
  readonly props: PropertyJSON[] = [];
  readonly items: Data[] = [];
  readonly propValueLocs: i32[] = [];
  readonly itemLocs: i32[] = [];
}

export class JSONRows {
  constructor(
    readonly tape: JsonTape,
    readonly first: u32,
    readonly count: u32,
    readonly isSingleLine: boolean,
    readonly closeLoc: i32,
  ) {}
}

export class ObjectJSON extends JSONRows {}
export class ArrayJSON extends JSONRows {}

/** Moves what `from` has from `mark` on. */
export function moveRows<T>(from: T[], mark: usize, to: T[]): [u32, u32] {
  const first = to.length;
  for (let i = mark; i < from.length; i++) to.push(from[i]);
  from.length = Math.min(mark, from.length);
  return [first, to.length - first];
}
