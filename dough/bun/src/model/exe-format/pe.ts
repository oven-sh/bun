"use on demand";
import { concat } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { defined, storedAll } from "../../../rust/pointers.ts";
import { pinned } from "../../../rust/vec.ts";
import { type OptionalHeader64, type PEFile, type PEHeader, ThrownPeError, viewAt, viewAt_PEHeader } from "../../exe-format/pe.ts";
import { LocalKey } from "../std/thread/local.ts";

const AT_FIRST: Pinned<Headers> | null | undefined = undefined;

let COPY_HERE: PerThread<Pinned<LocalKey<Pinned<Headers> | null | undefined>> | null> = null;
function COPY(): Pinned<LocalKey<Pinned<Headers> | null | undefined>> {
  return (COPY_HERE ??= pinned(new LocalKey<Pinned<Headers> | null | undefined>(AT_FIRST)));
}

class Headers implements Value {
  constructor(
    readonly first: Inline<Pinned<PEHeader>>,
    readonly second: Inline<Pinned<OptionalHeader64>>,
  ) {}
}

function copy(it: Pinned<PEFile>): Pinned<Headers> {
  const localkey = COPY();
  if (localkey.value === undefined) {
    const first = viewAt_PEHeader(it.data.bytes(), it.peHeaderOffset);
    const second = viewAt(it.data.bytes(), it.peHeaderOffset + 24);
    const localkey2 = COPY();
    localkey2.value = new Headers(first.copy(), second.copy());
  }
  const localkey2 = COPY();
  return defined(localkey2.value)!;
}

function putBack(it: Pinned<PEFile>): void {
  const x = copy(it);
  const { first, second } = x;
  const bytes = pinned(
    concat(
      storedAll([first], 24, (bytes2, to, at) => {
        bytes2.store(to, at);
      }),
      storedAll([second], 240, (optionalHeader64, to, at) => {
        optionalHeader64.store(to, at);
      }),
    ),
  );
  it.data.room.set(bytes.bytes(), it.peHeaderOffset);
}

export function getPeHeaderMut(it: Pinned<PEFile>): Pinned<PEHeader> {
  return copy(it).first;
}

export function getOptionalHeaderMut(it: Pinned<PEFile>): Pinned<OptionalHeader64> {
  return copy(it).second;
}

export function recomputePeChecksum(it: Pinned<PEFile>): void {
  "use inline";
  copy(it).second.checksum = 0;
  putBack(it);
  it.recomputePeChecksum();
  putBack(it);
}

export function addBunSection(it: Pinned<PEFile>, data: Bytes, hasCode: boolean): void {
  const result = failureOf(() => it.addBunSection(data, hasCode), ThrownPeError);
  const localkey = COPY();
  localkey.value = undefined;
  if (result instanceof ThrownPeError) throw result;
}

export function setSubsystem(it: Pinned<PEFile>, subsystem: u16): void {
  "use inline";
  copy(it).second.subsystem = subsystem;
  putBack(it);
  const localkey = COPY();
  localkey.value = undefined;
}
