"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { filled, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { firstNonAscii } from "../immutable.ts";
import { wtf16ToWtf8, wtf8ToUtf16 } from "./wtf8-text.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { Bun__normalizeUTF16 } from "../../../model/core/string/immutable/icu-normalize.ts";

export const enum NormalizationForm {
  Nfc,
  Nfd,
  Nfkc,
  Nfkd,
}

/** `text.normalize(form)` for WTF-8. Returns `Cow.Borrowed` if `text` is already normalized. */
export function normalize(text: Bytes, form: NormalizationForm): Cow<Bytes, Pinned<Buf>> {
  // ASCII is already normalized in every form.
  if (firstNonAscii(text) === null || text.length > 0x7fffffff) return { kind: CowKind.Borrowed, value: text };
  const units = pinned(wtf8ToUtf16(text));
  const out = pinned(vecOf(filled<u16>(units.length + Math.trunc(units.length / 2) + 8, 0)));
  // If the buffer is too small, the first call returns the length it needs, so the second call has room.
  for (let i = 0; i < 2; i++) {
    const to = units.room.length;
    const x = units.length;
    const room = out.realized(() => 0);
    const len = Bun__normalizeUTF16(form, subarray(units.room, 0, to), x, room, out.length);
    if (len < 0) break;
    if (len <= out.length) {
      out.truncate(len);
      if (isSameList(out.all(), units.all(), (x, y) => x === y)) return { kind: CowKind.Borrowed, value: text };
      return { kind: CowKind.Owned, value: wtf16ToWtf8(out.all()) };
    }
    out.resize(len, 0);
  }
  return { kind: CowKind.Borrowed, value: text };
}
