// The part of the tree of JavaScript that the parsers of data formats make.
import { isAllAscii, isSame, isText, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { ArrayJSON, ObjectJSON } from "./tape.ts";

export const enum DateTimeKind {
  OffsetDateTime = 1,
  LocalDateTime,
  LocalDate,
  LocalTime,
}

export class EString {
  constructor(
    /** WTF-8 */
    readonly data: Bytes,
    /** The same, if it has been decoded. */
    readonly utf16: string | null = null,
    readonly dateTime: DateTimeKind | null = null,
  ) {}

  static reEncoded(utf8: Bytes): EString {
    return new EString(utf8, isAllAscii(utf8) ? null : display(utf8));
  }
}

let made: usize = 0;
export const nextId = (): usize => made;

export class EArray {
  readonly id: usize = made++;
  constructor(public items: Expr[] = []) {}

  become(other: EArray): void {
    const items = other.items;
    other.items = [];
    this.items = items;
  }
}

export class Property implements Value {
  constructor(
    readonly key: Expr,
    readonly value: Expr,
  ) {}

  get isComputed(): boolean {
    const key = this.key.data;
    return key instanceof EString && isText(key.data, "__proto__");
  }
}

export class EObject {
  readonly id: usize = made++;
  constructor(public properties: Property[] = []) {}

  become(other: EObject): void {
    const properties = other.properties;
    other.properties = [];
    this.properties = properties;
  }

  find(name: Uint8Array): Expr | null {
    for (const p of this.properties) {
      const key = p.key.data;
      if (key instanceof EString && isSame(key.data, name)) return p.value;
    }
    return null;
  }
}

export type Data = EObject | EArray | ObjectJSON | ArrayJSON | EString | number | boolean | null;

export class Expr implements Value {
  constructor(
    readonly data: Data,
    readonly loc: i32,
  ) {}
}

export function kindOf(data: Data): u8 {
  if (data instanceof EString) return 0;
  return data instanceof EObject ? 1 : data instanceof EArray ? 2 : data === null ? 3 : typeof data === "number" ? 4 : 5;
}

export const asObject = (data: Data): EObject | null => (data instanceof EObject ? data : null);
export const asArray = (data: Data): EArray | null => (data instanceof EArray ? data : null);
