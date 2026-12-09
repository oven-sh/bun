"use on demand";
import { Buf, bytesOf16 } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { isAscii } from "../../../rust/highway.ts";
import { mostAllocated } from "../../../rust/testing.ts";
import { narrowUnits, textOfUtf8 } from "../../../rust/texts.ts";
import { bytesOfUnits, textOfUnits, wideUnits } from "../../../rust/units.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { latin1, subarray } from "dough";
import { CoreString, OF_TEXT_TABLE, Tag } from "../../ahead.ts";
import { WTFStringImplStruct } from "../alloc.ts";

export function string_BytesOfUnits(units: Lasting<u16[]>): Bytes {
  "use inline";
  return bytesOfUnits(units);
}

export function made(text: string | null, bytes: Bytes, units: Lasting<u16[]> | null): CoreString {
  const it: Pinned<WTFStringImplStruct> | null = new WTFStringImplStruct(text, bytes, units);
  return CoreString.adoptWtfImpl(it);
}

export function ofText(text: string): CoreString {
  const bytes = narrowUnits(text);
  if (bytes !== null && bytes.length === 0) return CoreString.EMPTY();
  if (bytes !== null) return made(text, bytes, null);
  return made(text, OF_TEXT_TABLE, wideUnits(text).all());
}

export function textOfSlice(slice: EncodedSlice): string {
  if (slice.is16bit()) return textOfUnits(slice.utf16Slice());
  if (slice.isUtf8) return textOfUtf8(slice.bytes);
  return latin1(slice.bytes);
}

export function string_TextOf(string_: CoreString): string {
  if (string_.tag !== Tag.WTFStringImpl) return textOfSlice(string_.toEncodedSlice());
  const it = string_.asWtf();
  const text = it.text ?? textOfSlice(string_.toEncodedSlice());
  it.text = text;
  return text;
}

export function maxLength(): usize {
  return Math.min(mostAllocated(), 0x7fffffff);
}

export function cloneUtf8(s: Bytes): CoreString {
  return CoreString.fromOwnedUtf8(Buf.of(s));
}

export function cloneLatin1(s: Bytes): CoreString {
  return createExternalGloballyAllocatedLatin1(Buf.of(s));
}

export function cloneUtf16(s: Lasting<u16[]>): CoreString {
  if (s.every(x => x < 128)) {
    const bytes = pinned(new Buf());
    bytes.reserve(s.length);
    for (const item of s) bytes.push(item & 255);
    return createExternalGloballyAllocatedLatin1(bytes);
  }
  return createExternalGloballyAllocatedUtf16(vecOf(s.slice()));
}

export function createAtom(s: Bytes): CoreString {
  return cloneLatin1(s);
}

export function tryCreateAtom(s: Bytes): CoreString | null {
  "use inline";
  return isAscii(s) ? cloneLatin1(s) : null;
}

export function createStaticExternal(bytes: Bytes): CoreString {
  return made(null, bytes, null);
}

export function createUninitializedLatin1(len: usize): [CoreString, Bytes] {
  "use inline";
  const buffer = pinned(Buf.filled(len, 0));
  const bytes = buffer.bytes();
  return [made(null, bytes, null), bytes];
}

export function createUninitializedUtf16(len: usize): [CoreString, Lasting<u16[]>] {
  "use inline";
  const units = vecOf(filled<u16>(len, 0)).all();
  return [made(null, OF_TEXT_TABLE, units), units];
}

export function createExternalGloballyAllocatedLatin1(bytes: Pinned<Buf>): CoreString {
  "use inline";
  if (bytes.length === 0) return CoreString.EMPTY();
  return made(null, bytes.bytes(), null);
}

export function createExternalGloballyAllocatedUtf16(units: Pinned<Vec<u16>>): CoreString {
  "use inline";
  if (units.length === 0) return CoreString.EMPTY();
  return made(null, OF_TEXT_TABLE, units.all());
}

export function threadIsolatedCopy(it: CoreString): CoreString {
  return it.clone();
}

export function BunString__createSubstringSharingImpl(it: CoreString, offset: usize, length: usize): CoreString {
  const whole: string | null = it.asWtf().text, text = whole !== null ? whole.slice(offset, offset + length) : null;
  if (it.is8bit()) return made(text, it.latin1().subarray(offset, offset + length), null);
  return made(text, OF_TEXT_TABLE, subarray(it.utf16(), offset, offset + length));
}

export class EncodedSlice implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly units: Lasting<u16[]> | null,
    readonly isUtf8: boolean,
    readonly len: usize,
  ) {}

  static latin1(s: Bytes): EncodedSlice {
    return new EncodedSlice(/* bytes */ s, /* units */ null, /* isUtf8 */ false, s.length);
  }

  static utf8(s: Bytes): EncodedSlice {
    return new EncodedSlice(/* bytes */ s, /* units */ null, /* isUtf8 */ true, s.length);
  }

  static utf16(s: Lasting<u16[]>): EncodedSlice {
    return new EncodedSlice(/* bytes */ NOTHING, /* units */ s, /* isUtf8 */ false, s.length);
  }

  detachLifetime(): EncodedSlice {
    return this;
  }

  is16bit(): boolean {
    return this.units !== null;
  }

  utf16Slice(): Lasting<u16[]> {
    "use inline";
    const units = this.units;
    return units !== null ? units : [];
  }

  byteSlice(): Bytes {
    const units = this.units;
    return units !== null ? string_BytesOfUnits(units) : this.bytes;
  }

  substringWithLen(from: usize, to: usize): EncodedSlice {
    const units = this.units;
    if (units !== null) return EncodedSlice.utf16(subarray(units, from, to));
    return new EncodedSlice(this.bytes.subarray(from, to), this.units, this.isUtf8, /* len */ to - from);
  }

  trunc(len: usize): EncodedSlice {
    return this.substringWithLen(0, Math.min(this.len, len));
  }
}

export const ENCODED_SLICE_EMPTY: EncodedSlice = EncodedSlice.latin1(NOTHING);
