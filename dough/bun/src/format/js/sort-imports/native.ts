"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripSuffix, trimAscii, trimAsciiStart, twoBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiBlank, isAsciiLetter, isSame, isText } from "../../../../rust/bytes.ts";
import { allFrom, anyFrom } from "../../../../rust/lists.ts";
import { recordsOf } from "../../../../rust/records.ts";
import { Vec, filled, isSameList, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters } from "dough";
import { immutableCountChar, indexOfAny, indexOfCharUsize, lastIndexOfAny } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy, sortSliceByKey, sortSlice_U8s, sortSlice_VecU8 } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { natord } from "./compare.ts";
import { type Import, ImportSpec, Prop } from "../../../lint/ast/decl.ts";
import { type Iter, body as astBody, slice } from "../../../lint/ast/index.ts";
import { Stmt, StmtKindTag } from "../../../lint/ast/stmt.ts";
import type { File } from "../../../lint/runner.ts";
import { Span } from "../../../lint/span.ts";
import { TokenKind, type Tokens, type TokensToken, comments, commentsIn } from "../../../lint/tokens/index.ts";

/** One name inside the braces, plus the source text that moves with it. */
class Chunk implements Value {
  constructor(
    readonly spec: ImportSpec,
    /** Starts where the previous chunk ends. Covers whitespace, leading comments, the name, and anything before its comma. */
    readonly beforeComma: Span,
    /** Trailing comments after the comma. */
    readonly afterComma: Span,
    /** Regions outside this chunk (before the `{`, after the last name). Only the comments in them move with the name. */
    readonly lead: Span,
    readonly trail: Span,
  ) {}

  withLead(value: Span): Chunk {
    "use inline";
    return new Chunk(this.spec, this.beforeComma, this.afterComma, /* lead */ value, this.trail);
  }

  withTrail(value: Span): Chunk {
    "use inline";
    return new Chunk(this.spec, this.beforeComma, this.afterComma, this.lead, /* trail */ value);
  }
}

/** An import's `{ .. }`. */
class Braces implements Value {
  constructor(
    readonly open: u32,
    readonly close: u32,
    readonly chunks: Inline<Pinned<Vec<Chunk>>>,
    /** Everything between the last chunk and the `}`. */
    readonly tail: Span,
    /** `lead` ends at the `{`, and its comments belong to the first name. `trail` runs from the `}` to `from`. */
    readonly lead: Span,
    readonly trail: Span,
  ) {}
}

/** Output buffer that never lets a line comment swallow the next piece. */
class NativePieces implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    public endsInLineComment: boolean,
  ) {}

  static default(): NativePieces {
    return new NativePieces(new Buf(), false);
  }

  push(this: Pinned<NativePieces>, text: Bytes, endsInLineComment: boolean): void {
    "use inline";
    if (text.length === 0) return;
    if (this.endsInLineComment && !(text.length > 0 && (text[0] === 10 || text[0] === 13))) this.text.push(10);
    this.text.add(text);
    this.endsInLineComment = endsInLineComment;
  }
}

class Tidy implements Value {
  constructor(
    readonly file: File,
    readonly text: Bytes,
    /** Replacements to apply to the source text. */
    readonly changes: Inline<Pinned<Vec<[Span, Pinned<Buf>]>>>,
  ) {}

  slice(this: Pinned<Tidy>, span: Span): Bytes {
    "use inline";
    return span.start <= span.end && span.end <= this.text.length ? cut(this.text, span.start, span.end) : NOTHING;
  }

  hasComments(this: Pinned<Tidy>, span: Span): boolean {
    return commentsIn(this.file, span).next() !== null;
  }

  /** Finds the first `byte` in `span` that isn't inside a comment. */
  find(this: Pinned<Tidy>, span: Span, byte: u8): u32 | null {
    let from: u32 = span.start;
    const iterator = pinned(commentsIn(this.file, span));
    for (let comment: TokensToken | null = iterator.next(); comment !== null; comment = iterator.next()) {
      const f = (from2: u32, end: u32): u32 | null => {
        const index = indexOfCharUsize(this.slice(Span.new(from2, end)), byte);
        if (index === null) return null;
        return (from2 + (index >>> 0)) >>> 0;
      };
      const found = f(from, comment.span().start);
      if (found !== null) return found;
      from = comment.span().end;
    }
    const f = (from2: u32, end: u32): u32 | null => {
      const index = indexOfCharUsize(this.slice(Span.new(from2, end)), byte);
      if (index === null) return null;
      return (from2 + (index >>> 0)) >>> 0;
    };
    return f(from, span.end);
  }

  /** Sort key: the exported name, so `a as z` sorts under `a`. */
  keyOf(this: Pinned<Tidy>, spec: ImportSpec): Bytes {
    return withoutQuotes(this.slice(spec.imported().span()));
  }

  compare(this: Pinned<Tidy>, a: ImportSpec, b: ImportSpec): int {
    const order = natord(this.keyOf(a), this.keyOf(b), true);
    const order2 = order !== 0 ? order : orderOfBytes(this.keyOf(a), this.keyOf(b));
    return order2 !== 0 ? order2 : orderOfBytes(this.slice(a.local().span()), this.slice(b.local().span()));
  }

  isSameName(this: Pinned<Tidy>, a: ImportSpec, b: ImportSpec): boolean {
    "use inline";
    return this.compare(a, b) === 0 && a.isTypeOnly() === b.isTypeOnly();
  }

  bracesOf(this: Pinned<Tidy>, statement: Stmt, import_: Import): Pinned<Braces> | null {
    if (!import_.hasNamedImports()) return null;
    // Everything between `import` and the module specifier.
    const keywordEnd = (statement.span().start + ("import".length >>> 0)) >>> 0;
    const specSpan = import_.specSpan();
    if (specSpan === null) return null;
    const clause = Span.before(keywordEnd, specSpan);
    const named = import_.named();
    const importSpec = named.first(ImportSpec);
    const first = importSpec !== null ? importSpec.span() : Span.empty(clause.end);
    const open = this.find(Span.before(clause.start, first), ch("{"));
    if (open === null) return null;
    let sum: ImportSpec | null = null;
    for (const importSpec of named.each(ImportSpec)) sum = importSpec;
    const last = sum !== null ? sum.span() : Span.empty((open + 1) >>> 0);
    const close = this.find(Span.after(last, clause.end), ch("}"));
    if (close === null) return null;
    const chunks = pinned(roomy<Chunk>(named.getLen(ImportSpec)));
    let from: u32 = (open + 1) >>> 0;
    let count = 0;
    for (const spec of named.each(ImportSpec)) {
      const i = count++;
      const importSpec = named.get(i + 1, ImportSpec);
      const next = importSpec !== null ? importSpec.span().start : null;
      const limit = next ?? close;
      const comma = this.find(Span.after(spec.span(), limit), ch(","));
      const after = comma !== null ? (comma + 1) >>> 0 : spec.span().end;
      // Comments on the rest of the line trail this name, but only if nothing else follows them on that line.
      let reached: u32 = after;
      const iterator = pinned(commentsIn(this.file, Span.new(after, limit)));
      for (let comment: TokensToken | null = iterator.next(); comment !== null; comment = iterator.next()) {
        const gap = this.slice(Span.before(reached, comment.span()));
        if (containsJsLineBreak(gap)) break;
        reached = comment.span().end;
      }
      const rest = this.slice(Span.new(reached, limit));
      const whitespaceLen = rest.length - trimAsciiStart(rest).length;
      if (next !== null && !containsJsLineBreak(cut(rest, 0, whitespaceLen))) reached = after;
      chunks.push(
        new Chunk(spec, Span.new(from, comma ?? after), Span.new(after, reached), /* lead */ Span.default(), /* trail */ Span.default()),
      );
      from = reached;
    }
    // `lead` starts after `type` or after the default import.
    const kind = import_.clauseSpan();
    const all = this.slice(kind);
    const default_ = import_.default();
    let leadStart: u32;
    if (default_ !== null) {
      leadStart = default_.span().end;
    } else if (default_ === null && import_.isTypeOnly()) {
      const start = kind.start;
      let count = 0;
      for (const item of all) {
        if (!isAsciiLetter(item)) break;
        count++;
      }
      leadStart = (start + (count >>> 0)) >>> 0;
    } else {
      leadStart = clause.start;
    }
    const keyword = this.find(Span.new((close + 1) >>> 0, clause.end), ch("f"));
    if (keyword === null) return null;
    return new Braces(
      open,
      close,
      chunks.moved(),
      /* tail */ Span.new(from, close),
      Span.new(leadStart, open),
      /* trail */ Span.new((close + 1) >>> 0, keyword),
    );
  }

  /** Returns the chunks with the comments around the braces attached. `withTail` also attaches comments before the `}`. */
  chunksOf(this: Pinned<Tidy>, braces: Pinned<Braces>, withTail: boolean): Vec<Chunk> {
    const chunks = pinned(braces.chunks.clone());
    if (chunks.length > 0) chunks.room[0] = chunks.room[0].withLead(braces.lead);
    const last = chunks.length - 1;
    if (chunks.length > 0) chunks.room[last] = chunks.room[last].withTrail(withTail ? braces.tail.to(braces.trail) : braces.trail);
    return chunks.moved();
  }

  hasOwnComments(this: Pinned<Tidy>, chunk: Chunk): boolean {
    "use inline";
    const all: Lasting<Span[]> = [chunk.lead, chunk.beforeComma.to(chunk.afterComma), chunk.trail];
    return all.some(x => this.hasComments(x));
  }

  /** The rest of the line after `statement`, capped at `limit`. */
  restOfLine(this: Pinned<Tidy>, statement: Span, limit: u32): Span {
    const rest = Span.after(statement, limit);
    const len = indexOfAny(this.slice(rest), letters("\n\r"));
    return len !== null ? Span.after(statement, (rest.start + (len >>> 0)) >>> 0) : rest;
  }

  /** Returns true if `spans` contain a `prettier-ignore` or `oxfmt-ignore` comment. */
  hasIgnoreComment(this: Pinned<Tidy>, spans: [Span, Span]): boolean {
    const all: Lasting<Span[]> = [spans[0], spans[1]];
    let found: boolean = false;
    for (const item of all) {
      const iterator = pinned(commentsIn(this.file, item));
      let holds: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const span = next.span();
        const text = this.slice(span);
        const rest = stripPrefix(text, "//");
        let text2: Bytes;
        if (rest !== null) {
          text2 = rest;
        } else {
          const rest = stripPrefix(text, "/*");
          const bytes = rest !== null ? stripSuffix(rest, "*/") : null;
          text2 = bytes ?? text;
        }
        const ascii = trimAscii(text2);
        if (isText(ascii, "prettier-ignore") || isText(ascii, "oxfmt-ignore")) {
          holds = true;
          break;
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** `before` starts after the previous statement's line. `lineRest` is the rest of this statement's line. */
  entry(this: Pinned<Tidy>, statement: Stmt, import_: Import, given: [Span, Span]): Entry {
    const [before, lineRest] = given;
    const span = statement.span();
    const braces = this.bracesOf(statement, import_);
    // Comments inside the statement that no name can carry along.
    const hasCommentsInside =
      braces !== null && braces.chunks.length === 0
        ? this.hasComments(span)
        : braces !== null
          ? this.hasComments(Span.before(span.start, braces.lead)) || this.hasComments(Span.after(braces.trail, span.end))
          : this.hasComments(span);
    // A comment directly above, with no blank line in between.
    const iterator = pinned(commentsIn(this.file, before));
    let sum: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) sum = next;
    let leads: boolean;
    if (sum !== null) {
      const gap = this.slice(sum.span().between(span));
      leads = Math.max(immutableCountChar(gap, 10), immutableCountChar(gap, 13)) < 2;
    } else {
      leads = false;
    }
    // Leave `import {} from "a"` alone.
    // `import type a, { b }` is a syntax error.
    const canGrow =
      import_.namespace() === null &&
      import_.phase() === null &&
      (braces !== null) === import_.hasNamedImports() &&
      (import_.default() !== null || !import_.named().isEmpty(ImportSpec)) &&
      !(import_.isTypeOnly() && import_.default() !== null);
    return new Entry(
      statement,
      import_,
      braces,
      canGrow,
      /* canBeRemoved */ canGrow && !hasCommentsInside && !leads && !this.hasComments(lineRest),
    );
  }

  /** Same module, same `type` keyword, same import attributes. */
  isSameKind(this: Pinned<Tidy>, a: Entry, b: Entry): boolean {
    if (!a.import_.spec().eq2(b.import_.spec())) return false;
    const clause = this.slice(a.import_.clauseSpan());
    let bytes: Bytes | null;
    if (a.import_.isTypeOnly()) {
      let count = 0;
      for (const item of clause) {
        if (!isAsciiLetter(item)) break;
        count++;
      }
      bytes = count <= clause.length ? cut(clause, 0, count) : NOTHING;
    } else {
      bytes = null;
    }
    // `type`, or Flow's `typeof`.
    const clause2 = this.slice(b.import_.clauseSpan());
    let bytes2: Bytes | null;
    if (b.import_.isTypeOnly()) {
      let count = 0;
      for (const item of clause2) {
        if (!isAsciiLetter(item)) break;
        count++;
      }
      bytes2 = count <= clause2.length ? cut(clause2, 0, count) : NOTHING;
    } else {
      bytes2 = null;
    }
    if (!(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2))) return false;
    const f = (it: Entry): [Bytes, Pinned<Vec<[Bytes, Bytes]>>] | null => {
      const attributes = it.import_.attributes();
      if (attributes === null) return null;
      const iterator: Pinned<Iter<Prop>> = attributes.entries().iter();
      const keyword = this.slice(attributes.keywordSpan());
      const all = pinned(new Vec<[Bytes, Bytes]>());
      for (let entry: Prop | null = iterator.next(Prop); entry !== null; entry = iterator.next(Prop)) {
        const entryKey = entry.key();
        const key = entryKey !== null ? entryKey.span(this.file) : null;
        const expr = entry.value();
        const value = expr !== null ? expr.span() : null;
        all.push([withoutQuotes(this.slice(key ?? Span.default())), withoutQuotes(this.slice(value ?? Span.default()))]);
      }
      return [keyword, all];
    };
    const bytess = f(a);
    const f2 = (it: Entry): [Bytes, Pinned<Vec<[Bytes, Bytes]>>] | null => {
      const attributes = it.import_.attributes();
      if (attributes === null) return null;
      const iterator: Pinned<Iter<Prop>> = attributes.entries().iter();
      const keyword = this.slice(attributes.keywordSpan());
      const all = pinned(new Vec<[Bytes, Bytes]>());
      for (let entry: Prop | null = iterator.next(Prop); entry !== null; entry = iterator.next(Prop)) {
        const entryKey = entry.key();
        const key = entryKey !== null ? entryKey.span(this.file) : null;
        const expr = entry.value();
        const value = expr !== null ? expr.span() : null;
        all.push([withoutQuotes(this.slice(key ?? Span.default())), withoutQuotes(this.slice(value ?? Span.default()))]);
      }
      return [keyword, all];
    };
    const f22 = f2(b);
    let holds: boolean = false;
    if (bytess !== null && f22 !== null) {
      const list = bytess[1];
      const list2 = f22[1];
      holds = isSame(bytess[0], f22[0]) && isSameList(list.all(), list2.all(), (x, y) => isSame(x[0], y[0]) && isSame(x[1], y[1]));
    }
    return (bytess === null && f22 === null) || holds;
  }

  isLineCommentAtEnd(this: Pinned<Tidy>, span: Span): boolean {
    const iterator = pinned(commentsIn(this.file, span));
    let sum: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) sum = next;
    return sum !== null && sum.raw.kind === TokenKind.Line && !containsJsLineBreak(this.slice(Span.after(sum.span(), span.end)));
  }

  push(this: Pinned<Tidy>, span: Span, out: Pinned<NativePieces>): void {
    out.push(this.slice(span), this.isLineCommentAtEnd(span));
  }

  /** Writes the comments in `span`. `leads` means they belong to the name that follows. */
  pushComments(this: Pinned<Tidy>, span: Span, leads: boolean, out: Pinned<NativePieces>): void {
    const iterator = pinned(commentsIn(this.file, span));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      const isLine = comment.raw.kind === TokenKind.Line;
      // A leading line comment needs its own line, or it would attach to the previous name.
      out.push(leads && isLine ? letters("\n") : letters(" "), false);
      out.push(this.slice(comment.span()), isLine);
    }
  }

  /** Writes `chunks` as the contents of the braces. */
  writeNames(this: Pinned<Tidy>, chunks: Lasting<Chunk[]>, out: Pinned<NativePieces>): void {
    for (const chunk of chunks) {
      this.pushComments(chunk.lead, true, out);
      this.push(chunk.beforeComma, out);
      // A block comment after the comma would attach to the next name, so the comma goes after it.
      const at = chunk.afterComma;
      const iterator = pinned(commentsIn(this.file, at));
      let found: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next.raw.kind === TokenKind.Line) {
          found = true;
          break;
        }
      }
      let commaIsFirst = found;
      if (!commaIsFirst) {
        const at = chunk.trail;
        const iterator = pinned(commentsIn(this.file, at));
        let holds: boolean = false;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (next.raw.kind === TokenKind.Line) {
            holds = true;
            break;
          }
        }
        commaIsFirst = holds;
      }
      if (commaIsFirst) out.push(letters(","), false);
      this.push(chunk.afterComma, out);
      this.pushComments(chunk.trail, false, out);
      if (!commaIsFirst) out.push(letters(","), false);
    }
  }

  /** Sorts `chunks` and drops exact duplicates. Returns true if anything changed. */
  sort(this: Pinned<Tidy>, chunks: Pinned<Vec<Chunk>>): boolean {
    const before = mappedList<Chunk, u32>(chunks.all(), item => item.beforeComma.start);
    mergeSortSliceBy(chunks.all(), (a, b) => this.compare(a.spec, b.spec));
    chunks.dedupAt((i, k) => !this.hasOwnComments(chunks.room[i]) && this.isSameName(chunks.room[i].spec, chunks.room[k].spec));
    const chunks2 = chunks.all();
    const all = before.all();
    const count = chunks2.length;
    return !(count === all.length && allFrom(0, count, i => chunks2[i].beforeComma.start === all[i]));
  }

  /** Deletes `statement`, and the whole line if nothing else is on it. */
  remove(this: Pinned<Tidy>, statement: Stmt): void {
    let span = statement.span();
    const before = this.slice(Span.before(0, span));
    const after = this.slice(Span.after(span, this.text.length >>> 0));
    const lastIndex = lastIndexOfAny(before, letters("\n\r"));
    const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
    const lineLen = indexOfAny(after, letters("\n\r")) ?? after.length;
    const onLineBefore = cut(before, lineStart);
    const onLineAfter = cut(after, 0, lineLen);
    if (trimAscii(onLineBefore).length === 0 && trimAscii(onLineAfter).length === 0) {
      const x = cut(after, lineLen);
      const lineBreak = x.length >= 2 && x[0] === 13 && x[1] === 10 ? 2 : x.length >= 1 ? 1 : 0;
      span = Span.new(lineStart >>> 0, (span.end + ((lineLen + lineBreak) >>> 0)) >>> 0);
    }
    this.changes.push([span, new Buf()]);
  }

  /** Rewrites `target` to import `default` and `chunks`. */
  rewrite(this: Pinned<Tidy>, target: Entry, default_: Span | null, chunks: Lasting<Chunk[]>): void {
    const names = pinned(NativePieces.default());
    const braces = target.braces;
    const ownDefault = target.import_.default();
    if (braces !== null) {
      // These comments are part of `chunks` now.
      if (braces.chunks.length !== 0) {
        const comments = pinned(commentsIn(this.file, braces.lead));
        const comments2 = pinned(commentsIn(this.file, braces.trail));
        for (const item of recordsOf<Tokens>([comments, comments2])) {
          const iterator = pinned(item.copy());
          for (let next = iterator.next(); next !== null; next = iterator.next()) this.changes.push([next.span(), new Buf()]);
        }
      }
      if (default_ !== null && ownDefault === null) {
        const text = pinned(concat(this.slice(default_), letters(", ")));
        this.changes.push([Span.empty(braces.open), text]);
      }
      this.writeNames(chunks, names);
      this.push(braces.tail, names);
      if (names.endsInLineComment) names.text.push(10);
      const inside = Span.new((braces.open + 1) >>> 0, braces.close);
      this.changes.push([inside, names.text.moved()]);
      return;
    }
    if (braces === null && ownDefault !== null && chunks.length !== 0) {
      // Insert after any comments that belong to the default import.
      const ownDefaultDefault = ownDefault.span();
      const source = target.import_.specSpan() ?? Span.default();
      const from = this.find(ownDefaultDefault.between(source), ch("f"));
      const aboutDefault = Span.after(ownDefaultDefault, from ?? ownDefaultDefault.end);
      const iterator = pinned(commentsIn(this.file, aboutDefault));
      let sum: TokensToken | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) sum = next;
      names.endsInLineComment = sum !== null && sum.raw.kind === TokenKind.Line;
      names.push(letters(", {"), false);
      this.writeNames(chunks, names);
      names.push(letters(" }"), false);
      const at = sum !== null ? sum.span().end : ownDefaultDefault.end;
      this.changes.push([Span.empty(at), names.text.moved()]);
    }
  }

  /** Tidies one run of imports with no barrier in it. */
  tidy(this: Pinned<Tidy>, entries: Lasting<Entry[]>): void {
    const isSeen = pinned(vecOf(filled(entries.length, false)));
    for (let at = 0; at < entries.length; at++) {
      const first = entries[at];
      if (isSeen.room[at]) continue;
      // All imports that could merge with `first`.
      const end = entries.length;
      const group = pinned(new Vec<usize>());
      for (let item = at; item < end; item++) {
        if (!(item === at || (!isSeen.room[item] && this.isSameKind(first, entries[item])))) continue;
        group.push(item);
      }
      for (const item of group.all()) isSeen.room[item] = true;
      const found =
        group.all().find(item => {
          if (!entries[item].canGrow) return false;
          return !entries[item].canBeRemoved;
        }) ?? null;
      const result = found;
      let x: usize | null;
      if (result !== null) {
        x = result;
      } else {
        const found =
          group.all().find(item => {
            if (!entries[item].canGrow) return false;
            // Prefer a target that can't be removed, then one whose `}` has a comment before it, so that comment stays put.
            const braces = entries[item].braces;
            return braces !== null && this.hasComments(braces.tail);
          }) ?? null;
        x = found;
      }
      let target: usize | null;
      if (x !== null) {
        target = x;
      } else {
        const all = group.all();
        target = group.all().find(item => entries[item].canGrow) ?? null;
      }
      let span: Span | null;
      if (target !== null) {
        const f = (it: usize): Span | null => {
          const ident = entries[it].import_.default();
          if (ident === null) return null;
          return ident.span();
        };
        span = f(target);
      } else {
        span = null;
      }
      let default_ = span;
      const merged = pinned(new Vec<Chunk>());
      for (const index of group.all()) {
        const entry = entries[index];
        if (target === index) {
          const braces = entry.braces;
          merged.add((braces !== null ? pinned(this.chunksOf(braces, false)) : pinned(new Vec<Chunk>())).all());
          continue;
        }
        const other = entry.import_.default();
        let hasSameDefault: boolean;
        if (default_ !== null && other !== null) {
          const span = this.slice(other.span());
          hasSameDefault = isSame(this.slice(default_), span);
        } else {
          hasSameDefault = true;
        }
        if (target !== null && entry.canBeRemoved && hasSameDefault) {
          if (default_ !== null) {
            default_ = default_;
          } else {
            const f = (): Span | null => {
              const ident = entry.import_.default();
              if (ident === null) return null;
              return ident.span();
            };
            default_ = f();
          }
          const braces = entry.braces;
          merged.add((braces !== null ? pinned(this.chunksOf(braces, true)) : pinned(new Vec<Chunk>())).all());
          this.remove(entry.statement);
          continue;
        }
        const braces = entry.braces;
        const own = braces !== null ? pinned(this.chunksOf(braces, false)) : pinned(new Vec<Chunk>());
        if (this.sort(own)) this.rewrite(entry, null, own.all());
      }
      if (target !== null) {
        const entriesTarget = entries[target];
        const braces = entriesTarget.braces;
        const ownNames = braces !== null ? braces.chunks.length : 0;
        const hasGrown = merged.length > ownNames || (default_ !== null) !== (entriesTarget.import_.default() !== null);
        if (this.sort(merged) || hasGrown) this.rewrite(entriesTarget, default_, merged.all());
      }
    }
  }

  /** Cheap check for unsorted names or a module that is imported twice. False positives are fine. */
  mayBeUntidy(this: Pinned<Tidy>): boolean {
    const modules = pinned(new Vec<Bytes>());
    for (const statement of astBody(this.file).each(Stmt)) {
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Import) continue;
      const import_ = kind.value;
      const named = import_.named();
      const iterator: Pinned<Iter<ImportSpec>> = named.iter();
      const namedIterator: Pinned<Iter<ImportSpec>> = named.iter();
      const all = pinned(new Vec<ImportSpec>());
      let count = 0;
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        if (!(count++ >= 1)) continue;
        all.push(next);
      }
      const importSpecs = all.all();
      let found: boolean = false;
      let count2 = 0;
      for (let next: ImportSpec | null = namedIterator.next(ImportSpec); next !== null; next = namedIterator.next(ImportSpec)) {
        if (count2 >= importSpecs.length) break;
        const i = count2++;
        if (this.compare(next, importSpecs[i]) !== -1) {
          found = true;
          break;
        }
      }
      if (found) return true;
      if (!import_.isSideEffect()) modules.push(import_.spec().bytes());
    }
    sortSlice_U8s(modules.all());
    const all = modules.all();
    const bytess = modules.all();
    const count = Math.min(all.length, bytess.length - 1);
    return anyFrom(0, count, i => isSame(all[i], bytess[1 + i]));
  }
}

/** One import in a run of consecutive imports. */
class Entry implements Value {
  constructor(
    readonly statement: Stmt,
    readonly import_: Import,
    readonly braces: Pinned<Braces> | null,
    /** Other imports can merge into this one. */
    readonly canGrow: boolean,
    /** This import can be merged into another one and removed. */
    readonly canBeRemoved: boolean,
  ) {}
}

/** Strips the quotes from `"a"` or `'a'`. */
function withoutQuotes(text: Bytes): Bytes {
  if (
    text.length >= 2 &&
    (text[0] === ch('"') || text[0] === ch("'")) &&
    (text[text.length - 1] === ch('"') || text[text.length - 1] === ch("'"))
  ) {
    const inner = cut(text, 1, text.length - 1);
    return inner;
  }
  return text;
}

/** Returns the text of `file` with sorted names and merged imports, or `null` if nothing changes. */
export function preprocess(file: File): Pinned<Buf> | null {
  const text = file.hir.text;
  const tidy = pinned(new Tidy(file, text, new Vec<[Span, Pinned<Buf>]>()));
  if (!tidy.mayBeUntidy()) return null;
  const body = astBody(file);
  const entries = pinned(new Vec<Entry>());
  let previousEnd: u32 = 0;
  let count = 0;
  for (const statement of body.each(Stmt)) {
    const i = count++;
    const span = statement.span();
    const stmt = body.get(i + 1, Stmt);
    const nextStart = stmt !== null ? stmt.span().start : text.length >>> 0;
    const surrounding = Span.before(previousEnd, span);
    const tidySurrounding = tidy.restOfLine(span, nextStart);
    previousEnd = tidySurrounding.end;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Import && !kind.value.isSideEffect() && !tidy.hasIgnoreComment([surrounding, tidySurrounding])) {
      const import_ = kind.value;
      entries.push(tidy.entry(statement, import_, [surrounding, tidySurrounding]));
    } else {
      tidy.tidy(entries.all());
      entries.length = 0;
    }
  }
  tidy.tidy(entries.all());
  const changes = tidy.changes;
  if (changes.length === 0) return null;
  sortSliceByKey<[Span, Pinned<Buf>], u32>(changes.all(), it => it[0].start, u32Cmp);
  const out = pinned(new Buf(text.length));
  let from: usize = 0;
  const all = changes.all();
  for (const [span, new_] of all) {
    if (!(from <= span.start && span.start <= text.length)) return null;
    out.add(cut(text, from, span.start));
    out.add(new_.bytes());
    from = span.end;
  }
  if (from > text.length) return null;
  out.add(cut(text, from));
  return out;
}

/** Every binding `file` imports, plus all of its comments. */
function summary(file: File): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Bytes>>] {
  const names = pinned(new Vec<Pinned<Buf>>());
  for (const statement of astBody(file).each(Stmt)) {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Import) continue;
    const import_ = kind.value;
    const it = import_.attributes();
    const attributes = it !== null ? slice(file, it.keywordSpan().to(it.bracesSpan())) : NOTHING;
    const attributes2 = pinned(new Buf());
    for (const attribute of attributes) {
      if (!(!isAsciiBlank(attribute) && !(attribute === 34 || attribute === 39 || attribute === 44))) continue;
      attributes2.push(attribute);
    }
    if (import_.default() === null && import_.namespace() === null && import_.named().isEmpty(ImportSpec)) {
      const kind = twoBytes(bitOf(import_.isTypeOnly()), 0);
      const parts = import_.spec().bytes();
      const buf = pinned(new Buf());
      let isFirst = true;
      const bytess: Lasting<Bytes[]> = [parts, attributes2.bytes(), kind, NOTHING, NOTHING];
      for (const item of bytess) {
        if (!isFirst) buf.push(0);
        isFirst = false;
        buf.add(item);
      }
      names.push(buf);
    }
    const default_ = import_.default();
    if (default_ !== null) {
      const local = slice(file, default_.span());
      const kind = twoBytes(bitOf(import_.isTypeOnly()), 0);
      const parts = import_.spec().bytes();
      const buf = pinned(new Buf());
      let isFirst = true;
      const bytess: Lasting<Bytes[]> = [parts, attributes2.bytes(), kind, letters("default"), local];
      for (const item of bytess) {
        if (!isFirst) buf.push(0);
        isFirst = false;
        buf.add(item);
      }
      names.push(buf);
    }
    const namespace = import_.namespace();
    if (namespace !== null) {
      const local = slice(file, namespace.span());
      const kind = twoBytes(bitOf(import_.isTypeOnly()), 0);
      const parts = import_.spec().bytes();
      const buf = pinned(new Buf());
      let isFirst = true;
      const bytess: Lasting<Bytes[]> = [parts, attributes2.bytes(), kind, letters("*"), local];
      for (const item of bytess) {
        if (!isFirst) buf.push(0);
        isFirst = false;
        buf.add(item);
      }
      names.push(buf);
    }
    for (const spec of import_.named().each(ImportSpec)) {
      const imported = withoutQuotes(slice(file, spec.imported().span()));
      const local = slice(file, spec.local().span());
      const isType = spec.isTypeOnly();
      const kind = twoBytes(bitOf(import_.isTypeOnly()), bitOf(isType));
      const parts = import_.spec().bytes();
      const buf = pinned(new Buf());
      let isFirst = true;
      const bytess: Lasting<Bytes[]> = [parts, attributes2.bytes(), kind, imported, local];
      for (const item of bytess) {
        if (!isFirst) buf.push(0);
        isFirst = false;
        buf.add(item);
      }
      names.push(buf);
    }
  }
  sortSlice_VecU8(names.all());
  names.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const iterator = pinned(comments(file));
  const comments2 = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) comments2.push(slice(file, next.span()));
  sortSlice_U8s(comments2.all());
  return [names, comments2];
}

/** Checks that `after`, the parsed output of `preprocess`, still imports the same bindings and has the same comments. */
export function keepsImports(before: File, after: File): boolean {
  if (after.hasParseErrors) return false;
  const bufs = summary(before);
  const afterSummary = summary(after);
  const list = bufs[0];
  const afterSummaryList = afterSummary[0];
  const bufsList = bufs[1];
  const list2 = afterSummary[1];
  return (
    isSameList(list.all(), afterSummaryList.all(), (x, y) => isSame(x.bytes(), y.bytes())) &&
    isSameList(bufsList.all(), list2.all(), (x, y) => isSame(x, y))
  );
}
