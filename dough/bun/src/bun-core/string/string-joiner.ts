"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { indexOf } from "./immutable.ts";

export class StringJoiner implements Value {
  constructor(
    /** Total length of all nodes */
    public len: usize,
    /**
     * Slices in insertion order. Stored flat instead of as a singly-linked
     * list so a join with N pieces does ~log₂N Vec reallocs instead of N
     * `Box<Node>` allocations and N pointer-chasing dereferences on drain.
     */
    readonly nodes: Inline<Pinned<Vec<Node>>>,
    /** Avoid an extra pass over the list when joining */
    readonly watcher: Inline<Pinned<Watcher>>,
  ) {}

  moved(): StringJoiner {
    return new StringJoiner(this.len, this.nodes.moved(), this.watcher.moved());
  }

  become(this: Pinned<StringJoiner>, other: StringJoiner): void {
    this.len = other.len;
    this.nodes.become(other.nodes);
    this.watcher.become(other.watcher);
  }

  static default(): Pinned<StringJoiner> {
    "use inline";
    return new StringJoiner(0, new Vec<Node>(), Watcher.default().moved());
  }

  /** `data` is expected to live until `.done` is called */
  pushStatic(this: Pinned<StringJoiner>, data: Bytes): void {
    this.push(data);
  }

  /** Takes ownership of `data` (no copy). Freed when the node is dropped. */
  pushOwned(this: Pinned<StringJoiner>, data: Bytes): void {
    "use inline";
    if (data.length === 0) return;
    this.pushNode({ kind: NodeKind.Owned, value: data });
  }

  /** `data` is cloned */
  pushCloned(this: Pinned<StringJoiner>, data: Bytes): void {
    "use inline";
    if (data.length === 0) return;
    // bun.handleOom(this.allocator.dupe(u8, data)) → Box<[u8]> (aborts on OOM)
    this.pushOwned(kept(data));
  }

  push(this: Pinned<StringJoiner>, data: Bytes): void {
    "use inline";
    if (data.length === 0) return;
    this.pushNode({ kind: NodeKind.Borrowed, value: data });
  }

  pushNode(this: Pinned<StringJoiner>, node: Node): void {
    const dataSlice = nodeSlice(node);
    this.len += dataSlice.length;
    bitOf(this.watcher.input.length > 0 && indexOf(dataSlice, this.watcher.input) !== null);
    this.watcher.needsNewline = dataSlice[dataSlice.length - 1] !== 10;
    this.nodes.push(node);
  }

  /**
   * Re-tag every borrowed segment (and `watcher.input`) as `'static` so the
   * joiner can be stored in lifetime-free storage and read later (e.g. the
   * bundler's deferred `Chunk.intermediateOutput`).
   */
  detachLifetime(this: Pinned<StringJoiner>): Pinned<StringJoiner> {
    const len = this.len;
    const all = this.nodes.all();
    const vec = pinned(new Vec<Node>());
    vec.reserve(all.length);
    for (const item of all) {
      const node: Node =
        item.kind === NodeKind.Borrowed ? { kind: NodeKind.Borrowed, value: item.value } : { kind: NodeKind.Owned, value: item.value };
      vec.push(node);
    }
    return new StringJoiner(len, vec.moved(), new Watcher(this.watcher.input, this.watcher.needsNewline));
  }

  /** This deinits the string joiner on success, the new string is owned by the caller. */
  done(this: Pinned<StringJoiner>): Bytes {
    "use inline";
    if (this.nodes.length === 0) return NOTHING;
    // `Vec.withCapacity` + `extendFromSlice` is zero-fill-free
    // (each push is a `memcpy` into spare capacity), and since the final
    // `len == capacity` the `into_boxed_slice` is a no-realloc move.
    const out = pinned(new Buf(this.len));
    this.moveTo(out);
    return out.bytes();
  }

  /** For a caller that has reserved the room by itself. */
  moveTo(this: Pinned<StringJoiner>, out: Pinned<Buf>): void {
    this.len = 0;
    for (const node of this.nodes.drainFrom(0)) {
      // `drop(node)` frees the buffer when owned.
      out.add(nodeSlice(node));
    }
  }

  /** Same as `.done`, but appends extra slice `end` */
  doneWithEnd(this: Pinned<StringJoiner>, end: Bytes): Bytes {
    if (this.nodes.length === 0) {
      if (end.length !== 0) return kept(end);
      return NOTHING;
    }
    const len = this.len;
    this.len = 0;
    const out = pinned(new Buf(len + end.length));
    for (const node of this.nodes.drainFrom(0)) out.add(nodeSlice(node));
    out.add(end);
    return out.bytes();
  }

  lastByte(this: Pinned<StringJoiner>): u8 {
    if (this.nodes.length === 0) return 0;
    const tail = this.nodes.room[this.nodes.length - 1];
    const slice = nodeSlice(tail);
    return slice[slice.length - 1];
  }

  ensureNewlineAtEnd(this: Pinned<StringJoiner>): void {
    "use inline";
    if (this.watcher.needsNewline) {
      this.watcher.needsNewline = false;
      this.pushStatic(letters("\n"));
    }
  }

  contains(this: Pinned<StringJoiner>, slice: Bytes): boolean {
    return this.nodes.all().some(x => indexOf(nodeSlice(x), slice) !== null);
  }
}

const enum NodeKind {
  /**
   * Borrowed for `'a`; the caller's data must stay valid until the joiner's
   * last read (`done`/`doneWithEnd`/`moveTo`/`node_slices`/`contains`/`lastByte`).
   */
  Borrowed,
  /**
   * Heap-allocated by this joiner (via `pushOwned`/`pushCloned`); freed
   * when the node drops.
   */
  Owned,
}
type Node = { readonly kind: NodeKind.Borrowed; readonly value: Bytes } | { readonly kind: NodeKind.Owned; readonly value: Bytes };

export function nodeSlice(self: Node): Bytes {
  "use inline";
  if (self.kind === NodeKind.Borrowed) return self.value;
  return self.value;
}

export class Watcher implements Value {
  constructor(
    public input: Bytes,
    public needsNewline: boolean,
  ) {}

  moved(): Watcher {
    return new Watcher(this.input, this.needsNewline);
  }

  become(this: Pinned<Watcher>, other: Watcher): void {
    this.input = other.input;
    this.needsNewline = other.needsNewline;
  }

  static default(): Pinned<Watcher> {
    return new Watcher(NOTHING, false);
  }
}
