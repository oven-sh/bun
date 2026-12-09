"use on demand";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { debugText } from "../../../rust/texts.ts";
import { int, latin1 } from "dough";

export function bStringCmp(self: Pinned<Buf>, other: Pinned<Buf>): int {
  "use inline";
  return orderOfBytes(self.bytes(), other.bytes());
}

export function bStringFromBuf(it: Pinned<Buf>): Buf {
  return it.moved();
}

export function bStringFromBytes(it: Bytes): Buf {
  return Buf.of(it);
}

export function bStringFromString(it: string): Buf {
  return Buf.ofText(it);
}

export function bStringDisplayFmt(self: Pinned<Buf>, f: Formatter): true | null {
  "use inline";
  f.pad(asUtf8(self.bytes()));
  return true;
}

export function bStringDebugFmt(self: Pinned<Buf>, f: Formatter): true | null {
  "use inline";
  f.pad(debugText(latin1(self.bytes())));
  return true;
}
