"use on demand";
"use among threads";
import { stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLetter, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { positionFrom, with5 } from "../../../rust/lists.ts";
import { ch, letters } from "dough";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import type { SemaAtom } from "../atom.ts";
import { Diagnostic, type DiagnosticKind, FileKind, type JsxPragmas, ReferenceKind, ResolutionMode } from "../hir.ts";
import type { FileInGrowable } from "../node.ts";
import { codeJsxPragmas } from "./pragmas/code-pragmas.ts";

const NAMES: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
  letters("types"),
  letters("lib"),
  letters("path"),
  letters("resolution-mode"),
  letters("no-default-lib"),
];

const SINGLE_LINE_PRAGMA_TABLE: Lasting<Bytes[]> = [NAMES[0], NAMES[1], NAMES[2], NAMES[3], NAMES[4]];

/**
 * `getCommentPragmas` and `processPragmasIntoFields`. `leading`: the comments before the first
 * token. `errorKind`: the kind of the diagnostic for TypeScript's error about one of them, `null` for none and a false result. `compiles`: the JSX pragmas are those `bun run` reads.
 */
export function processPragmasIntoFields(
  text: Bytes,
  leading: Lasting<[u32, u32][]>,
  errorKind: DiagnosticKind | null,
  compiles: boolean,
  intern: (a: Bytes) => SemaAtom,
  file: FileInGrowable,
): boolean {
  for (const [start, end] of leading) {
    const comment = cut(text, start, end);
    if (2 <= comment.length && isText(cut(comment, 0, 2), "//")) {
      if (!singleLinePragma(comment, start, errorKind, intern, file)) return false;
    } else if (2 <= comment.length && isText(cut(comment, 0, 2), "/*") && file.kind === FileKind.Tsx && !compiles) {
      // Only read for files that can contain JSX.
      multiLinePragmas(comment, intern, file.jsxPragmas);
    }
  }
  if (file.kind === FileKind.Tsx && compiles) file.jsxPragmas.become(codeJsxPragmas(text, file, intern));
  return true;
}

/**
 * `extractPragmas` for the `//` comment `text` at `commentPos`, followed by
 * `processPragmasIntoFields`.
 */
function singleLinePragma(
  text: Bytes,
  commentPos: usize,
  errorKind: DiagnosticKind | null,
  intern: (a: Bytes) => SemaAtom,
  file: FileInGrowable,
): boolean {
  let pos: usize = 2;
  const at = pos;
  const tripleSlash = at < text.length && text[at] === ch("/");
  if (tripleSlash) pos++;
  pos = skipSpacesAndTabs(text, pos);
  if (pos < text.length && text[pos] === ch("@")) {
    // "_last_ of either nocheck or check in a file is the "winner""
    const name = extractName(text, pos + 1);
    if (eqIgnoreAsciiCase(name, letters("ts-check"))) file.checkDirective = true as boolean | null;
    else if (eqIgnoreAsciiCase(name, letters("ts-nocheck"))) file.checkDirective = false;
    return true;
  }
  if (
    !tripleSlash ||
    holdsFor(pos, at => !(at < text.length && text[at] === ch("<"))) ||
    !eqIgnoreAsciiCase(extractName(text, pos + 1), letters("reference"))
  )
    return true;
  pos += "<reference".length;
  // `PragmaArgument.TextRange`, relative to the comment. If a name is repeated, the last argument wins.
  let args: [[usize, usize] | null, [usize, usize] | null, [usize, usize] | null, [usize, usize] | null, [usize, usize] | null] = [
    null,
    null,
    null,
    null,
    null,
  ];
  for (;;) {
    pos = skipSpacesAndTabs(text, pos);
    const name = extractName(text, pos);
    if (name.length === 0) break;
    pos = skipSpacesAndTabs(text, pos + name.length);
    if (!(pos < text.length && text[pos] === ch("="))) break;
    pos = skipSpacesAndTabs(text, pos + 1);
    const value = extractQuotedString(text, pos);
    if (value === null) break;
    const n = positionFrom(0, 5, i => eqIgnoreAsciiCase(name, SINGLE_LINE_PRAGMA_TABLE[i]));
    if (n !== null) args = with5(args, n, [pos + 1, pos + 1 + value.length]);
    pos += value.length + 2;
  }
  const [types, lib, path, resolutionMode, noDefaultLib]: [
    [usize, usize] | null,
    [usize, usize] | null,
    [usize, usize] | null,
    [usize, usize] | null,
    [usize, usize] | null,
  ] = args;
  if (noDefaultLib !== null && isText(cut(text, noDefaultLib[0], noDefaultLib[1]), "true")) return true;
  let referenceKind: [ReferenceKind, [usize, usize]];
  if (types !== null) referenceKind = [ReferenceKind.Types, types];
  else if (types === null && lib !== null) referenceKind = [ReferenceKind.Lib, lib];
  else if (types === null && lib === null && path !== null) referenceKind = [ReferenceKind.Path, path];
  else return report(file, errorKind, [commentPos >>> 0, (commentPos + text.length) >>> 0], 1084);
  const kind = referenceKind[0];
  const from = referenceKind[1][0];
  const to = referenceKind[1][1];
  // `parseResolutionMode`
  let mode: ResolutionMode;
  if (resolutionMode !== null && kind === ReferenceKind.Types) {
    const [resolutionModeFrom, to] = resolutionMode;
    const x = cut(text, resolutionModeFrom, to);
    if (isText(x, "import")) {
      mode = ResolutionMode.Import;
    } else if (isText(x, "require")) {
      mode = ResolutionMode.Require;
    } else {
      if (!report(file, errorKind, [(commentPos + resolutionModeFrom) >>> 0, (commentPos + to) >>> 0], 1453)) return false;
      mode = ResolutionMode.None;
    }
  } else {
    mode = ResolutionMode.None;
  }
  const value = intern(cut(text, from, to));
  file.references.push([kind, value, (commentPos + from) >>> 0, mode]);
  return true;
}

/** See `errorKind` of `processPragmasIntoFields`. */
function report(file: FileInGrowable, errorKind: DiagnosticKind | null, at: [u32, u32], code: u32): boolean {
  "use inline";
  if (errorKind === null) return false;
  file.diagnostics.push(Diagnostic.new(errorKind, at, code, []));
  return true;
}

/**
 * `extractPragmas` for the `/* * /` comment `text`. If a pragma is repeated, the last one wins
 * (`GetPragmaFromSourceFile`).
 */
function multiLinePragmas(text: Bytes, intern: (a: Bytes) => SemaAtom, pragmas: Pinned<JsxPragmas>): void {
  const text2 = stripSuffix(text, "*/") ?? text;
  let pos: usize = 2;
  // `skipTo`
  while (pos <= text2.length) {
    const rest = cut(text2, pos);
    const index = indexOfCharUsize(rest, ch("@"));
    if (index === null) break;
    pos += index;
    // "the '@' must be immediately followed by a non-whitespace pragma name, and the remainder of the line is consumed as that
    // pragma's arguments"
    const nameEnd = skipNonWhitespace(text2, pos + 1);
    if (nameEnd === pos + 1) {
      pos++;
      continue;
    }
    const name = cut(text2, pos + 1, nameEnd);
    const start = skipSpacesAndTabs(text2, nameEnd);
    const argument = cut(text2, start, skipNonWhitespace(text2, start));
    if (argument.length !== 0 && eqIgnoreAsciiCase(name, letters("jsx"))) {
      pragmas.factory = intern(argument);
    } else if (argument.length !== 0 && eqIgnoreAsciiCase(name, letters("jsxFrag"))) {
      pragmas.fragmentFactory = intern(argument);
    } else if (argument.length !== 0 && eqIgnoreAsciiCase(name, letters("jsxImportSource"))) {
      pragmas.importSource = intern(argument);
    } else if (argument.length !== 0 && eqIgnoreAsciiCase(name, letters("jsxRuntime"))) {
      // `GetJSXImplicitImportBase`
      pragmas.classic = isText(argument, "classic") || (!isText(argument, "automatic") && null);
    }
    pos = lineEndPos(text2, pos);
  }
}

function skipSpacesAndTabs(text: Bytes, pos: usize): usize {
  "use inline";
  while (pos < text.length) {
    const c = text[pos];
    if (!(c === 32 || c === 9)) break;
    pos++;
  }
  return pos;
}

function skipNonWhitespace(text: Bytes, pos: usize): usize {
  "use inline";
  while (pos < text.length) {
    const c = text[pos];
    if (!!(c === 32 || c === 9 || c === 13 || c === 10)) break;
    pos++;
  }
  return pos;
}

export function lineEndPos(text: Bytes, pos: usize): usize {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([pos, text.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    const c = text[item];
    if (
      c === 10 ||
      c === 13 ||
      holdsFor(cut(text, item), it => it.length >= 3 && it[0] === 226 && it[1] === 128 && (it[2] === 168 || it[2] === 169))
    ) {
      found = item;
      break;
    }
  }
  return found ?? text.length;
}

/** Not lowercased, unlike `extractName`: callers compare case-insensitively. */
function extractName(text: Bytes, pos: usize): Bytes {
  "use inline";
  const rest = pos <= text.length ? cut(text, pos) : NOTHING;
  let count = 0;
  for (const item of rest) {
    if (!(isAsciiLetter(item) || item === ch("-"))) break;
    count++;
  }
  return cut(rest, 0, count);
}

function extractQuotedString(text: Bytes, pos: usize): Bytes | null {
  if (pos >= text.length) return null;
  const quote = text[pos];
  if (quote !== ch("'") && quote !== ch('"')) return null;
  const rest = cut(text, pos + 1);
  const position = positionFrom(0, rest.length, i => rest[i] === quote);
  if (position === null) return null;
  return cut(rest, 0, position);
}
