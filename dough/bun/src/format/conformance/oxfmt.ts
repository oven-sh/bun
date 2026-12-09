"use on demand";
"use among threads";
import { Buf, concat, stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, orderOf } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type Aim, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trim } from "../../bun-alloc/index.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { lastIndexOf, split, splitOnce } from "../../bun-core/string/immutable.ts";
import { ThrownInvalidOption } from "../../common/records.ts";
import { type Bundle, Count, Failure, type Flags, ThrownFormatConformanceFailure, writeLine } from "./index.ts";
import {
  ArrowParentheses,
  AttributePosition,
  DebugComments,
  EmbeddedLanguageFormatting,
  Expand,
  Flavor,
  FormatOptions,
  HtmlWhitespaceSensitivity,
  InHtml,
  IndentStyle,
  LineEnding,
  OperatorPosition,
  ProseWrap,
  QuoteProperties,
  QuoteStyle,
  Semicolons,
  SvelteOptions,
  TrailingCommas,
  bracketSpacingDefault,
  indentWidthDefault,
  lineWidthDefault,
} from "../options.ts";
import { Keys, mapAfter } from "../../model/alloc/collections/btree/map.ts";

const OUTPUT: Bytes = bytesOf("==================== Output ====================\n");
const SECOND_PASS: Bytes = bytesOf("---------- Not idempotent (second pass) ----------");
const END: Bytes = bytesOf("===================== End =====================\n");

/** Returns each output in a snapshot, paired with its options line. */
function parse(text: Bytes): Vec<[Bytes, Pinned<Buf>]> {
  const lastIndex = lastIndexOf(text, OUTPUT);
  const body = lastIndex !== null ? text.subarray(lastIndex + OUTPUT.length) : text;
  const body2 = stripSuffixBytes(body, END) ?? body;
  const iterator = split(body2, letters("\n"));
  const lines = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) lines.push(next);
  const isRule = (line: Bytes, len: usize): boolean => line.length === len && line.length !== 0 && trim(line, letters("-")).length === 0;
  const isHeader = (at: usize): boolean => {
    const to = at + 3;
    if (at <= to && to <= lines.length && to - at === 3) {
      const above = lines.room[at];
      const options = lines.room[at + 1];
      const below = lines.room[at + 2];
      if (startsWithText(options, "{") && endsWithText(options, "}") && isRule(above, options.length) && isRule(below, options.length))
        return true;
    }
    return false;
  };
  const end = lines.length;
  const headers = pinned(new Vec<usize>());
  for (let item = 0; item < end; item++) {
    if (!isHeader(item)) continue;
    headers.push(item);
  }
  const all = headers.all();
  const vec = pinned(new Vec<[Bytes, Pinned<Buf>]>());
  vec.reserve(all.length);
  for (let i = 0; i < all.length; i++) {
    const at = all[i];
    // Each output's final line break is followed by one more.
    const at2 = i + 1;
    const end = at2 < headers.length ? headers.room[at2] : lines.length - 1;
    // When oxfmt isn't idempotent, the snapshot also has its second pass. That part isn't compared.
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([at + 3, end]);
    const from = lent.value[0];
    const lentEnd = lent.value[1];
    let found: usize | null = null;
    for (let item = from; item < lentEnd; item++) {
      if (isSame(lines.room[item], SECOND_PASS)) {
        found = item;
        break;
      }
    }
    const end2 = found ?? end;
    const line = lines.room[at + 1];
    const buf = pinned(new Buf());
    let isFirst = true;
    const from2 = at + 3;
    for (let i2 = from2; i2 < end2; i2++) {
      if (!isFirst) buf.push(ch("\n"));
      isFirst = false;
      buf.add(lines.room[i2]);
    }
    vec.push([line, buf]);
  }
  return vec.moved();
}

/** Parses `{ printWidth: 80, semi: false }`. Returns `null` if an option isn't one of Prettier's. */
function optionsOf(line: Bytes, flavor: Bytes): Pinned<FormatOptions> | null {
  // `bun fmt` doesn't format HTML in templates and code blocks by default yet, but these tests expect it.
  const options = pinned(
    new FormatOptions(
      IndentStyle.Space,
      indentWidthDefault(),
      LineEnding.Lf,
      lineWidthDefault(),
      QuoteStyle.Double,
      QuoteStyle.Double,
      QuoteProperties.AsNeeded,
      TrailingCommas.All,
      Semicolons.Always,
      ArrowParentheses.Always,
      bracketSpacingDefault(),
      /* bracketSameLine */ false,
      AttributePosition.Auto,
      Expand.Auto,
      OperatorPosition.End,
      /* experimentalTernaries */ false,
      EmbeddedLanguageFormatting.Auto,
      ProseWrap.Preserve,
      HtmlWhitespaceSensitivity.Css,
      /* vueIndentScriptAndStyle */ false,
      SvelteOptions.default(),
      /* filepath */ null,
      /* parser */ null,
      /* rangeStart */ null,
      /* rangeEnd */ null,
      /* cursorOffset */ null,
      /* insertPragma */ false,
      /* requirePragma */ false,
      /* checkIgnorePragma */ false,
      /* isInMarkdown */ false,
      /* isMdxJsx */ false,
      /* isMdxEsSyntax */ false,
      /* embeddedHtml */ true,
      /* htmlTemplateDepth */ 0,
      /* isInHtmlFile */ false,
      /* formatJavascript */ null,
      /* parseJavascript */ null,
      /* parseParts */ null,
      InHtml.default(),
      Flavor.Prettier,
      /* sortPackageJson */ null,
      /* sortImports */ null,
      /* jsdoc */ null,
      /* tailwind */ null,
      /* toml */ false,
      DebugComments.Off,
      /* isReduced */ false,
    ),
  );
  const result = options.set(letters("flavor"), flavor) instanceof ThrownInvalidOption ? null : true;
  if (result === null) return null;
  const iterator = split(trim(line, letters("{} ")), letters(", "));
  for (let option = iterator.iteratorNext(); option !== null; option = iterator.iteratorNext()) {
    const parts = splitOnce(option, letters(": "));
    if (parts === null) return null;
    const [name, value] = parts;
    // Prettier ignores unknown options.
    if (startsWithText(name, "jsdoc") && isText(flavor, "prettier")) continue;
    // `variant` selects the JSON dialect.
    const name2 = isText(name, "variant") ? letters("parser") : name;
    const result = options.set(name2, trim(value, letters('"'))) instanceof ThrownInvalidOption ? null : true;
    if (result === null) return null;
  }
  return options;
}

/**
 * Prints `FAIL <judge> <input> <options>` for each unexpected output, then the pass counts against Prettier's
 * snapshots and, with the oxfmt flavor, against oxfmt's.
 */
export function run(
  bundle: Pinned<Bundle>,
  flags: Pinned<Flags>,
  format: (a: Bytes, b: Bytes, c: Pinned<FormatOptions>) => [Pinned<Buf>, u32 | null],
): void {
  const asPrettier = Count.default();
  const asOxfmt = Count.default();
  const asPrettier2: Gc<Ref<Count>> = new Ref<Count>(asPrettier);
  const asOxfmt2: Gc<Ref<Count>> = new Ref<Count>(asOxfmt);
  let otherOptions: i32 = 0;
  const iterator: Pinned<Keys<Bytes, Bytes>> = new Keys<Bytes, Bytes>(bundle.files.iter());
  const step = flags.every;
  let count = 0;
  let count2 = 0;
  for (;;) {
    const x = iterator.inner.range.from[0];
    const iteratorX = iterator.inner.range.to[0];
    const x2 = iterator.inner.range.from[1];
    const x3 = iterator.inner.range.to[1];
    if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = iterator.inner.range.from;
    iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
    const bytes: [Bytes, Bytes] | null = [iterator.inner.range.keys[part].room[at], iterator.inner.range.values[part].room[at]];
    if (bytes === null) break;
    const snapshot = bytes[0];
    if (!endsWithText(snapshot, ".prettier.snap")) continue;
    if (!(count2++ >= flags.first % flags.every)) continue;
    if (!(count++ % step === 0)) continue;
    const name = snapshot.subarray(0, snapshot.length - 14);
    const input: Bytes | null = bundle.read(name);
    const matchesFilter = flags.matchesFilter(name);
    if (!(input !== null && matchesFilter)) continue;
    const judges: [[Bytes, Pinned<Buf>, Aim<Count>], [Bytes, Pinned<Buf>, Aim<Count>]] = [
      [letters("prettier"), pinned(Buf.of(snapshot)), new ToRef<Count>(asPrettier2)],
      [letters("oxfmt"), pinned(concat(name, letters(".snap"))), new ToRef<Count>(asOxfmt2)],
    ];
    const all: Lasting<[Bytes, Pinned<Buf>, Aim<Count>][]> = [judges[0], judges[1]];
    for (const [flavor, snapshot, count] of all) {
      const bytess = parse(bundle.read(snapshot.bytes()) ?? NOTHING).all();
      for (const [line, expected] of bytess) {
        const options = optionsOf(line, flavor);
        if (options === null) {
          otherOptions = (otherOptions + 1) | 0;
          continue;
        }
        const result = caught(() => format(name, input, options), ThrownFormatConformanceFailure);
        const actual: Pinned<Buf> = !(result instanceof ThrownFormatConformanceFailure)
          ? result[0]
          : result instanceof ThrownFormatConformanceFailure && result.error === Failure.SyntaxError
            ? Buf.ofText("<SyntaxError>")
            : Buf.ofText("<the formatter failed>");
        // The library that writes oxfmt's snapshots turns every `\r\n` into `\n`.
        const actual2 = isText(flavor, "oxfmt") ? pinned(replaceOwned(actual.bytes(), letters("\r\n"), letters("\n"))) : actual;
        const ref = new Ref<Count>(aimed(count));
        ref.value = ref.value.add(isSame(actual2.bytes(), expected.bytes()));
        aim<Count>(count, ref.value);
        if (!isSame(actual2.bytes(), expected.bytes())) {
          writeLine(`FAIL ${asUtf8(flavor)} ${asUtf8(name)} ${asUtf8(line)}`);
          flags.writeReport(concat(flavor, letters(" "), name, letters(" "), line).bytes(), expected.bytes(), actual2.bytes(), input);
        }
      }
    }
  }
  writeLine(`as Prettier prints them: ${displayed(asPrettier2.value)}`);
  writeLine(`as oxfmt prints them, in its flavor: ${displayed(asOxfmt2.value)}`);
  if (otherOptions > 0) {
    writeLine(`not run: ${otherOptions}: an option that is not there`);
  }
}
