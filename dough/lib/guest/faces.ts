import * as P from "../primitives.ts";
import { Teller } from "./mirror.ts";

// For what compiler/faces.ts writes

/** What JavaScript finds, if that takes no more than a load */
export declare function $faceIfAny<T>(x: T): unknown | Empty;
export declare function $growsUnseen<T>(): boolean;
/** The function that asks gets at arrays that have a face. */
export declare function $touchesLists(): boolean;
/** Which, see `borrowing` in engine/borrowed.ts */
export declare function $sortsOfLists(): u32;
export declare function $isAssigned<T>(_: 0, field: int): boolean;
/** Never. Where it is got to, an ordinary module is looked at again with all `T`s in the heap. */
export declare function $blames<T>(f: unknown, loan: int): boolean;

/** For the field with that number of what a `$Behind` leads to. 0 if that is no `number`. */
export declare function $spotOf<T>(field: int): int;

/** What a face has */
export class $Behind<T> {
  constructor(readonly it: T) {}
}

export function $cellIn<T>(word: unknown): T | null {
  "use inline";
  return $is<$Behind<T>>(word) ? (word as $Behind<T>).it : null;
}

export function $newFace<T>(cell: T, mould: unknown): JSObject {
  const face = $H.newFace(mould, new $Behind<T>(cell));
  P.$setFace(cell, face);
  return face;
}

const waiting: (() => void)[] = [];

export function $beginAdoption(o: JSObject, mould: unknown, what: string, wanted: string, how: u8): i32 {
  if ((how & 8) === 0) waiting.length = 0;
  const number = $H.beginAdoption(o, mould, (how & 8) === 0);
  if (number < 0) $refused(o, what, $H.joined("something that native code can keep as ", wanted, ""));
  return number;
}

export function $adopts<T>(o: JSObject, cell: T, number: i32): void {
  P.$setFace(cell, o);
  $H.noteAdoption(o, number, new $Behind<T>(cell));
}

export function $afterwards(step: Own<() => void>): void {
  waiting.push(step);
}

export function $endAdoption(how: u8): void {
  if ((how & 8) !== 0) return;
  for (let step = waiting.pop(); step !== undefined; step = waiting.pop()) step();
  $H.endAdoption();
}

export function $splice<T extends Copy>(all: T[], at: u32, count: u32, items: T[]): void {
  check(at + count <= all.length);
  const after = all.slice(at + count);
  all.length = at;
  for (const item of items) all.push(item);
  for (const item of after) all.push(item);
}

export function $putInPlace<T extends Copy>(all: T[], items: T[]): void {
  all.length = 0;
  all.push(...items);
}

export function $appeared<T>(cell: T, key: Cache): void {
  "use inline";
  const face = P.$faceOf(cell);
  if (face !== EMPTY) $H.appears(face, key);
}

export function $disappeared<T>(cell: T, name: string): void {
  const face = P.$faceOf(cell);
  if (face !== EMPTY) check($H.takeOut(face, name));
}

export function $stiffened<T>(cell: T): void {
  const face = P.$faceOf(cell);
  if (face !== EMPTY) $H.stiffens(face);
}

export class $Tells<K, V> extends Teller<K, V> {
  constructor(private readonly face: JSObject) {
    super();
  }

  put(key: K, value: V): void {
    check($H.enter(this.face, $copied(key), $copied(value)));
  }

  take(key: K): void {
    check($H.takeOut(this.face, $copied(key)));
  }

  clear(): void {
    $H.clear(this.face);
  }

  freeze(): void {
    $H.stiffens(this.face);
  }
}
