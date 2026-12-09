"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiDigit, isSame, kept } from "../../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Searcher } from "../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, immutableLastIndexOfChar, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Ast, type Flags, NodeType, RegexAstKindKind } from "./ast.ts";
import { parseFlags, parsePattern } from "./parser.ts";
import { Subject } from "./subject.ts";
import { Mode, Options, SyntaxError, ThrownValidatorSyntaxError } from "./validator.ts";
import { codePointAt, unitAt } from "./wtf8.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { compiledExec, compiledOffsetsLen, newCompiled } from "../../model/yarr.ts";
import {
  DOT_ALL,
  GLOBAL,
  HAS_INDICES,
  IGNORE_CASE,
  MULTILINE,
  NO_MATCH,
  STICKY,
  ThrownYarrError,
  UNICODE,
  UNICODE_SETS,
  YarrError,
} from "../../yarr/index.ts";

/** V8's `EscapeRegExpPattern`: the `regex.source` for the pattern `text`. */
export function escapeSource(text: Cow<Bytes, Pinned<Buf>>): Cow<Bytes, Pinned<Buf>> {
  if (cowDeref_U8s(text).length === 0) return { kind: CowKind.Borrowed, value: letters("(?:)") };
  if (indexOfAny(cowDeref_U8s(text), letters("/\n\r\xe2")) === null) return text;
  const source = pinned(new Buf(cowDeref_U8s(text).length + 4));
  let isEscaped: boolean = false;
  let isInClass: boolean = false;
  let rest: Bytes = cowDeref_U8s(text);
  for (;;) {
    if (rest.length < 1) break;
    const byte = rest[0];
    const after = cut(rest, 1);
    const lineTerminator: [Bytes, usize] | null =
      rest.length >= 1 && rest[0] === 10
        ? [letters("n"), 1]
        : rest.length >= 1 && rest[0] === 13
          ? [letters("r"), 1]
          : rest.length >= 3 && rest[0] === 226 && rest[1] === 128 && rest[2] === 168
            ? [letters("u2028"), 3]
            : rest.length >= 3 && rest[0] === 226 && rest[1] === 128 && rest[2] === 169
              ? [letters("u2029"), 3]
              : null;
    if (lineTerminator !== null) {
      const [escape, len] = lineTerminator;
      if (!isEscaped) source.push(ch("\\"));
      source.add(escape);
      isEscaped = false;
      rest = cut(rest, len);
      continue;
    }
    if (!isEscaped) {
      switch (byte) {
        case ch("/"):
          if (!isInClass) {
            source.push(ch("\\"));
            break;
          }
          break;
        case ch("["):
          isInClass = true;
          break;
        case ch("]"):
          isInClass = false;
          break;
      }
    }
    isEscaped = !isEscaped && byte === ch("\\");
    source.push(byte);
    rest = after;
  }
  return { kind: CowKind.Owned, value: source };
}

/** Each group name with the indexes of its groups, ordered by the names' first appearance. */
function groupNames(ast: Pinned<Ast>): Vec<[Bytes, Pinned<Vec<u32>>]> {
  const names = pinned(new Vec<[Bytes, Pinned<Vec<u32>>]>());
  const iterator = pinned(ast.getRoot().descendants());
  let count = 0;
  for (let group = iterator.next(); group !== null; group = iterator.next()) {
    if (group.ty() !== NodeType.CapturingGroup) continue;
    const i = count++;
    const kind = group.kind();
    if (!(kind.kind === RegexAstKindKind.CapturingGroup && kind.name !== null)) continue;
    const name = kind.name;
    const index = ((i >>> 0) + 1) >>> 0;
    const all = names.all();
    let known: One<[Bytes, Pinned<Vec<u32>>]> | null = null;
    for (let i2 = 0; i2 < all.length; i2++) {
      if (isSame(all[i2][0], name)) {
        known = oneOf(all, i2);
        break;
      }
    }
    if (known !== null) known[0][1].push(index);
    else names.push([kept(name), vecOf([index])]);
  }
  return names.moved();
}

/** `pattern` must be valid. */
function compile(pattern: Bytes, flags: Flags): Searcher {
  const bits: Lasting<[boolean, u16][]> = [
    [flags.hasIndices, HAS_INDICES],
    [flags.global, GLOBAL],
    [flags.ignoreCase, IGNORE_CASE],
    [flags.multiline, MULTILINE],
    [flags.dotAll, DOT_ALL],
    [flags.unicode, UNICODE],
    [flags.unicodeSets, UNICODE_SETS],
    [flags.sticky, STICKY],
  ];
  let sum: u16 = 0;
  for (const bit of bits) {
    if (!bit[0]) continue;
    sum |= bit[1];
  }
  try {
    return newCompiled(Subject.new(pattern, false).text(), sum);
  } catch (e) {
    if (!(e instanceof ThrownYarrError)) throw e;
    const error = e.error;
    let x: string;
    switch (error) {
      case YarrError.TooLarge:
        x = "Regular expression too large";
        break;
      case YarrError.UnknownProperty:
        x = "Invalid property name";
        break;
      default:
        x = "JavaScriptCore does not accept it";
        break;
    }
    throw new ThrownValidatorSyntaxError(SyntaxError.unsupported(x));
  }
}

/** `new RegExp(pattern, flags)` */
export class Regex implements Value {
  constructor(
    public compiled: Searcher,
    public flags: Flags,
    public source: Bytes,
    /** Number of groups, counting the whole match as the first. */
    public groupCount: u32,
    /** Each group name and the groups that have it. */
    readonly names: Inline<Pinned<Vec<[Bytes, Pinned<Vec<u32>>]>>>,
  ) {}

  moved(): Regex {
    return new Regex(this.compiled, this.flags, this.source, this.groupCount, this.names.moved());
  }

  fmt(this: Pinned<Regex>, f: Formatter): true | null {
    "use inline";
    f.add(`/${asUtf8(this.source)}/${displayed(this.flags)}`);
    return true;
  }

  /** `new RegExp(pattern, flags)` */
  static new(pattern: string, flags: string): Regex {
    "use inline";
    return Regex.fromBytes(bytesNear(pattern), bytesNear(flags));
  }

  /** `new RegExp(pattern, flags)` */
  static fromBytes(pattern: Bytes, flags: Bytes): Regex {
    const flags2 = parseFlags(flags, Options.default());
    const mode = new Mode(flags2.unicode, flags2.unicodeSets);
    const ast = pinned(parsePattern(pattern, mode, Options.default()));
    const compiled = compile(pattern, flags2);
    const source = escapeSource({ kind: CowKind.Borrowed, value: pattern });
    const buf: Pinned<Buf> = source.kind === CowKind.Borrowed ? Buf.of(source.value) : source.value;
    const iterator = pinned(ast.getRoot().descendants());
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.ty() !== NodeType.CapturingGroup) continue;
      count++;
    }
    return new Regex(compiled, flags2, /* source */ buf.bytes(), ((count >>> 0) + 1) >>> 0, groupNames(ast));
  }

  /**
   * `/pattern/flags`, for a regular expression in a rule's source.
   *
   * # Panics
   * If it's invalid.
   */
  static literal(literal: string): Regex {
    const end = immutableLastIndexOfChar(bytesNear(literal), ch("/")) ?? 0;
    const pattern: Bytes = 1 <= end && end <= literal.length ? bytesNear(literal.slice(1, end)) : NOTHING;
    let regex: Pinned<Regex> | ThrownValidatorSyntaxError;
    try {
      const from = end + 1;
      regex = Regex.fromBytes(pattern, from <= literal.length ? bytesNear(literal.slice(from, literal.length)) : NOTHING);
    } catch (e) {
      if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
      regex = e;
    }
    if (!(regex instanceof ThrownValidatorSyntaxError) && literal.length > 0 && literal.charCodeAt(0) === ch("/")) return regex.moved();
    if (!(regex instanceof ThrownValidatorSyntaxError)) unreachable();
    if (!(regex instanceof ThrownValidatorSyntaxError)) unreachable();
    unreachable();
  }

  /** True if a character is a code point, i.e. with the `u` or `v` flag. */
  isUnicode(this: Pinned<Regex>): boolean {
    return this.flags.unicode || this.flags.unicodeSets;
  }

  /**
   * True if `compiled` matches at or after the byte offset `start`. On a match, `slots` has
   * indices into `subject.text()`.
   */
  matches(this: Pinned<Regex>, compiled: Searcher, subjects: Pinned<Subject>, start: usize, slots: Pinned<Vec<u32>>): boolean {
    if (subjects.isTooLong() || start > subjects.bytes.length) return false;
    slots.resize(compiledOffsetsLen(compiled), NO_MATCH);
    if (!this.isUnicode()) return compiledExec(compiled, subjects.text(), subjects.indexOf(start), slots.all());
    // JavaScriptCore's `RegExp.matchInlineAtCodePointBoundaries`: Yarr also tries between the halves of a surrogate pair.
    let from: u32 = subjects.indexOf(subjects.codePointStart(start));
    while (compiledExec(compiled, subjects.text(), from, slots.all())) {
      if (slots.length > 0) {
        const found = slots.room[0];
        if (found > from && subjects.splitsPair(found)) {
          from = (found + 1) >>> 0;
          continue;
        }
      }
      return true;
    }
    return false;
  }

  /** Byte offsets of `compiled`'s first match at or after `start`. */
  run(this: Pinned<Regex>, compiled: Searcher, subjects: Pinned<Subject>, start: usize): Pinned<Vec<u32>> | null {
    const slots = pinned(new Vec<u32>(64));
    if (!this.matches(compiled, subjects, start, slots)) return null;
    slots.truncate(this.groupCount * 2);
    subjects.toOffsets(slots.all());
    return slots;
  }

  findIn(this: Pinned<Regex>, subject: Pinned<Subject>, start: usize): Match | null {
    const slots = this.run(this.compiled, subject, start);
    if (slots === null) return null;
    if (slots.length === 0) return null;
    if (1 >= slots.length) return null;
    return new Match(subject.bytes, slots.room[0], slots.room[1]);
  }

  execIn(this: Pinned<Regex>, compiled: Searcher, subject: Pinned<Subject>, start: usize): Captures | null {
    "use inline";
    const slots = this.run(compiled, subject, start);
    if (slots === null) return null;
    return new Captures(this, subject.bytes, slots);
  }

  /** `regex.test(text)`, from the start of the text. */
  test(this: Pinned<Regex>, text: Bytes): boolean {
    "use inline";
    const subject = pinned(Subject.new(text, false));
    const room = pinned(new Vec<u32>(64));
    return this.matches(this.compiled, subject, 0, room);
  }

  /** `regex.exec(text)`, from the start of the text, when the groups aren't needed. */
  find(this: Pinned<Regex>, text: Bytes): Match | null {
    return this.findAt(text, 0);
  }

  /** The first match that starts at or after `start`. With the `y` flag, only at `start`. */
  findAt(this: Pinned<Regex>, text: Bytes, start: usize): Match | null {
    return this.findIn(Subject.new(text, true), start);
  }

  /**
   * `regex.lastIndex = start; regex.exec(text)` for a regular expression with the `g` or `y` flag.
   * Without them JavaScript starts at 0.
   */
  execAt(this: Pinned<Regex>, text: Bytes, start: usize): Captures | null {
    return this.execIn(this.compiled, Subject.new(text, true), start);
  }

  /** The specification's `AdvanceStringIndex`. */
  advance(this: Pinned<Regex>, text: Bytes, index: usize): usize {
    if (index >= text.length) return index + 1;
    return index + (this.isUnicode() ? codePointAt(text, index)[1] : unitAt(text, index)[1]);
  }

  /**
   * `text.replace(regex, replacement)`. `$1`, `$&`, `$<name>`, .. in `replacement` mean what
   * they mean in JavaScript.
   */
  replace(this: Pinned<Regex>, text: Bytes, replacement: Bytes): Cow<Bytes, Pinned<Buf>> {
    if (!containsChar(replacement, ch("$"))) {
      return this.replaceWith(text, (given, out) => {
        out.add(replacement);
      });
    }
    return this.replaceWith(text, (captures, out) => {
      captures.expand(replacement, out);
    });
  }

  /** `text.replace(regex, (...) => ..)`. `replacer` appends the replacement for the match. */
  replaceWith(this: Pinned<Regex>, text: Bytes, replacer: (a: Captures, b: Pinned<Buf>) => void): Cow<Bytes, Pinned<Buf>> {
    const out = pinned(new Buf());
    let copied: usize = 0;
    const subject = pinned(Subject.new(text, true));
    let next: usize | null = 0 as usize | null;
    const next2 = (): Captures | null => {
      const x = next;
      if (x === null) return null;
      const found = this.execIn(this.compiled, subject, x);
      next = found !== null ? (found.start() === found.end() ? this.advance(text, found.end()) : found.end()) : null;
      return found;
    };
    const most = this.flags.global ? USIZE_MAX : 1;
    let count = 0;
    while (count < most) {
      const captures = next2();
      if (captures === null) break;
      count++;
      const to = captures.start();
      out.add(copied <= to && to <= text.length ? cut(text, copied, to) : NOTHING);
      replacer(captures, out);
      copied = captures.end();
    }
    if (copied === 0 && out.length === 0) return { kind: CowKind.Borrowed, value: text };
    out.add(copied <= text.length ? cut(text, copied) : NOTHING);
    return { kind: CowKind.Owned, value: out };
  }
}

/** The range that a regular expression, or one of its groups, matched. */
export class Match implements Value {
  constructor(
    readonly text: Bytes,
    readonly start: u32,
    readonly end: u32,
  ) {}

  range(): [usize, usize] {
    return [this.start, this.end];
  }

  isEmpty(): boolean {
    return this.start === this.end;
  }

  /** `match[0]` */
  asBytes(): Bytes {
    "use inline";
    const [from, to]: [usize, usize] = this.range();
    return from <= to && to <= this.text.length ? cut(this.text, from, to) : NOTHING;
  }
}

/** The result of `regex.exec(text)`. */
export class Captures implements Value {
  constructor(
    readonly regex: Pinned<Regex>,
    readonly text: Bytes,
    readonly slots: Pinned<Vec<u32>>,
  ) {}

  /** `match[index]`. `null` is `undefined`: there's no such group, or it didn't participate in the match. */
  get(index: usize): Match | null {
    if (index >= this.regex.groupCount) return null;
    const at = index * 2;
    if (at >= this.slots.length) return null;
    const at2 = index * 2 + 1;
    if (at2 >= this.slots.length) return null;
    const start = this.slots.room[at];
    const end = this.slots.room[at2];
    return start !== NO_MATCH && end !== NO_MATCH ? new Match(this.text, start, end) : null;
  }

  /** `match.groups[name]` */
  withName(name: Bytes): Match | null {
    const found =
      this.regex.names.all().find(([known]) => {
        return isSame(known, name);
      }) ?? null;
    if (found === null) return null;
    const groups = found[1];
    const all = groups.all();
    let match: Match | null = null;
    for (const item of all) {
      const match2 = this.get(item);
      if (match2 !== null) {
        match = match2;
        break;
      }
    }
    return match;
  }

  /** `match.index`, in bytes. */
  start(): usize {
    "use inline";
    return this.slots.length > 0 ? this.slots.room[0] : 0;
  }

  /** End of the match. With the `g` or `y` flag, that's `regex.lastIndex` afterwards. */
  end(): usize {
    "use inline";
    return 1 < this.slots.length ? this.slots.room[1] : 0;
  }

  /** `match[0]` */
  asBytes(): Bytes {
    "use inline";
    const from = this.start();
    const to = this.end();
    return from <= to && to <= this.text.length ? cut(this.text, from, to) : NOTHING;
  }

  /** `match[index] ?? ""` */
  bytes(index: usize): Bytes {
    const match = this.get(index);
    return match !== null ? match.asBytes() : OF_TEXT_TABLE;
  }

  /** The specification's `GetSubstitution`: appends `template` with `$1`, `$&`, .. replaced. */
  expand(template: Bytes, out: Pinned<Buf>): void {
    let rest = template;
    for (;;) {
      const dollar = indexOfCharUsize(rest, ch("$"));
      if (dollar === null) break;
      out.add(dollar <= rest.length ? cut(rest, 0, dollar) : NOTHING);
      rest = dollar <= rest.length ? cut(rest, dollar) : NOTHING;
      let used: usize = 2;
      if (1 < rest.length && rest[1] === ch("$")) {
        out.push(ch("$"));
      } else if (1 < rest.length && rest[1] === ch("&")) {
        out.add(this.asBytes());
      } else if (1 < rest.length && rest[1] === ch("`")) {
        const to = this.start();
        out.add(to <= this.text.length ? cut(this.text, 0, to) : NOTHING);
      } else if (1 < rest.length && rest[1] === ch("'")) {
        const from = this.end();
        out.add(from <= this.text.length ? cut(this.text, from) : NOTHING);
      } else if (1 < rest.length && rest[1] >= ch("0") && rest[1] <= ch("9")) {
        const i = 1 as usize;
        const one = i < rest.length && isAsciiDigit(rest[i]) ? (rest[i] - ch("0")) & 255 : 0;
        const i2 = 2 as usize;
        const two: usize | null = i2 < rest.length && isAsciiDigit(rest[i2]) ? one * 10 + ((rest[i2] - ch("0")) & 255) : null;
        if (two !== null && two >= 1 && two < this.regex.groupCount) {
          used = 3;
          out.add(this.bytes(two));
        } else if (one >= 1 && one < this.regex.groupCount) {
          out.add(this.bytes(one));
        } else {
          used = 1;
          out.push(ch("$"));
        }
      } else if (1 < rest.length && rest[1] === ch("<") && this.regex.names.length !== 0) {
        const close: usize | null = indexOfCharUsize(rest, ch(">"));
        if (close !== null) {
          const name: Bytes = 2 <= close && close <= rest.length ? cut(rest, 2, close) : NOTHING;
          const withName: Match | null = this.withName(name);
          out.add(withName !== null ? withName.asBytes() : OF_TEXT_TABLE);
          used = close + 1;
        } else {
          out.addShort(0x3c24n, 2);
        }
      } else {
        used = 1;
        out.push(ch("$"));
      }
      rest = used <= rest.length ? cut(rest, used) : NOTHING;
    }
    out.add(rest);
  }
}
