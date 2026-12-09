// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import type { ConstrainedFieldPosition } from "./records-2.ts";
import type { FormattedStringBuilder, Item } from "./records-4.ts";
import type { PluralOperand, ResourceValue } from "./records-8.ts";

export abstract class DynFormattedValue {
  abstract terminatedText(): Lasting<u16[]>;
  abstract nextPosition(a: Pinned<ConstrainedFieldPosition>): boolean;
}

export abstract class DynIFixedDecimal {
  abstract getPluralOperand(a: PluralOperand): number;
}

export abstract class DynModifier {
  abstract apply(a: Pinned<FormattedStringBuilder>, b: usize, c: usize): usize;
}

export abstract class DynMultiplierProducer {
  abstract getMultiplier(a: i32): i32;
}

export abstract class DynResourceSink {
  abstract put(a: ResourceValue): void;
}

export abstract class DynStringEnumeration {
  abstract next(): Item | null;
}

export abstract class DynTextBuf {
  abstract len(): usize;
  abstract asSlice(): Lasting<u16[]>;
  abstract truncate(a: usize): void;
  abstract add(a: u16): void;
  abstract addAll(a: Lasting<u16[]>): void;
}

export abstract class DynTextSink {
  abstract add(a: u8): void;
  abstract addAll(a: Bytes): void;
}
