"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { divCeil } from "../../rust/integers.ts";
import { flattened } from "../../rust/rare.ts";
import { Vec, madeTimes, pinned, vecOf } from "../../rust/vec.ts";
import { subarray } from "dough";
import { vecExprFlagsDefault } from "../common/answers.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { getThreadCount } from "../model/core/util.ts";
import { sha256Hash } from "../model/sha-hmac/sha/evp.ts";

const SIZE: usize = 16;
const CHUNK_SIZE: usize = 4 << 20;

/** The same bytes give the same name, however many threads there are. */
export function compute(payload: Bytes): Bytes {
  return computeOfParts([payload]);
}

/** The chunks of the payload that `parts` are, one behind the other. A chunk that lies in more than one part is copied. */
function chunksOfParts(parts: Lasting<Bytes[]>): Vec<Cow<Bytes, Pinned<Buf>>> {
  const chunks = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
  let last = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  for (const part of parts) {
    const length = cowDeref_U8s(last).length;
    const missing = length === 0 ? 0 : CHUNK_SIZE - length;
    const at = Math.min(missing, part.length);
    const first = part.subarray(0, at);
    const others = part.subarray(at);
    if (first.length !== 0) {
      if (last.kind === CowKind.Borrowed) last = { kind: CowKind.Owned, value: pinned(Buf.of(last.value)) } as Cow<Bytes, Pinned<Buf>>;
      if (last.kind === CowKind.Borrowed) unreachable();
      last.value.add(first);
    }
    if (cowDeref_U8s(last).length === CHUNK_SIZE) {
      const old = last;
      last = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
      chunks.push(old);
    }
    if (others.length !== 0) {
      const length = others.length;
      const count = Math.trunc(length / 4194304);
      const rest = others.subarray(length - (length % 4194304));
      last = { kind: CowKind.Borrowed, value: rest } as Cow<Bytes, Pinned<Buf>>;
      for (let i = 0; i < count; i++) chunks.push({ kind: CowKind.Borrowed, value: others.subarray(i * 4194304, (i + 1) * 4194304) });
    }
  }
  if (cowDeref_U8s(last).length !== 0) chunks.push(last);
  return chunks.moved();
}

/** The name of the payload that `parts` are, one behind the other. It does not tell where a part ends. */
export function computeOfParts(parts: Lasting<Bytes[]>): Bytes {
  const chunks = pinned(chunksOfParts(parts));
  const each = zeros(32);
  const digests = pinned(vecOf(madeTimes(chunks.length, () => kept(each))));
  const threads = getThreadCount();
  const chunksPerThread = Math.max(divCeil(chunks.length, threads), 1);
  const count = Math.trunc((chunks.length + chunksPerThread - 1) / chunksPerThread);
  const count2 = Math.trunc((digests.length + chunksPerThread - 1) / chunksPerThread);
  const count3 = Math.min(count, count2);
  for (let i = 0; i < count3; i++) {
    const from = i * chunksPerThread;
    const to = Math.min(i * chunksPerThread + chunksPerThread, chunks.length);
    const from2 = i * chunksPerThread;
    const to2 = Math.min(i * chunksPerThread + chunksPerThread, digests.length);
    const chunks2 = subarray(chunks.room, from, to);
    const digests2 = subarray(digests.room, from2, to2);
    const count = Math.min(chunks2.length, digests2.length);
    for (let i2 = 0; i2 < count; i2++) {
      const chunk = chunks2[i2];
      const digest = digests2[i2];
      sha256Hash(cowDeref_U8s(chunk), digest);
    }
  }
  const digest = zeros(32);
  sha256Hash(flattened(digests.all()), digest);
  const id = zeros(16);
  id.set(digest.subarray(0, SIZE));
  return kept(id);
}
