"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { isJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { wtf8CodepointAt } from "../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { parserOwnerAndU32CmpOrd2 } from "../../common/answers.ts";
import { BYTES_226_128_168, BYTES_226_128_169 } from "../../common/tables.ts";
import { isTypeCastText } from "../js/comments.ts";
import { type Comment, OWNER_NONE, type Owner, type Tree, ownerCmp, ownerIndex, ownerIsProperty } from "./parser.ts";
import { hasNewline, hasNewlineBackwards } from "../text.ts";

export const enum Placement {
  Leading,
  Trailing,
  Dangling,
}

export class Attached implements Value {
  constructor(
    readonly owner: Owner,
    /** The comment's index. */
    readonly comment: u32,
    readonly placement: Placement,
  ) {}
}

/** `/^[\s(]*$/` */
function isGap(text: Bytes): boolean {
  let at: usize = 0;
  for (;;) {
    if (at >= text.length) break;
    const byte = text[at];
    let c: u32;
    let len: usize;
    if (byte < 128) {
      c = byte;
      len = 1;
    } else {
      const wtf8CodepointAt2 = wtf8CodepointAt(text, at);
      c = wtf8CodepointAt2[0];
      len = wtf8CodepointAt2[1];
    }
    if (c !== 40 && !isJsWhitespace(c)) return false;
    at += len;
  }
  return true;
}

/** `!/[\S\n  ]/`: whitespace without a line break. */
function isBlankWithoutLineBreak(text: Bytes): boolean {
  return (
    isGap(text) &&
    !containsChar(text, ch("(")) &&
    !containsChar(text, 10) &&
    !contains(text, BYTES_226_128_168) &&
    !contains(text, BYTES_226_128_169)
  );
}

/** A JSDoc comment with `@type` or `@satisfies`: Prettier's `isTypeCastComment`. */
function isTypeCastComment(source: Bytes): boolean {
  "use inline";
  return startsWithText(source, "/**") && isTypeCastText(source);
}

/** Comments with text before and after them on their line, between the same two nodes. */
class Ties implements Value {
  constructor(
    /** The index of the first one. */
    public first: usize,
    public count: usize,
  ) {}
}

/** Fills `attached`, which ends up sorted by owner, then by position. */
export function attach(text: Bytes, tree: Pinned<Tree>, attached: Pinned<Vec<Attached>>): void {
  attached.length = 0;
  const comments = tree.comments.all();
  const ties = pinned(new Ties(0, 0));
  const breakTies = (ties: Pinned<Ties>, attached: Pinned<Vec<Attached>>): void => {
    // Prettier's `breakTies`: comments with only whitespace between them and the following node lead it. The others
    // trail the preceding node.
    const to = ties.first + ties.count;
    const tied: Lasting<Comment[]> = ties.first <= to && to <= comments.length ? subarray(comments, ties.first, to) : [];
    ties.count = 0;
    if (tied.length === 0) return;
    const first = tied[0];
    const owner = first.following;
    const at = ownerIndex(owner);
    let gapEnd: u32 = at < tree.nodes.length ? tree.nodes.room[at].start : 0;
    let leadingFrom: usize = tied.length;
    while (leadingFrom >= 1) {
      const at = leadingFrom - 1;
      const comment: Comment | null = at < tied.length ? tied[at] : null;
      if (comment === null) break;
      if (!isGap(comment.end <= gapEnd && gapEnd <= text.length ? cut(text, comment.end, gapEnd) : NOTHING)) break;
      gapEnd = comment.start;
      leadingFrom--;
    }
    for (let index = 0; index < tied.length; index++) {
      const comment = tied[index];
      let owner: u32;
      let placement: Placement;
      if (index < leadingFrom) {
        owner = comment.preceding;
        placement = Placement.Trailing;
      } else {
        owner = comment.following;
        placement = Placement.Leading;
      }
      attached.push(new Attached(owner, (ties.first + index) >>> 0, placement));
    }
  };
  // For the run of adjacent comments on one line that includes the current comment: the start of the first, and the
  // index and end of the last.
  let start: u32 = 0;
  let last: [usize, u32] | null = null;
  for (let index = 0; index < comments.length; index++) {
    const comment = comments[index];
    const { enclosing, preceding, following } = comment;
    let followsAnother = preceding !== OWNER_NONE;
    if (followsAnother) {
      let comment2: Comment | null;
      if (index >= 1) {
        const at = index - 1;
        comment2 = at < comments.length ? comments[at] : null;
      } else {
        comment2 = null;
      }
      const it =
        comment2 !== null &&
        holdsFor(
          comment2,
          other =>
            other.preceding === preceding &&
            isBlankWithoutLineBreak(
              other.end <= comment.start && comment.start <= text.length ? cut(text, other.end, comment.start) : NOTHING,
            ),
        );
      followsAnother = it;
    }
    if (!followsAnother) start = comment.start;
    const x = last;
    let end: u32;
    done: {
      if (x !== null) {
        const [last, end2] = x;
        if (index <= last) {
          end = end2;
          break done;
        }
      }
      let lastIndex: usize = index;
      let commentEnd: u32 = comment.end;
      if (following !== OWNER_NONE) {
        const from = index + 1;
        for (let i = from; i < comments.length; i++) {
          const other = comments[i];
          if (
            other.following !== following ||
            !isBlankWithoutLineBreak(commentEnd <= other.start && other.start <= text.length ? cut(text, commentEnd, other.start) : NOTHING)
          )
            break;
          lastIndex += 1;
          commentEnd = other.end;
        }
      }
      last = [lastIndex, commentEnd];
      end = commentEnd;
    }
    let firstChoice: [u32, Placement];
    let secondChoice: [u32, Placement];
    if (hasNewlineBackwards(text, start)) {
      // On its own line
      firstChoice = [following, Placement.Leading];
      secondChoice = [preceding, Placement.Trailing];
    } else if (hasNewline(text, end)) {
      // At the end of a line
      if (
        following !== OWNER_NONE &&
        comment.isBlock &&
        isTypeCastComment(comment.start <= comment.end && comment.end <= text.length ? cut(text, comment.start, comment.end) : NOTHING)
      ) {
        firstChoice = [following, Placement.Leading];
        secondChoice = [following, Placement.Leading];
      } else if (ownerIsProperty(enclosing)) {
        // Prettier's `handlePropertyComments`
        firstChoice = [enclosing, Placement.Leading];
        secondChoice = [enclosing, Placement.Leading];
      } else {
        firstChoice = [preceding, Placement.Trailing];
        secondChoice = [following, Placement.Leading];
      }
    } else {
      if (preceding !== OWNER_NONE && following !== OWNER_NONE) {
        if (ties.count > 0 && ties.first < comments.length && comments[ties.first].following !== following) breakTies(ties, attached);
        if (ties.count === 0) ties.first = index;
        // Between two tied comments there can be one that isn't tied.
        if (ties.first + ties.count !== index) {
          breakTies(ties, attached);
          ties.first = index;
        }
        ties.count++;
        continue;
      }
      firstChoice = [preceding, Placement.Trailing];
      secondChoice = [following, Placement.Leading];
    }
    const [firstChoiceOwner, firstChoicePlacement] = firstChoice;
    let owner: u32;
    let placement: Placement;
    if (firstChoiceOwner !== OWNER_NONE) {
      owner = firstChoiceOwner;
      placement = firstChoicePlacement;
    } else {
      const [secondChoiceOwner, secondChoicePlacement] = secondChoice;
      if (secondChoiceOwner !== OWNER_NONE) {
        owner = secondChoiceOwner;
        placement = secondChoicePlacement;
      } else {
        owner = enclosing;
        placement = Placement.Dangling;
      }
    }
    attached.push(new Attached(owner, index >>> 0, placement));
  }
  breakTies(ties, attached);
  sortSliceByKey(attached.all(), (it): [Owner, u32] => [it.owner, it.comment], parserOwnerAndU32CmpOrd2);
}

/** `owner`'s comments. */
export function commentsOf(attached: Lasting<Attached[]>, owner: Owner): Lasting<Attached[]> {
  const start = partitionPoint(attached, 0, attached.length, it => ownerCmp(it.owner, owner) < 0);
  const len = partitionPoint(attached, start, attached.length, it => it.owner === owner);
  return subarray(attached, start, start + len);
}
