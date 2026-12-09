"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame } from "../../../rust/bytes.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { int, u64 } from "dough";
import { FxHasher } from "../../model/rustc-hash.ts";

class Entry implements Value {
  constructor(
    readonly hash: u64,
    readonly context: u32,
    /** Ranges of `Memo.bytes`. */
    readonly text: [u32, u32],
    readonly output: [u32, u32],
    readonly hasGroup: boolean,
  ) {}
}

class Context implements Value {
  constructor(
    readonly flags: u32,
    /** A range of `Memo.bytes`. */
    readonly atRule: [u32, u32],
  ) {}
}

export class Memo implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    readonly contexts: Inline<Pinned<Vec<Context>>>,
    /** The id of `contexts[0]`. Ids are never reused, even after a reset. */
    public firstContext: u32,
    readonly entries: Inline<Pinned<Vec<Entry>>>,
    /**
     * Open addressing with linear probing from the hash's low bits. Each slot holds an entry's index plus one, or 0.
     * The length is a power of two.
     */
    readonly table: Inline<Pinned<Vec<u32>>>,
  ) {}

  become(this: Pinned<Memo>, other: Memo): void {
    this.bytes.become(other.bytes);
    this.contexts.become(other.contexts);
    this.firstContext = other.firstContext;
    this.entries.become(other.entries);
    this.table.become(other.table);
  }

  moved(): Memo {
    return new Memo(this.bytes.moved(), this.contexts.moved(), this.firstContext, this.entries.moved(), this.table.moved());
  }

  static default(): Memo {
    "use inline";
    return new Memo(
      /* bytes */ new Buf(),
      /* contexts */ new Vec<Context>(),
      /* firstContext */ 0,
      /* entries */ new Vec<Entry>(),
      /* table */ new Vec<u32>(),
    );
  }

  of(this: Pinned<Memo>, given: [u32, u32]): Bytes {
    "use inline";
    const [start, end] = given;
    return start <= end && end <= this.bytes.length ? cut(this.bytes.room, start, end) : NOTHING;
  }

  add(this: Pinned<Memo>, bytes: Bytes): [u32, u32] {
    "use inline";
    const start = this.bytes.length >>> 0;
    this.bytes.add(bytes);
    return [start, this.bytes.length >>> 0];
  }

  /**
   * Returns an id for everything besides the text that affects how a declaration is printed: `flags` and the name of
   * the enclosing at-rule.
   */
  context(this: Pinned<Memo>, flags: u32, atRule: Bytes): u32 {
    if (this.bytes.length + this.entries.length * 32 + this.table.length * 4 > MAX_BYTES)
      this.become(
        new Memo(
          /* bytes */ new Buf(),
          /* contexts */ new Vec<Context>(),
          (this.firstContext + this.contexts.length) >>> 0,
          /* entries */ new Vec<Entry>(),
          /* table */ new Vec<u32>(),
        ),
      );
    const all = this.contexts.all();
    const known = positionFrom(0, all.length, i => {
      const context = all[i];
      return context.flags === flags && isSame(this.of(context.atRule), atRule);
    });
    let index: usize;
    if (known !== null) {
      index = known;
    } else {
      const atRule2 = this.add(atRule);
      this.contexts.push(new Context(flags, atRule2));
      index = this.contexts.length - 1;
    }
    return (this.firstContext + (index >>> 0)) >>> 0;
  }

  /** Returns the cached output for the declaration `text`, and whether it has a group in it. */
  get(this: Pinned<Memo>, context: u32, text: Bytes): [Bytes, boolean] | null {
    if (this.table.length < 1) return null;
    const mask = this.table.length - 1;
    const hash = memoHash(context, text);
    let at: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    for (;;) {
      if (at >= this.table.length) return null;
      const item = this.table.room[at];
      if (item < 1) return null;
      const at3 = item - 1;
      if (at3 >= this.entries.length) return null;
      const entry = this.entries.room[at3];
      if (entry.hash === hash && entry.context === context && isSame(this.of(entry.text), text))
        return [this.of(entry.output), entry.hasGroup];
      at = int(u64(at + 1) & u64(mask) & 0x7fffffffffffn);
    }
  }

  /** `text` must not be cached yet. */
  insert(this: Pinned<Memo>, context: u32, text: Bytes, output: Bytes, hasGroup: boolean): void {
    if ((this.entries.length + 1) * 2 > this.table.length) {
      const len = Math.max(this.table.length * 2, 0x100);
      this.table.length = 0;
      this.table.resize(len, 0);
      const end = this.entries.length;
      for (let index = 0; index < end; index++) this.insertIntoTable(index);
    }
    const textRange = this.add(text);
    const output2 = this.add(output);
    this.entries.push(new Entry(memoHash(context, text), context, textRange, output2, hasGroup));
    this.insertIntoTable(this.entries.length - 1);
  }

  /** Inserts entry `index` into the table, which must have a free slot. */
  insertIntoTable(this: Pinned<Memo>, index: usize): void {
    const mask = this.table.length - 1;
    let at: usize = int(this.entries.room[index].hash & u64(mask) & 0x7fffffffffffn);
    while (this.table.room[at] !== 0) at = (at + 1) & mask;
    this.table.room[at] = ((index >>> 0) + 1) >>> 0;
  }
}

/** The cache is reset when it grows past this. */
const MAX_BYTES: usize = 1 << 20;

function memoHash(context: u32, text: Bytes): u64 {
  const hasher = pinned(FxHasher.default());
  hasher.writeU32(context);
  hasher.write(text);
  return hasher.finish();
}
