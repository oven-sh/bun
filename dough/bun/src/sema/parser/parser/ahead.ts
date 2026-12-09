"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { VecDeque } from "../../../model/alloc/collections/vec-deque.ts";
import type { Comment, CommentDirective, StmtId } from "../../hir.ts";
import type { Stretch } from "../../hir/stretch.ts";
import { Rejection } from "../index.ts";
import type { Parser } from "./expr.ts";
import { next, reject } from "./index.ts";
import { tagsIn } from "./jsdoc.ts";
import { withHelpers } from "../../util/helpers.ts";

export class ParsedAhead implements Value {
  constructor(
    public from: u32,
    /** The end of its last token. */
    public end: u32,
    public context: u32,
    readonly nodes: Inline<Pinned<Stretch>>,
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    readonly commentDirectives: Inline<Pinned<Vec<CommentDirective>>>,
    readonly ignoreComments: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `jsdoc::tagsIn` its comments. */
    public tags: u8,
  ) {}

  moved(): ParsedAhead {
    return new ParsedAhead(
      this.from,
      this.end,
      this.context,
      this.nodes.moved(),
      this.comments.moved(),
      this.commentDirectives.moved(),
      this.ignoreComments.moved(),
      this.tags,
    );
  }

  become(this: Pinned<ParsedAhead>, other: ParsedAhead): void {
    this.from = other.from;
    this.end = other.end;
    this.context = other.context;
    this.nodes.become(other.nodes);
    this.comments.become(other.comments);
    this.commentDirectives.become(other.commentDirectives);
    this.ignoreComments.become(other.ignoreComments);
    this.tags = other.tags;
  }
}

/** A field of the parser. */
export class Ahead implements Value {
  constructor(
    /** From here on a list of declarations calls `takeParsedAhead` before each statement. */
    public next: u32,
    /** In the order of the text. Empty in the parser of a stretch, which gives up in a namespace that is open at `next`. */
    readonly parsed: Inline<Pinned<VecDeque<Pinned<ParsedAhead>, Records<ParsedAhead>>>>,
    /** `jsdoc::tagsIn` the first `commentsRead` comments of the file, and in those that were dropped. */
    public tags: u8,
    public commentsRead: usize,
  ) {}

  moved(): Ahead {
    return new Ahead(this.next, this.parsed.moved(), this.tags, this.commentsRead);
  }

  become(this: Pinned<Ahead>, other: Ahead): void {
    this.next = other.next;
    this.parsed.become(other.parsed);
    this.tags = other.tags;
    this.commentsRead = other.commentsRead;
  }

  static default(): Ahead {
    return new Ahead(/* next */ 0xffffffff, /* parsed */ VecDeque.default_2(), /* tags */ 0, /* commentsRead */ 0);
  }
}

export function mayBeParsedAhead<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return !self.general && !self.comments2 && self.lx.fullStart >= self.ahead.next;
}

/**
 * Call before a statement of the file or of a namespace. Returns the statements from here on that are parsed already,
 * and moves behind them.
 */
export function takeParsedAhead<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Vec<StmtId> {
  "use cold";
  if (self.ahead.parsed.all.length === self.ahead.parsed.head) {
    reject(self, Rejection.Unsupported);
    return new Vec<u32>();
  }
  const from = self.lx.fullStart;
  const parsed = self.ahead.parsed;
  const stretches = pinned(new Records<Stretch>());
  let end: u32 = from;
  for (;;) {
    while (parsed.popFrontIfParsedAhead(it => it.from < end) !== null) {}
    const fits = self.speculations === 0;
    const parsedNext = parsed.popFrontIfParsedAhead(it => fits && it.from === end && it.context === self.context);
    if (parsedNext === null) break;
    if (end === from) {
      self.lx.discardTriviaFrom(from);
      const unread = subarray(self.lx.comments.room, self.ahead.commentsRead, self.lx.comments.length);
      const more = tagsIn(self.lx.src, unread);
      self.ahead.tags |= more;
    }
    end = parsedNext.end;
    self.lx.comments.add(parsedNext.comments.all());
    parsedNext.comments.length = 0;
    self.lx.commentDirectives.add(parsedNext.commentDirectives.all());
    parsedNext.commentDirectives.length = 0;
    self.lx.ignoreComments.add(parsedNext.ignoreComments.all());
    parsedNext.ignoreComments.length = 0;
    self.ahead.tags |= parsedNext.tags;
    stretches.push(parsedNext.nodes);
  }
  const at = parsed.head;
  self.ahead.next = at < parsed.all.length ? Math.max(parsed.all.room[at].from, (from + 1) >>> 0) : 0xffffffff;
  if (stretches.length === 0) return new Vec<u32>();
  self.ahead.commentsRead = self.lx.comments.length;
  const statements: Pinned<Vec<StmtId>> = withHelpers(inParallel => {
    unreachable();
  });
  self.lx.startAt(end);
  next(self);
  return statements.moved();
}
