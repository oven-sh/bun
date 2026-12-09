"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isAsciiDigit, isSame, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, orNull } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase, numberFract } from "../../../../rust/formatting.ts";
import { u64OfFloat } from "../../../../rust/integers.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { floatIn, mappedBytes } from "../../../../rust/rare.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, int, latin1, letters, u64 } from "dough";
import { parseDecimal } from "../../../bun-core/fmt.ts";
import { indexOfCharUsize, split, splitAny } from "../../../bun-core/string/immutable.ts";
import {
  trimJsWhitespace,
  trimUnicodeWhitespace,
  trimUnicodeWhitespaceEnd,
  trimUnicodeWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { u64TryFromTryFrom, u64TryFromWide } from "../../../common/answers.ts";
import { CHOICES_TABLE } from "../../../common/tables.ts";
import { Dots } from "../../../glob/matcher.ts";
import { Candidate, Pattern, ofFastGlob } from "../../../glob/pattern.ts";
import { UNLIMITED_WIDTH } from "./config.ts";
import { read } from "../fs.ts";
import { fromGlobsetClass, fromMinimatch, withoutEmptyAlternatives } from "../../glob.ts";
import { parse } from "../../json.ts";
import { inside, join } from "../../paths.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { jsonIntoString } from "../../../sema/json.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";

const FOR_OXFMT_TABLE: Lasting<Bytes[]> = [letters("tab"), letters("space")];
const FOR_OXFMT_LF_ETC: Lasting<Bytes[]> = [letters("lf"), letters("cr"), letters("crlf")];
const FOR_OXFMT_SINGLE_ETC: Lasting<Bytes[]> = [letters("single"), letters("double"), letters("auto")];

const enum ValueKind {
  Text,
  /** For Prettier: the result of `JSON.parse`. */
  Number,
  Bool,
  /** For oxfmt: a `usize`. */
  Whole,
  /** For oxfmt: `unset`. */
  Unset,
  /** For oxfmt: an invalid value for the property. It replaces the section's earlier value. */
  Invalid,
}
type EditorconfigValue =
  | { readonly kind: ValueKind.Text; readonly value: Pinned<Buf> }
  | { readonly kind: ValueKind.Number; readonly value: number }
  | { readonly kind: ValueKind.Bool; readonly value: boolean }
  | { readonly kind: ValueKind.Whole; readonly value: u64 }
  | { readonly kind: ValueKind.Unset }
  | { readonly kind: ValueKind.Invalid };

/** `[*.js]` and the properties under it. */
class Section implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    /**
     * Matches an absolute path for Prettier, and a path relative to the file's directory for oxfmt. `null` means it
     * matches no file.
     */
    public glob: Pinned<Pattern> | null,
    readonly properties: Inline<Pinned<Vec<[Pinned<Buf>, EditorconfigValue]>>>,
  ) {}

  moved(): Section {
    return new Section(this.name.moved(), this.glob, this.properties.moved());
  }

  become(this: Pinned<Section>, other: Section): void {
    this.name.become(other.name);
    this.glob = other.glob;
    this.properties.become(other.properties);
  }

  static new(name: Bytes, glob: Pinned<Pattern> | null): Section {
    "use inline";
    return new Section(Buf.of(name), glob, new Vec<[Pinned<Buf>, EditorconfigValue]>());
  }

  set(this: Pinned<Section>, key: Bytes, value: EditorconfigValue): void {
    const all = this.properties.all();
    let property: One<[Pinned<Buf>, EditorconfigValue]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0].bytes(), key)) {
        property = oneOf(all, i);
        break;
      }
    }
    if (property !== null) {
      property[0] = [property[0][0], value];
      return;
    }
    this.properties.push([Buf.of(key), value]);
  }
}

/** An `.editorconfig`. */
export class File implements Value {
  constructor(
    /** The directory the patterns are relative to. */
    readonly directory: Inline<Pinned<Buf>>,
    /** `root = true`: files in parent directories don't apply. */
    public isRoot: boolean,
    readonly sections: Inline<Pinned<Records<Section>>>,
  ) {}

  moved(): File {
    return new File(this.directory.moved(), this.isRoot, this.sections.moved());
  }

  static empty(directory: Bytes): File {
    "use inline";
    return new File(Buf.of(directory), false, new Records<Section>());
  }

  /**
   * `ini-simple-parser`'s `parse`, plus `processFileContents`. `null` if it throws, in which case the whole file is
   * ignored.
   */
  static parse(directory: Bytes, text: Bytes): Pinned<File> | null {
    const file = pinned(File.empty(directory));
    // The current section.
    let at: usize | null = null;
    const iterator = splitAny(text, letters("\r\n"));
    for (let line = iterator.next(); line !== null; line = iterator.next()) {
      const line2 = trimJsWhitespace(line);
      if (!(line2.length === 0 || (line2.length >= 1 && (line2[0] === ch("#") || line2[0] === ch(";"))))) {
        if (line2.length >= 2 && line2[0] === ch("[") && line2[line2.length - 1] === ch("]")) {
          const name = cut(line2, 1, line2.length - 1);
          // A repeated name continues the earlier section.
          const all = file.sections.all();
          const known = positionFrom(0, all.length, i => isSame(all[i].name.bytes(), name));
          if (known !== null) {
            at = known;
          } else {
            // A section with an empty name has no pattern.
            const glob: Pinned<Pattern> | null =
              name.length !== 0 ? Pattern.withDots(fromMinimatch(fullGlob(directory, name).bytes()).bytes(), Dots.SkipTraversal) : null;
            file.sections.push(Section.new(name, glob));
            at = file.sections.length - 1;
          }
        } else {
          if (line2.length >= 1 && line2[0] === ch("[")) return null;
          const equals = indexOfCharUsize(line2, ch("="));
          if (equals === null) return null;
          const key = pinned(mappedBytes(trimJsWhitespace(cut(line2, 0, equals)), lower));
          const raw = trimJsWhitespace(cut(line2, equals + 1));
          const editorconfigValue = valueForPrettier(key.bytes(), raw);
          const section = at !== null ? (at < file.sections.length ? file.sections.room[at] : null) : null;
          if (section !== null) section.set(key.bytes(), editorconfigValue);
          else if (section === null && isText(key.bytes(), "root")) file.isRoot = valueIsTruthy(editorconfigValue);
        }
      }
    }
    return file;
  }

  /** `EditorConfig::parse` */
  static parseAsOxfmt(directory: Bytes, text: Bytes): File {
    const file = pinned(File.empty(directory));
    // `str::lines`
    const iterator = split(text, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const line2 = trimUnicodeWhitespace(stripSuffix(line, "\r") ?? line);
      if (line2.length === 0 || (line2.length >= 1 && (line2[0] === ch("#") || line2[0] === ch(";")))) continue;
      if (line2.length >= 2 && line2[0] === ch("[") && line2[line2.length - 1] === ch("]")) {
        const name = cut(line2, 1, line2.length - 1);
        file.sections.push(Section.new(name, globsetGlob(name)));
      }
      // Lines after an unclosed section header belong to the previous section.
      const last = file.sections.length - 1;
      if (file.sections.length > 0) {
        const section = file.sections.room[last];
        const equals = indexOfCharUsize(line2, ch("="));
        if (equals !== null) {
          const key = trimUnicodeWhitespaceEnd(cut(line2, 0, equals));
          const value = valueForOxfmt(key, trimUnicodeWhitespaceStart(cut(line2, equals + 1)));
          if (value !== null) section.set(key, value);
        }
      }
    }
    return file.moved();
  }

  /** Reads the `.editorconfig` in `directory`, if any, the way Prettier does. */
  static read(directory: Bytes): Pinned<File> | null {
    const text: Pinned<Buf> | null = orNull(() => read(join(directory, letters(".editorconfig")).bytes()), ThrownSysErrorError);
    if (text === null) return null;
    return File.parse(directory, text.bytes()) ?? File.empty(directory);
  }

  /** Same, the way oxfmt does. */
  static readAsOxfmt(directory: Bytes): Pinned<File> | null {
    const text: Pinned<Buf> | null = orNull(() => read(join(directory, letters(".editorconfig")).bytes()), ThrownSysErrorError);
    if (text === null) return null;
    return File.parseAsOxfmt(directory, text.bytes());
  }
}

/** Matches any characters, `/` included. For stars that come after the start of a path segment, as in `a**b`. */
const ANYTHING: Bytes = bytesOf("{*,*/**/*}");

/** The run of `*` at some offset in a pattern. It can be empty. */
class Stars implements Value {
  constructor(
    readonly end: usize,
    /** True if they start a path segment. */
    readonly startsName: boolean,
    /** True if they end a path segment. */
    readonly endsName: boolean,
  ) {}

  static at(glob: Bytes, at: usize): Stars {
    let count = 0;
    for (let i = at; i < glob.length; i++) {
      if (glob[i] !== ch("*")) break;
      count++;
    }
    const end = at + count;
    const before = at >= 1 ? glob[at - 1] : null;
    return new Stars(
      end,
      before === null || (before !== null && (before === 47 || before === 123 || before === 44)),
      end >= glob.length || (end < glob.length && (glob[end] === 47 || glob[end] === 44 || glob[end] === 125)),
    );
  }
}

/** `buildFullGlob`: turns a section name from `directory`'s `.editorconfig` into a pattern for an absolute path. */
function fullGlob(directory: Bytes, pattern: Bytes): Buf {
  const index = indexOfCharUsize(pattern, ch("/"));
  const glob =
    index === null
      ? pinned(concat(letters("**/"), pattern))
      : index !== null && index === 0
        ? pinned(Buf.of(cut(pattern, 1)))
        : pinned(Buf.of(pattern));
  const full = pinned(new Buf(directory.length + 1 + glob.length));
  for (const byte of directory) {
    switch (byte) {
      case ch("?"):
      case ch("*"):
      case ch("("):
      case ch(")"):
      case ch("["):
      case ch("]"):
      case ch("{"):
      case ch("}"):
        full.pushAll(ch("["), byte, ch("]"));
        break;
      default:
        full.push(byte);
    }
  }
  full.push(ch("/"));
  // A `**` that's only part of a path segment still matches across `/`.
  let at: usize = 0;
  for (;;) {
    if (at >= glob.length) break;
    const byte = glob.room[at];
    const stars = Stars.at(glob.bytes(), at);
    const end = stars.end;
    const x = end - at >= 2;
    if (!x) {
      const len = 1 + bitOf(byte === ch("\\") && at + 1 < glob.length);
      full.add(cut(glob.room, at, at + len));
      at += len;
      continue;
    }
    if (x && stars.startsName && stars.endsName) full.addShort(0x2a2an, 2);
    else if (x && stars.startsName && !stars.endsName) full.addShort(0x2a2f2a2an, 4);
    else if (x && !stars.startsName && stars.endsName && end < glob.length && glob.room[end] === ch("/")) full.addShort(0x2a2a2f2an, 4);
    else full.add(ANYTHING);
    at = end;
  }
  return full.moved();
}

/**
 * globset's `Glob.new(sectionName)`, where `*` and `?` also match `/`. `null` if globset rejects the pattern. The
 * section then applies to no file.
 */
function globsetGlob(sectionName: Bytes): Pinned<Pattern> | null {
  const glob = pinned(new Buf(sectionName.length + ANYTHING.length));
  if (startsWithText(sectionName, "!")) glob.push(ch("\\"));
  // The whole pattern is `**`, which matches everything.
  if (isText(sectionName, "**/")) return Pattern.new(letters("**"));
  let at: usize = 0;
  let depth: usize = 0;
  for (;;) {
    if (at >= sectionName.length) break;
    const byte = sectionName[at];
    switch (byte) {
      case ch("*"): {
        const stars = Stars.at(sectionName, at);
        const end = stars.end;
        // Here only `/` or the start of the pattern begins a segment. An alternative can follow a name
        // directly.
        const isAfterLiteral = at > 0 && holdsFor(sectionName[at - 1], item => item === 123 || item === 44);
        const x = stars.startsName && !isAfterLiteral;
        const x2 = end - at === 2 && stars.endsName;
        glob.add(x && x2 ? letters("**") : x && !x2 ? letters("**/*") : ANYTHING);
        at = end;
        continue;
      }
      case ch("?"):
        glob.addShort(0x7d2f2c3f7bn, 5);
        break;
      case ch("\\"): {
        const to = at + 2;
        if (!(at <= to && to <= sectionName.length)) return null;
        glob.add(cut(sectionName, at, to));
        at++;
        break;
      }
      case ch("["): {
        const globsetClass = fromGlobsetClass(sectionName, at, false, glob);
        if (globsetClass === undefined) return null;
        if (globsetClass === null) return null;
        at = globsetClass;
        continue;
      }
      case ch("{"):
        depth++;
        glob.push(byte);
        break;
      case ch("}"):
        if (depth < 1) return null;
        depth -= 1;
        glob.push(byte);
        break;
      default:
        glob.push(byte);
    }
    at++;
  }
  if (depth > 0) return null;
  const glob2 = pinned(withoutEmptyAlternatives(glob.bytes()));
  return Pattern.new(cowDeref_U8s(ofFastGlob(glob2.bytes())));
}

function jsonNumber(text: Bytes): number | null {
  const whole = stripPrefix(text, "-") ?? text;
  let count = 0;
  for (const item of whole) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  if (count === 0) return null;
  let bytes: Bytes;
  if (count === 1) {
    bytes = cut(whole, 1);
  } else {
    if (whole[0] === ch("0")) return null;
    bytes = cut(whole, count);
  }
  let rest = bytes;
  const fraction = stripPrefix(rest, ".");
  if (fraction !== null) {
    let count = 0;
    for (const item of fraction) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count === 0) return null;
    rest = cut(fraction, count);
  }
  if (rest.length >= 1 && (rest[0] === ch("e") || rest[0] === ch("E"))) {
    const exponent = cut(rest, 1);
    let exponent2: Bytes;
    if (exponent.length >= 1 && (exponent[0] === ch("+") || exponent[0] === ch("-"))) {
      const exponent3 = cut(exponent, 1);
      exponent2 = exponent3;
    } else {
      exponent2 = exponent;
    }
    let count = 0;
    for (const item of exponent2) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count === 0) return null;
    rest = cut(exponent2, count);
  }
  if (rest.length === 0) {
    if (!isUtf8(text)) return null;
    return floatIn(latin1(text));
  }
  return null;
}

/** True if `text` is a single quoted string: `"`, then text with no unescaped `"`, then `"`. */
function isQuotedString(text: Bytes): boolean {
  if (!(text.length >= 2 && text[0] === ch('"') && text[text.length - 1] === ch('"'))) return false;
  const inner = cut(text, 1, text.length - 1);
  let isEscaped: boolean = false;
  let found: boolean = true;
  for (const item of inner) {
    const closesString = item === ch('"') && !isEscaped;
    isEscaped = item === ch("\\") && !isEscaped;
    if (closesString) {
      found = false;
      break;
    }
  }
  return found && !isEscaped;
}

/** `normalizeProps`. `key` is lowercase. */
function valueForPrettier(key: Bytes, raw: Bytes): EditorconfigValue {
  const isKnown =
    isText(key, "charset") ||
    isText(key, "end_of_line") ||
    isText(key, "indent_size") ||
    isText(key, "indent_style") ||
    isText(key, "insert_final_newline") ||
    isText(key, "trim_trailing_whitespace");
  // `JSON.parse(value)`. No property is ever compared with an array or an object, or with its source text, so
  // keeping the text is fine.
  if (isText(raw, "true")) return { kind: ValueKind.Bool, value: true };
  if (isText(raw, "false")) return { kind: ValueKind.Bool, value: false };
  if (isText(raw, "null")) {
    // `String(value)`
    return { kind: ValueKind.Text, value: pinned(Buf.of(raw)) };
  }
  const rawJsonNumber = jsonNumber(raw);
  let value: EditorconfigValue | null;
  if (rawJsonNumber !== null) {
    value = { kind: ValueKind.Number, value: rawJsonNumber };
  } else {
    const f = (): EditorconfigValue | null => {
      const parsed = isQuotedString(raw) ? parse(raw) : undefined;
      if (parsed === undefined) return null;
      if (parsed === null) return null;
      const buf = jsonIntoString(parsed);
      return buf !== null ? { kind: ValueKind.Text, value: buf } : null;
    };
    value = f();
  }
  return (
    value ?? (isKnown ? { kind: ValueKind.Text, value: mappedBytes(raw, lower) } : { kind: ValueKind.Text, value: pinned(Buf.of(raw)) })
  );
}

/** `Boolean(value)` */
function valueIsTruthy(self: EditorconfigValue): boolean {
  switch (self.kind) {
    case ValueKind.Text: {
      const text = self.value;
      return text.length !== 0;
    }
    case ValueKind.Number: {
      const number = self.value;
      return number !== 0;
    }
    case ValueKind.Bool:
      return self.value;
    case ValueKind.Whole:
    case ValueKind.Unset:
    case ValueKind.Invalid:
      return false;
  }
}

/** `isPositiveInteger(value)` */
function valuePositiveInteger(self: EditorconfigValue): u64 | null {
  "use inline";
  if (self.kind === ValueKind.Number) {
    const number = self.value;
    if (number > 0 && numberFract(+number) === 0 && number <= 9007199254740991) return u64OfFloat(number);
  }
  return null;
}

function valueIs(self: EditorconfigValue, word: Bytes): boolean {
  "use inline";
  if (self.kind === ValueKind.Text) {
    const text = self.value;
    if (isSame(text.bytes(), word)) return true;
  }
  return false;
}

/** `editorconfig-parser`'s `parse` for the property `key`. `null` if it has no such property. */
function valueForOxfmt(key: Bytes, raw: Bytes): EditorconfigValue | null {
  let bytess: Lasting<Bytes[]>;
  if (isText(key, "indent_style")) bytess = FOR_OXFMT_TABLE;
  else if (isText(key, "end_of_line")) bytess = FOR_OXFMT_LF_ETC;
  else if (isText(key, "insert_final_newline")) bytess = CHOICES_TABLE;
  else if (isText(key, "quote_type")) bytess = FOR_OXFMT_SINGLE_ETC;
  else if (isText(key, "max_line_length")) bytess = [letters("off")];
  else if (isText(key, "indent_size") || isText(key, "tab_width")) bytess = [];
  else return null;
  const takesNumber = isText(key, "indent_size") || isText(key, "tab_width") || isText(key, "max_line_length");
  // `str::parse::<usize>`
  const digits = stripPrefix(raw, "+") ?? raw;
  const isNumber = takesNumber && digits.every(x => isAsciiDigit(x));
  const word = bytess.find(item => eqIgnoreAsciiCase(item, raw)) ?? null;
  if (word !== null) return { kind: ValueKind.Text, value: pinned(Buf.of(word)) };
  if (word === null && eqIgnoreAsciiCase(raw, letters("unset"))) return { kind: ValueKind.Unset };
  const decimal = parseDecimal(digits, u64TryFromTryFrom, u64TryFromWide);
  return decimal !== null && isNumber ? { kind: ValueKind.Whole, value: decimal } : { kind: ValueKind.Invalid };
}

function editorconfigTextOf(value: boolean): Buf {
  "use inline";
  if (value) return Buf.ofText("true");
  return Buf.ofText("false");
}

/** The Prettier options that `files` set for the file at `path`. `files` is ordered farthest first. */
export function optionsFor(files: Lasting<Pinned<File>[]>, path: Bytes): Vec<[Bytes, Pinned<Buf>]> {
  // `combine`. `unset` is a value like any other, since Prettier doesn't ask for special handling.
  const candidate = Candidate.new(path);
  const properties = pinned(new Vec<[Bytes, EditorconfigValue]>());
  for (const file of files) {
    if (inside(file.directory.bytes(), path) === null) continue;
    for (const section of file.sections.all()) {
      const glob = section.glob;
      if (!(glob !== null && glob.matchesCandidate(candidate))) continue;
      const bufs = section.properties.all();
      for (const [key, value] of bufs) {
        properties.retain(it => !isSame(it[0], key.bytes()));
        properties.push([key.bytes(), value]);
      }
    }
  }
  // `processMatches`
  const tab: EditorconfigValue = { kind: ValueKind.Text, value: Buf.ofText("tab") };
  const result = properties.all().find(item => isText(item[0], "indent_style")) ?? null;
  const indentStyle = result !== null ? result[1] : null;
  const bytes = properties.all().find(item => isText(item[0], "indent_size")) ?? null;
  let indentSize: EditorconfigValue | null = bytes !== null ? bytes[1] : null;
  const propertiesBytes = properties.all().find(item => isText(item[0], "tab_width")) ?? null;
  let tabWidth: EditorconfigValue | null = propertiesBytes !== null ? propertiesBytes[1] : null;
  if (indentStyle !== null && valueIs(indentStyle, letters("tab")) && indentSize === null) indentSize = tab;
  if (tabWidth === null) {
    if (!(indentSize !== null && valueIs(indentSize, letters("tab")))) tabWidth = indentSize;
  }
  if (indentSize !== null && valueIs(indentSize, letters("tab")) && tabWidth !== null) indentSize = tabWidth;
  // `editorConfigToPrettier`
  const options = pinned(new Vec<[Bytes, Pinned<Buf>]>());
  const x = indentStyle !== null && valueIs(indentStyle, letters("space"));
  let useTabs: boolean | null;
  if (x) {
    useTabs = false;
  } else {
    const holds =
      (indentStyle !== null && valueIs(indentStyle, letters("tab"))) ||
      holdsFor(indentSize, value => value !== null && valueIs(value, letters("tab")));
    useTabs = holds ? true : null;
  }
  if (useTabs !== null) options.push([letters("useTabs"), editorconfigTextOf(useTabs)]);
  const value = indentSize;
  const size = value !== null && useTabs === false ? value : null;
  const x2 = size !== null ? valuePositiveInteger(size) : null;
  const width: u64 | null = x2 !== null ? x2 : tabWidth !== null ? valuePositiveInteger(tabWidth) : null;
  if (width !== null) {
    let buf: Pinned<Buf>;
    if (width <= 0xffffffffn) {
      const number2 = int(width);
      buf = Buf.ofText(String(number2));
    } else {
      buf = Buf.of(UNLIMITED_WIDTH);
    }
    const bytes: [Bytes, Pinned<Buf>] | null = [letters("tabWidth"), buf];
    if (bytes !== null) options.push(bytes);
  }
  const bytes2 = properties.all().find(item => isText(item[0], "max_line_length")) ?? null;
  const maxLineLength = bytes2 !== null ? bytes2[1] : null;
  const x3 = maxLineLength !== null && valueIs(maxLineLength, letters("off"));
  const printWidth = x3 ? 0xffffffffffffffffn : maxLineLength !== null ? valuePositiveInteger(maxLineLength) : null;
  if (printWidth !== null) {
    let buf: Pinned<Buf>;
    if (printWidth <= 0xffffffffn) {
      const number = int(printWidth);
      buf = Buf.ofText(String(number));
    } else {
      buf = Buf.of(UNLIMITED_WIDTH);
    }
    const bytes: [Bytes, Pinned<Buf>] | null = [letters("printWidth"), buf];
    if (bytes !== null) options.push(bytes);
  }
  const bytes3 = properties.all().find(item => isText(item[0], "quote_type")) ?? null;
  const quoteType = bytes3 !== null ? bytes3[1] : null;
  const x4 = quoteType !== null && valueIs(quoteType, letters("single"));
  const singleQuote = x4 || (quoteType !== null && valueIs(quoteType, letters("double")) ? false : null);
  if (singleQuote !== null) options.push([letters("singleQuote"), editorconfigTextOf(singleQuote)]);
  // For an oxfmt configuration file in a subdirectory of a run that started out emulating Prettier.
  const bytes4 = properties.all().find(item => isText(item[0], "insert_final_newline")) ?? null;
  const value2 = bytes4 !== null ? bytes4[1] : null;
  if (value2 !== null && value2.kind === ValueKind.Bool) {
    const value = value2.value;
    options.push([letters("insertFinalNewline"), editorconfigTextOf(value)]);
  }
  const bytes5 = properties.all().find(item => isText(item[0], "end_of_line")) ?? null;
  const value3 = bytes5 !== null ? bytes5[1] : null;
  if (value3 !== null && value3.kind === ValueKind.Text) {
    const end = value3.value;
    if (isText(end.bytes(), "lf") || isText(end.bytes(), "crlf") || isText(end.bytes(), "cr"))
      options.push([letters("endOfLine"), end.clone()]);
  }
  return options.moved();
}

/**
 * `apply_editorconfig`. `useTabs` is `useTabs` from oxfmt's configuration, which takes precedence over
 * `indentStyle`.
 */
function applyAsOxfmt(get: (a: Bytes) => EditorconfigValue | null, useTabs: boolean | null): Vec<[Bytes, Pinned<Buf>]> {
  const options = pinned(new Vec<[Bytes, Pinned<Buf>]>());
  // `as u16`, `as u8`
  const letters2 = get(letters("max_line_length"));
  const x = letters2 !== null && letters2.kind === ValueKind.Whole ? letters2.value : null;
  const printWidth = x !== null ? int(x & 0xffffn) : null;
  if (printWidth !== null) options.push([letters("printWidth"), Buf.ofText(String(printWidth))]);
  const letters3 = get(letters("end_of_line"));
  if (letters3 !== null && letters3.kind === ValueKind.Text) {
    const end = letters3.value;
    options.push([letters("endOfLine"), end.clone()]);
  }
  const editorconfigValue = get(letters("indent_style"));
  const x2 = editorconfigValue !== null && valueIs(editorconfigValue, letters("tab"));
  let styleUsesTabs: boolean | null;
  if (x2) {
    styleUsesTabs = true;
  } else {
    const editorconfigValue = get(letters("indent_style"));
    styleUsesTabs = editorconfigValue !== null && valueIs(editorconfigValue, letters("space")) ? false : null;
  }
  if (styleUsesTabs !== null) options.push([letters("useTabs"), editorconfigTextOf(styleUsesTabs)]);
  const letters4 = get(letters("indent_size"));
  const x3 = letters4 !== null && letters4.kind === ValueKind.Whole ? letters4.value : null;
  const size = x3 !== null && (useTabs ?? styleUsesTabs) === false ? x3 : null;
  let x4: u64 | null;
  if (size !== null) {
    x4 = size;
  } else {
    const letters2 = get(letters("tab_width"));
    const x = letters2 !== null && letters2.kind === ValueKind.Whole ? letters2.value : null;
    x4 = x;
  }
  const width = x4 !== null ? int(x4 & 255n) : null;
  if (width !== null) options.push([letters("tabWidth"), Buf.ofText(String(width))]);
  const letters5 = get(letters("insert_final_newline"));
  const x5 = letters5 !== null && valueIs(letters5, letters("true"));
  let finalNewline: boolean | null;
  if (x5) {
    finalNewline = true;
  } else {
    const editorconfigValue = get(letters("insert_final_newline"));
    finalNewline = editorconfigValue !== null && valueIs(editorconfigValue, letters("false")) ? false : null;
  }
  if (finalNewline !== null) options.push([letters("insertFinalNewline"), editorconfigTextOf(finalNewline)]);
  const letters6 = get(letters("quote_type"));
  const x6 = letters6 !== null && valueIs(letters6, letters("single"));
  let singleQuote: boolean | null;
  if (x6) {
    singleQuote = true;
  } else {
    const editorconfigValue = get(letters("quote_type"));
    singleQuote = editorconfigValue !== null && valueIs(editorconfigValue, letters("double")) ? false : null;
  }
  if (singleQuote !== null) options.push([letters("singleQuote"), editorconfigTextOf(singleQuote)]);
  return options.moved();
}

/** The oxfmt options that `file` sets for the file at `path`. It's `EditorConfig::resolve`. */
export function optionsForOxfmt(file: Pinned<File>, path: Bytes, useTabs: boolean | null): Vec<[Bytes, Pinned<Buf>]> {
  // `path.stripPrefix(cwd).unwrap_or(path)`
  const relative = inside(file.directory.bytes(), path) ?? path;
  const properties = pinned(new Vec<[Bytes, EditorconfigValue]>());
  for (const section of file.sections.all()) {
    const glob = section.glob;
    if (!(glob !== null && glob.matches(relative))) continue;
    const bufs = section.properties.all();
    for (const [key, value] of bufs) {
      if (value.kind !== ValueKind.Invalid) properties.retain(it => !isSame(it[0], key.bytes()));
      const value2 = value;
      if (!(value2.kind === ValueKind.Invalid || value2.kind === ValueKind.Unset)) properties.push([key.bytes(), value]);
    }
  }
  const get = (key: Bytes): EditorconfigValue | null => {
    const result = properties.all().find(item => isSame(item[0], key)) ?? null;
    return result !== null ? result[1] : null;
  };
  return applyAsOxfmt(get, useTabs);
}

/** The options from `rootProperties`: the first `[*]` section, which oxfmt reads before it looks at any file. */
export function rootOptionsForOxfmt(file: Pinned<File>, useTabs: boolean | null): Vec<[Bytes, Pinned<Buf>]> {
  const root = file.sections.all().find(item => isText(item.name.bytes(), "*")) ?? null;
  const get = (key: Bytes): EditorconfigValue | null => {
    const sections: Lasting<Pinned<Section>[]> = root !== null ? [root] : [];
    let buf: [Pinned<Buf>, EditorconfigValue] | null = null;
    outer: for (const part of sections) {
      for (const property of part.properties.all()) {
        if (isSame(property[0].bytes(), key)) {
          buf = property;
          break outer;
        }
      }
    }
    return buf !== null ? buf[1] : null;
  };
  return applyAsOxfmt(get, useTabs);
}
