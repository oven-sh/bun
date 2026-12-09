import { $arbitrary, $given } from "../primitives.ts";

// The compiler adds what engine/guest.ts offers. None of the functions here is compiled: they tell the checker what may happen.

export type JS = unknown;
export abstract class JSObject {}
export abstract class Cache {}

export class Args implements Value {
  constructor(
    readonly base: u32,
    readonly length: u32,
  ) {}

  at(i: u32): JS {
    "use inline";
    return i < this.length ? $given(this.base + i) : undefined;
  }
}

export type Native = (self: JS, args: Args, newTarget: JSObject | undefined) => JS;
export type FieldReader = (o: JSObject, field: u32) => JS | Empty;
export type FieldWriter = (o: JSObject, field: u32, value: JS) => void;
export type CellReader = (cell: JS, at: u32) => JS | Empty;
export type CellHandler = (cell: JS, how: u8, at: u32, a: JS, b: JS) => JS;
export type Resume = (value: JS, rejected: boolean) => void;

class ArrayBuffer {
  bytes = new Uint8Array(0);
  items: (JS | Empty)[] = [];
  numbers: number[] = [];
}
const block = new ArrayBuffer();
const borrowed = new Uint8Array(0);
const lent = $arbitrary<number[]>();
const lentItems = $arbitrary<(JS | Empty)[]>();
let kept: JS = undefined;
let aNative: Native | null = null;
let aFieldReader: FieldReader | null = null;
let aFieldWriter: FieldWriter | null = null;
let aCellReader: CellReader | null = null;
let aCellHandler: CellHandler | null = null;
let aResume: Resume | null = null;

function touch(): void {
  block.bytes[0] = 0;
  block.items = $arbitrary<(JS | Empty)[]>();
  block.numbers = $arbitrary<number[]>();
  $hashOfText($flat($arbitrary<string>()));
}

function anything(): void {
  touch();
  block.bytes = $arbitrary<Uint8Array>();
  kept = aNative?.(kept, $arbitrary<Args>(), $arbitrary<JSObject | undefined>());
  aFieldReader?.($arbitrary<JSObject>(), $arbitrary<u32>());
  aFieldWriter?.($arbitrary<JSObject>(), $arbitrary<u32>(), kept);
  aCellReader?.(kept, $arbitrary<u32>());
  kept = aCellHandler?.(kept, $arbitrary<u8>(), $arbitrary<u32>(), kept, kept);
  aResume?.(kept, $arbitrary<boolean>());
  if ($arbitrary<boolean>()) throw kept;
}

/** For who lets no JavaScript run. */
export function steadyNumbersOf(list: JS): View<number[]> {
  "use hosted numbersOf";
  touch();
  return lent;
}

export function steadyItemsOf(list: JS): View<(JS | Empty)[]> {
  "use hosted allItemsOf";
  touch();
  return lentItems;
}

/** For who has borrowed them, or lets no JavaScript run. */
export function steadyBytesOf(v: JS, kind: u8): View<Uint8Array> {
  "use hosted bytesOf";
  touch();
  return borrowed;
}

