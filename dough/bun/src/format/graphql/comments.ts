"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32AndU32CmpOrd2 } from "../../common/answers.ts";
import type { Tree } from "./parser.ts";
import { hasNewlineBackwards } from "../text.ts";

export const enum Placement {
  Leading,
  Trailing,
  /** Inside a node that has no children. */
  Dangling,
}

export class Attached implements Value {
  constructor(
    readonly node: u32,
    /** The index in `Tree.comments`. */
    readonly comment: u32,
    readonly placement: Placement,
  ) {}
}

/** Fills `attached`, sorted by node and then by position. */
export function attach(text: Bytes, tree: Pinned<Tree>, attached: Pinned<Vec<Attached>>): void {
  attached.length = 0;
  const path = pinned(vecOf<u32>([tree.root()]));
  // The nodes that contain the previous comment, outermost first. Comments are in source order, so the search for the
  // next one starts at the innermost of these nodes that contains it, not at the root.
  const all = tree.comments.all();
  for (let index = 0; index < all.length; index++) {
    const comment = all[index];
    while (path.length >= 2) {
      const last = path.room[path.length - 1];
      if (!!(tree.span(last).start <= comment.start && comment.end <= tree.span(last).end)) break;
      if (path.length > 0) path.pop();
    }
    // Prettier's `decorateComment`: finds the innermost node that contains the comment, and that node's children
    // right before and after the comment.
    let enclosing: u32 = path.length > 0 ? path.room[path.length - 1] : tree.root();
    let preceding: u32 | null;
    let following: u32 | null;
    outer2: for (;;) {
      preceding = null;
      following = null;
      const children = tree.withChildren(enclosing);
      const right = children.length;
      let left: usize = 0;
      let right2: usize = right;
      while (left < right2) {
        const middle = left + Math.trunc((right2 - left) / 2);
        if (middle >= children.length) break;
        const child = children[middle];
        const span = tree.span(child);
        if (span.start <= comment.start && comment.end <= span.end) {
          enclosing = child;
          path.push(child);
          continue outer2;
        }
        if (span.end <= comment.start) {
          preceding = child;
          left = middle + 1;
        } else {
          following = child;
          right2 = middle;
        }
      }
      break;
    }
    const leading: [u32, Placement] | null = following !== null ? [following, Placement.Leading] : null;
    const trailing: [u32, Placement] | null = preceding !== null ? [preceding, Placement.Trailing] : null;
    const placement2: [u32, Placement] | null = hasNewlineBackwards(text, comment.start) ? (leading ?? trailing) : (trailing ?? leading);
    const [node, placement]: [u32, Placement] = placement2 ?? [enclosing, Placement.Dangling];
    attached.push(new Attached(node, index >>> 0, placement));
  }
  sortSliceByKey(attached.all(), (it: Attached): [u32, u32] => [it.node, it.comment], u32AndU32CmpOrd2);
}
