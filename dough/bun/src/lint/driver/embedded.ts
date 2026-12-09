"use on demand";
"use among threads";
import { trimAscii, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isAsciiBlank, isText } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { allFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { contains, immutableLastIndexOfChar, indexOf, indexOfAny, indexOfCharUsize, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { utf8DecodedLenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import type { Fix } from "../fix.ts";
import { oxlintRunsOn } from "../linter/config/rc.ts";
import { type LintMessage, type RuleId, RuleIdKind } from "../linter/message.ts";
import { basename } from "../paths.ts";
import { Plugin } from "../rule.ts";
import { ScriptKind } from "../../sema/resolve.ts";

const IS_JAVASCRIPT_MODULE_ETC: Lasting<Bytes[]> = [
  letters("module"),
  letters("text/javascript"),
  letters("application/javascript"),
  letters("text/ecmascript"),
  letters("application/ecmascript"),
];

/** A kind of file that embeds scripts. */
export const enum Framework {
  Vue,
  Svelte,
  Astro,
}

/** Decided by the file's extension. */
export function frameworkOf(path: Bytes): Framework | null {
  const name = basename(path);
  const lastIndex = immutableLastIndexOfChar(name, ch("."));
  if (lastIndex === null) return null;
  const x = cut(name, lastIndex);
  if (isText(x, ".vue")) return Framework.Vue;
  if (isText(x, ".svelte")) return Framework.Svelte;
  if (isText(x, ".astro")) return Framework.Astro;
  return null;
}

/** A script: its range in the file's text, and its language. */
export class Script implements Value {
  constructor(
    readonly start: usize,
    readonly end: usize,
    readonly kind: ScriptKind,
  ) {}
}

const SCRIPT_START: Bytes = bytesOf("<script");
const SCRIPT_END: Bytes = bytesOf("</script>");

function isSpace(byte: u8): boolean {
  "use inline";
  return isAsciiBlank(byte) || byte === 11;
}

/** `SourceType.from_extension` */
function kindOf(lang: Bytes): ScriptKind | null {
  if (isText(lang, "js") || isText(lang, "mjs") || isText(lang, "cjs")) return ScriptKind.Js;
  if (isText(lang, "jsx")) return ScriptKind.Jsx;
  if (isText(lang, "ts") || isText(lang, "mts") || isText(lang, "cts")) return ScriptKind.Ts;
  if (isText(lang, "tsx")) return ScriptKind.Tsx;
  return null;
}

/**
 * `find_script_closing_angle`: the distance from `from` to the `>` that ends the tag. Earlier `>`s can appear in a
 * string, between braces or after a `<`.
 */
function closingAngle(text: Bytes, from: usize): usize | null {
  let angles: u32 = 0;
  let braces: u32 = 0;
  let quote: u8 | null = null;
  if (from > text.length) return null;
  const count = text.length - from;
  for (let offset = 0; offset < count; offset++) {
    const byte = text[from + offset];
    switch (byte) {
      case ch('"'):
      case ch("'"): {
        const open = quote;
        if (open !== null && open === byte) {
          quote = null;
        } else if (open === null) {
          if (open === null && braces === 0) quote = byte as u8 | null;
        }
        continue;
      }
    }
    if (quote !== null) continue;
    switch (byte) {
      case ch("{"):
        braces = (braces + 1) >>> 0;
        continue;
      case ch("}"):
        if (braces > 0) {
          braces = (braces - 1) >>> 0;
          continue;
        }
        break;
      case ch("<"):
        if (braces === 0) {
          angles = (angles + 1) >>> 0;
          continue;
        }
        break;
      case ch(">"):
        if (braces === 0 && angles === 0) return offset;
        if (braces === 0) {
          angles = (angles - 1) >>> 0;
          continue;
        }
        break;
    }
  }
  return null;
}

/** `find_script_start`: the end of the next `<script` after `from` that isn't in a comment. */
function scriptStart(text: Bytes, from: usize): usize | null {
  let at: usize = from;
  for (;;) {
    if (at > text.length) return null;
    const index = indexOf(cut(text, at), SCRIPT_START);
    if (index === null) return null;
    at += index + SCRIPT_START.length;
    const comment = lastIndexOf(cut(text, 0, at), letters("<!--"));
    if (!(comment !== null && !contains(cut(text, comment + 4, at), letters("-->")))) return at;
  }
}

/**
 * `find_attribute`: the value of a tag's `target` attribute, where `content` is everything after the tag's name.
 * `Some(None)` if the attribute has no value.
 */
function attribute(content: Bytes, target: Bytes): Bytes | null | undefined {
  let rest = trimAscii(content);
  for (;;) {
    const bytes = rest;
    let count = 0;
    for (const item of rest) {
      if (!(isSpace(item) || item === ch("/"))) break;
      count++;
    }
    rest = cut(bytes, count);
    if (rest.length === 0 || rest[0] === ch(">")) return undefined;
    const nameEnd =
      positionFrom(0, rest.length, i => {
        const byte = rest[i];
        return isSpace(byte) || byte === 61 || byte === 62 || byte === 47;
      }) ?? rest.length;
    if (nameEnd === 0) return undefined;
    const name = cut(rest, 0, nameEnd);
    rest = trimAsciiStart(cut(rest, nameEnd));
    let value: Bytes | null = null;
    const x = rest;
    if (x.length >= 1 && x[0] === ch("=")) {
      const after = cut(x, 1);
      rest = trimAsciiStart(after);
      const x2 = rest;
      if (x2.length >= 1 && (x2[0] === ch('"') || x2[0] === ch("'"))) {
        const quote = x2[0];
        const after = cut(x2, 1);
        const end = indexOfCharUsize(after, quote);
        if (end === null) return undefined;
        value = cut(after, 0, end);
        rest = cut(after, end + 1);
      } else {
        if (x2.length === 0) return undefined;
        const end =
          positionFrom(0, rest.length, i => {
            const byte = rest[i];
            return isSpace(byte) || byte === 62 || byte === 47;
          }) ?? rest.length;
        value = cut(rest, 0, end);
        rest = cut(rest, end);
      }
    }
    if (eqIgnoreAsciiCase(name, target)) return value;
  }
}

/** `VuePartialLoader::extract_lang_attribute`, which just searches for the letters `lang`. */
function vueLang(content: Bytes): Bytes {
  const content2 = trimAscii(content);
  const at = indexOf(content2, letters("lang"));
  if (at === null) return letters("mjs");
  const bytes = trimAsciiStart(cut(content2, at + 4));
  if (!(bytes.length >= 1 && bytes[0] === ch("="))) return letters("mjs");
  const rest = cut(bytes, 1);
  const rest2 = trimAsciiStart(rest);
  if (rest2.length >= 1 && (rest2[0] === ch('"') || rest2[0] === ch("'"))) {
    const quote = rest2[0];
    const rest = cut(rest2, 1);
    const end = indexOfCharUsize(rest, quote);
    if (end !== null) return cut(rest, 0, end);
    return letters("mjs");
  }
  if (rest2.length === 0) return letters("mjs");
  return cut(
    rest2,
    0,
    positionFrom(0, rest2.length, i => {
      const byte = rest2[i];
      return isSpace(byte) || byte === ch(">");
    }) ?? rest2.length,
  );
}

/** The script from `start`, just after the tag, to the next `</script>`. Also returns where the search continues. */
function untilEnd(text: Bytes, start: usize, kind: ScriptKind): [Script, usize] | null {
  "use inline";
  const index = indexOf(cut(text, start), SCRIPT_END);
  if (index === null) return null;
  const end = start + index;
  const script = new Script(start, end, kind);
  return [script, end + SCRIPT_END.length];
}

/** `VuePartialLoader::parse_script` */
function vueScript(text: Bytes, at: usize): [Script, usize] | null {
  for (;;) {
    const start = scriptStart(text, at);
    if (start === null) return null;
    at = start;
    // Not `<script-`.
    if (at < text.length && (text[at] === 32 || text[at] === 62)) break;
  }
  const tag = closingAngle(text, at);
  if (tag === null) return null;
  const kind = kindOf(vueLang(cut(text, at, at + tag)));
  if (kind === null) return null;
  return untilEnd(text, at + tag + 1, kind);
}

/** `SveltePartialLoader::parse_script` */
function svelteScript(text: Bytes, at: usize): [Script, usize] | null {
  for (;;) {
    const start = scriptStart(text, at);
    if (start === null) return null;
    at = start;
    if (at < text.length) {
      const byte = text[at];
      if (isSpace(byte) || byte === ch(">")) break;
    }
  }
  const tag = closingAngle(text, at);
  if (tag === null) return null;
  const bytes = attribute(cut(text, at, at + tag), letters("lang"));
  const lang = bytes !== undefined ? bytes : null;
  const scriptKind = lang !== null ? kindOf(lang) : null;
  const kind = scriptKind ?? ScriptKind.Js;
  return untilEnd(text, at + tag + 1, kind);
}

/** `AstroPartialLoader::isFence`: true if the `---` at `at` is alone on its line. */
function isFence(text: Bytes, at: usize): boolean {
  const lastIndex = immutableLastIndexOfChar(cut(text, 0, at), 10);
  const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
  const after = cut(text, at + 3);
  const lineEnd = indexOfCharUsize(after, 10) ?? after.length;
  return allFrom(lineStart, at, i => isSpace(text[i])) && allFrom(0, lineEnd, i => isSpace(after[i]));
}

/** `AstroPartialLoader::parse_frontmatter` */
function frontmatter(text: Bytes): Script | null {
  let from: usize = 0;
  const f = (): usize | null => {
    for (;;) {
      const x = from;
      const index = indexOf(cut(text, from), letters("---"));
      if (index === null) return null;
      const at = x + index;
      from = at + 3;
      if (isFence(text, at)) return at;
    }
  };
  const start = f();
  if (start === null) return null;
  if (!allFrom(0, start, i => isSpace(text[i]))) return null;
  const x = start + 3;
  const f2 = (): usize | null => {
    for (;;) {
      const x = from;
      const index = indexOf(cut(text, from), letters("---"));
      if (index === null) return null;
      const at = x + index;
      from = at + 3;
      if (isFence(text, at)) return at;
    }
  };
  const end = f2();
  if (end === null) return null;
  return new Script(x, end, ScriptKind.Ts);
}

/** `AstroPartialLoader::is_javascript_script` */
function isJavascript(tag: Bytes): boolean {
  const value = attribute(tag, letters("type"));
  if (!(value !== undefined && value !== null)) return true;
  const slice = trimAscii(value);
  const kind = trimAscii(cut(slice, 0, indexOfCharUsize(slice, ch(";")) ?? slice.length));
  return kind.length === 0 || IS_JAVASCRIPT_MODULE_ETC.some(x => eqIgnoreAsciiCase(kind, x));
}

/** `AstroPartialLoader::parse` */
function astroScripts(text: Bytes): Vec<Script> {
  const script = frontmatter(text);
  const all: Lasting<Script[]> = script !== null ? [script] : [];
  const scripts = pinned(vecOf(all));
  let at: usize = scripts.length > 0 ? scripts.room[0].end + 3 : 0;
  for (;;) {
    const tagStart = scriptStart(text, at);
    if (tagStart === null) break;
    const tag = closingAngle(text, tagStart);
    if (tag === null) break;
    const start = tagStart + tag + 1;
    const c = text[start - 2];
    let script: Script;
    if (c === ch("/")) {
      // A self-closing tag.
      at = start;
      script = new Script(start, start, ScriptKind.Ts);
    } else {
      const end = untilEnd(text, start, ScriptKind.Ts);
      if (end !== null) {
        const [endScript, after] = end;
        at = after;
        script = endScript;
      } else {
        break;
      }
    }
    if (isJavascript(cut(text, tagStart, tagStart + tag))) scripts.push(script);
  }
  return scripts.moved();
}

export function scriptsOf(framework: Framework, text: Bytes): Vec<Script> {
  let next: (a: Bytes, b: usize) => [Script, usize] | null;
  switch (framework) {
    case Framework.Vue:
      next = vueScript;
      break;
    case Framework.Svelte:
      next = svelteScript;
      break;
    default:
      return astroScripts(text);
  }
  // A file has at most two.
  const script = next(text, 0);
  if (script === null) return new Vec<Script>();
  const [first, after] = script;
  const script2 = next(text, after);
  if (script2 !== null) {
    const second = script2[0];
    return vecOf<Script>([first, second]);
  }
  return vecOf<Script>([first]);
}

/**
 * The `shouldRun` of the oxlint 1.80 rules that check for these file extensions. There's no way to tell what the
 * template uses or assigns to, and `$:` is Svelte syntax. Each rule was tried.
 */
export function runs(framework: Framework, isTypescript: boolean, rule: RuleId): boolean {
  if (rule.kind !== RuleIdKind.Known) return true;
  const meta = rule.value;
  const { plugin: x, name: x2 } = meta;
  const isOff =
    ((x === Plugin.Eslint || x === Plugin.TypeScript) && x2 === "no-unused-vars") ||
    (x === Plugin.TypeScript && x2 === "consistent-type-imports") ||
    (x === Plugin.Eslint && x2 === "no-unused-labels"
      ? framework === Framework.Svelte
      : ((x === Plugin.Eslint && x2 === "prefer-const") || (x === Plugin.ReactHooks && x2 === "rules-of-hooks")) &&
        framework !== Framework.Astro);
  return !isOff && oxlintRunsOn(meta, isTypescript);
}

/** A script's starting position in the file. */
export class Origin implements Value {
  constructor(
    /** In bytes. */
    readonly offset: u32,
    /** The number of lines before its first line. */
    readonly lines: u32,
    /** The number of UTF-16 code units before it on its first line. */
    readonly columns: u32,
  ) {}

  static of(text: Bytes, offset: usize): Origin {
    const before = cut(text, 0, offset);
    let lines: u32 = 0;
    let lineStart: usize = 0;
    let at: usize = 0;
    // ESLint's line breaks.
    for (;;) {
      const found = indexOfAny(cut(before, at), letters("\r\n\xe2"));
      if (found === null) break;
      at += found;
      const x = cut(before, at);
      let x2: usize;
      if (x.length >= 2 && x[0] === 13 && x[1] === 10) {
        x2 = 2;
      } else if (x.length >= 1 && (x[0] === 13 || x[0] === 10)) {
        x2 = 1;
      } else if (x.length >= 3 && x[0] === 226 && x[1] === 128 && (x[2] === 168 || x[2] === 169)) {
        x2 = 3;
      } else {
        at++;
        continue;
      }
      at += x2;
      lines = (lines + 1) >>> 0;
      lineStart = at;
    }
    return new Origin(offset >>> 0, lines, utf8DecodedLenUtf16(cut(before, lineStart)));
  }

  position(given: [u32, u32]): [u32, u32] {
    "use inline";
    const [line, column] = given;
    const columns = line === 1 ? this.columns : 0;
    return [(line + this.lines) >>> 0, (column + columns) >>> 0];
  }

  fix(fix: Pinned<Fix>): void {
    "use inline";
    fix.span = fix.span.withStart((fix.span.start + this.offset) >>> 0);
    fix.span = fix.span.withEnd((fix.span.end + this.offset) >>> 0);
  }

  /** Translates a message's positions from the script to the file. */
  message(message: Pinned<LintMessage>): void {
    if ((message.line | 0) > 0) {
      const [lhs, lhs2]: [u32, u32] = this.position([message.line, message.column]);
      message.line = lhs;
      message.column = lhs2;
    }
    const end = message.end;
    message.end = end !== null ? this.position(end) : null;
    const commentsApplyAt = message.commentsApplyAt;
    message.commentsApplyAt = commentsApplyAt !== null ? [this.position(commentsApplyAt[0]), this.position(commentsApplyAt[1])] : null;
    const details = message.details;
    const count = bitOf(details !== null);
    for (let i = 0; i < count; i++) {
      const it = details!;
      const all = it.value.labels.all();
      for (let i2 = 0; i2 < all.length; i2++) {
        const item = all[i2];
        const next = this.position(all[i2][1]);
        all[i2] = [this.position(all[i2][0]), all[i2][1], all[i2][2]];
        all[i2] = [all[i2][0], next, all[i2][2]];
      }
    }
    const fix = message.fix;
    const count2 = bitOf(fix !== null);
    for (let i = 0; i < count2; i++) {
      const it = fix!;
      this.fix(it);
    }
    for (const suggestion of message.suggestions.all()) this.fix(suggestion.fix);
  }
}
