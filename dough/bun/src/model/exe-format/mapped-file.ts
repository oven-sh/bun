"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { checkedAddU64, divCeil, divCeilU64, minU64, saturatingAddU64, usizeOf } from "../../../rust/integers.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { load64, u64, wrapU64 } from "dough";
import type { Fd } from "../../bun-core/util.ts";
import { MappedFile } from "../../exe-format/mapped-file.ts";
import { LocalKey } from "../std/thread/local.ts";
import { borrow } from "../sys/file.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { O_CLOEXEC, RDONLY } from "../../sys/index.ts";

let MAPPED_FILE_LAST_HERE: PerThread<Pinned<LocalKey<Pinned<Last> | null>> | null> = null;
function LAST(): Pinned<LocalKey<Pinned<Last> | null>> {
  return (MAPPED_FILE_LAST_HERE ??= pinned(new LocalKey<Pinned<Last> | null>(__RUST_STD_INTERNAL_INIT())));
}

function __RUST_STD_INTERNAL_INIT(): Pinned<Last> | null {
  return null;
}

const PAGE: usize = 0x1000;

class Last implements Value {
  constructor(
    readonly fd: Fd,
    readonly bytes: Bytes | null,
    readonly unread: Inline<Pinned<Vec<boolean>>>,
  ) {}

  read(this: Pinned<Last>, from: u64, len: u64): void {
    const bytes = this.bytes!;
    const from2 = from / u64(PAGE);
    const end = divCeilU64(minU64(saturatingAddU64(from, len), u64(bytes.length)), u64(PAGE));
    for (let page = from2; page < end; page++) {
      const page2 = usizeOf(page);
      const end2 = Math.min(bytes.length, (usizeOf(page) + 1) * PAGE);
      const old = this.unread.room[page2];
      this.unread.room[page2] = false;
      if (old) {
        let result: usize | ThrownSysErrorError;
        try {
          result = borrow(this.fd).preadAll(bytes.subarray(page2 * PAGE, end2), u64(page2 * PAGE));
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = e;
        }
      }
    }
  }

  word(this: Pinned<Last>, at: u64): u64 | null {
    "use inline";
    const all = this.bytes!;
    const from = usizeOf(at);
    if (from > all.length) return null;
    if (all.length - from < 8) return null;
    return load64(all, from);
  }
}

/** Otherwise all of it is read now. */
export function isUnread(from: usize, len: usize): boolean {
  const localkey = LAST();
  const last = localkey.value!;
  const from2 = Math.trunc(from / PAGE);
  const to = divCeil(from + len, PAGE);
  if (allFrom(from2, to, i => last.unread.room[i])) return true;
  last.read(u64(from), u64(len));
  return false;
}

/** For an ELF file: the tables and the beginning of what they name are there. */
export function open(path: Bytes): Pinned<MappedFile> | null {
  const file: Pinned<File> | null = orNull(() => File.open(path, RDONLY | O_CLOEXEC, 0), ThrownSysErrorError);
  if (file === null) return null;
  let fileLives = true;
  try {
    const length: usize | null = orNull(() => file.getEndPos(), ThrownSysErrorError);
    if (!(length !== null && length > 0)) return null;
    const buffer = pinned(Buf.filled(length, 0));
    const bytes: Bytes = buffer.bytes();
    const last = pinned(new Last(file.handle, bytes, vecOf(filled(divCeil(length, PAGE), true))));
    last.read(0n, 64n);
    const counts = last.word(56n);
    if (counts === null) return null;
    const word = last.word(32n);
    if (word === null) return null;
    const x: u64 = counts & 0xffffn;
    const lastWord = last.word(40n);
    if (lastWord === null) return null;
    const all: Lasting<[u64, u64, u64, u64][]> = [
      [word, x, 56n, 8n],
      [lastWord, (counts >> 32n) & 0xffffn, 64n, 24n],
    ];
    for (const [table, count, size, offset] of all) {
      last.read(table, wrapU64(count * size));
      for (let i: u64 = 0n; i < count; i++) {
        const row = saturatingAddU64(table, wrapU64(i * size));
        const checkedAddU642 = checkedAddU64(row, offset);
        if (checkedAddU642 === null) return null;
        const word = last.word(checkedAddU642);
        if (word === null) return null;
        const checkedAddU643 = checkedAddU64(row, 32n);
        if (checkedAddU643 === null) return null;
        const lastWord = last.word(checkedAddU643);
        if (lastWord === null) return null;
        last.read(word, minU64(lastWord, 0x10000n));
      }
    }
    const pages = last.bytes;
    const localkey = LAST();
    localkey.value = last;
    fileLives = false;
    return new MappedFile(pages, file.moved(), length, PAGE);
  } finally {
    if (fileLives) file.drop();
  }
}
