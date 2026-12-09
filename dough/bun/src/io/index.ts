"use on demand";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import type { LifecycleScriptSubprocess } from "../install/lifecycle-script-runner.ts";
import { eventLoopCtxLoop } from "../model/io.ts";
import { go_FileFile } from "../model/threading/work-pool.ts";
import type { File } from "../sys/file.ts";

export function intrusiveDefault(): LifecycleScriptSubprocess | null {
  return null;
}

/**
 * Insert a new element v into the heap. An element v can only
 * be a member of a single heap at any given time. When compiled
 * with runtime-safety, assertions will help verify this property.
 */
export function intrusiveInsert(self: Aim<LifecycleScriptSubprocess | null>, v: LifecycleScriptSubprocess | null): void {
  "use inline";
  const root: LifecycleScriptSubprocess | null = aimed(self);
  aim<LifecycleScriptSubprocess | null>(self, root !== null ? intrusiveMeld(self, v, root) : v);
}

/** SAFETY: `root` is the heap's root. */
function intrusiveUnlinkRoot(self: Aim<LifecycleScriptSubprocess | null>, root: LifecycleScriptSubprocess | null): void {
  const child = root!.heapNodeHeap().child;
  aim<LifecycleScriptSubprocess | null>(self, child !== null ? intrusiveCombineSiblings(self, child) : null);
  // Clear pointers with runtime safety so we can verify on
  // insert that values aren't incorrectly being set multiple times.
  root!.heapNodeHeap().clear();
}

/** Remove the value v from the heap. */
export function intrusiveRemove(self: Aim<LifecycleScriptSubprocess | null>, v: LifecycleScriptSubprocess | null): void {
  // If v doesn't have a previous value, this must be the root
  // element. If it is NOT the root element, v can't be in this
  // heap and we trigger an assertion failure.
  const prev = v!.heapNodeHeap().prev;
  if (prev === null) {
    // Through `v`: its owner may be dropping it, which the stored pointer must not alias.
    intrusiveUnlinkRoot(self, v);
    return;
  }
  // Detach "v" from the tree and clean up any links so it
  // is as if this node never nexisted. The previous value
  // must point to the proper next value and the pointers
  // must all be cleaned up.
  const vNext = v!.heapNodeHeap().next;
  if (vNext !== null) vNext.heapNodeHeap().prev = prev;
  if (prev.heapNodeHeap().child === v) prev.heapNodeHeap().child = vNext;
  else prev.heapNodeHeap().next = vNext;
  v!.heapNodeHeap().prev = null;
  v!.heapNodeHeap().next = null;
  // If we have children, then we need to merge them back in.
  const child = v!.heapNodeHeap().child;
  if (child === null) return;
  v!.heapNodeHeap().child = null;
  const siblings = intrusiveCombineSiblings(self, child);
  aim<LifecycleScriptSubprocess | null>(self, intrusiveMeld(self, siblings, aimed(self)));
}

/**
 * Meld (union) two heaps together. This isn't a generalized
 * union. It assumes that a.heap.next is null so this is only
 * meant in specific scenarios in the pairing heap where meld
 * is expected.
 *
 * For example, when melding a new value "v" with an existing
 * root "root", "v" must always be the first param.
 */
function intrusiveMeld(
  self: Aim<LifecycleScriptSubprocess | null>,
  a: LifecycleScriptSubprocess | null,
  b: LifecycleScriptSubprocess | null,
): LifecycleScriptSubprocess | null {
  if (a!.less(b!)) {
    // B points back to A
    b!.heapNodeHeap().prev = a;
    // If B has siblings, then A inherits B's siblings
    // and B's immediate sibling must point back to A to
    // maintain the doubly linked list.
    const bNext = b!.heapNodeHeap().next;
    if (bNext !== null) {
      a!.heapNodeHeap().next = bNext;
      bNext.heapNodeHeap().prev = a;
      b!.heapNodeHeap().next = null;
    }
    // If A has a child, then B becomes the leftmost sibling
    // of that child.
    const aChild = a!.heapNodeHeap().child;
    if (aChild !== null) {
      b!.heapNodeHeap().next = aChild;
      aChild.heapNodeHeap().prev = b;
    }
    // B becomes the leftmost child of A
    a!.heapNodeHeap().child = b;
    return a;
  }
  // Replace A with B in the tree. Any of B's children
  // become siblings of A. A becomes the leftmost child of B.
  // A points back to B
  b!.heapNodeHeap().prev = a!.heapNodeHeap().prev;
  a!.heapNodeHeap().prev = b;
  const bChild = b!.heapNodeHeap().child;
  if (bChild !== null) {
    a!.heapNodeHeap().next = bChild;
    bChild.heapNodeHeap().prev = a;
  }
  b!.heapNodeHeap().child = a;
  return b;
}

export function eventLoopCtxLoopRef(): void {
  eventLoopCtxLoop().ref();
}

/**
 * Combine the siblings of the leftmost value "left" into a single
 * new rooted with the minimum value.
 */
function intrusiveCombineSiblings(
  self: Aim<LifecycleScriptSubprocess | null>,
  left: LifecycleScriptSubprocess | null,
): LifecycleScriptSubprocess | null {
  left!.heapNodeHeap().prev = null;
  // Merge pairs right
  let lifecycleScriptSubprocess: LifecycleScriptSubprocess | null;
  block: {
    let a = left;
    for (;;) {
      let b = a!.heapNodeHeap().next;
      if (b === null) {
        lifecycleScriptSubprocess = a;
        break block;
      }
      a!.heapNodeHeap().next = null;
      b = intrusiveMeld(self, a, b);
      const nextA = b!.heapNodeHeap().next;
      if (nextA === null) {
        lifecycleScriptSubprocess = b;
        break block;
      }
      a = nextA;
    }
  }
  let root = lifecycleScriptSubprocess;
  // Merge pairs left
  for (;;) {
    const b = root!.heapNodeHeap().prev;
    if (b === null) return root;
    b.heapNodeHeap().next = null;
    root = intrusiveMeld(self, b, root);
  }
}

export function eventLoopCtxLoopUnref(): void {
  eventLoopCtxLoop().unref();
}

export function eventLoopCtxLoopAddActive(n: u32): void {
  eventLoopCtxLoop().addActive(n);
}

export function eventLoopCtxLoopSubActive(n: u32): void {
  eventLoopCtxLoop().subActive(n);
}

/**
 * The state that is required for IntrusiveHeap element types. This
 * should be set as the "heap" field in the type T.
 */
export class IntrusiveField implements Value {
  constructor(
    public child: LifecycleScriptSubprocess | null,
    public prev: LifecycleScriptSubprocess | null,
    public next: LifecycleScriptSubprocess | null,
  ) {}

  moved(): IntrusiveField {
    return new IntrusiveField(this.child, this.prev, this.next);
  }

  clear(this: Pinned<IntrusiveField>): void {
    "use inline";
    this.child = null;
    this.prev = null;
    this.next = null;
  }

  static default(): Pinned<IntrusiveField> {
    return new IntrusiveField(null, null, null);
  }
}

export function closerClose(file: Pinned<File>): void {
  // A directory cannot be renamed while a file in it is open, so this does not wait for the pool.
  go_FileFile(file, a => {
    a.drop();
  });
}
