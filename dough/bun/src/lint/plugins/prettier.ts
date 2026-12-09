"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Vec, pinned, roomy, vecCopied } from "../../../rust/vec.ts";
import { ch } from "dough";
import { firstNonAscii } from "../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../bun-core/string/immutable/wtf8-text.ts";
import { hasBom, programSpan } from "../ast/index.ts";
import type { Cx } from "../context.ts";
import { type Fix, fixerReplace } from "../fix.ts";
import {
  type Formatted,
  FormattedKind,
  FormatterKind,
  Reason,
  Request,
  ThrownFormatsReason,
  formatter as formatsFormatter,
  handBack,
  packageModule,
  reasonText,
} from "../formats.ts";
import { objectBoolOr, objectGet, optionsGet, optionsObject } from "../options.ts";
import { Message } from "../rule.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { type Json, jsonClone } from "../../sema/json.ts";
import { CharDiff, Hunk } from "../../text-diff/index.ts";

const INSERT: Message = Message.new("insert", "Insert `{{ insertText }}`");
const DELETE: Message = Message.new("delete", "Delete `{{ deleteText }}`");
const REPLACE: Message = Message.new("replace", "Replace `{{ deleteText }}` with `{{ insertText }}`");
const UNCHECKED: Message = Message.new("unchecked", "This file was not checked because {{ reason }}.");

function showInvisibles(input: Bytes): Buf {
  const out = pinned(new Buf(input.length * 2));
  for (const byte of input) {
    switch (byte) {
      case ch(" "):
        out.addShort(0xb7c2n, 2);
        break;
      case 10:
        out.addShort(0x8e8fe2n, 3);
        break;
      case 9:
        out.addShort(0xb986e2n, 3);
        break;
      case 13:
        out.addShort(0x8d90e2n, 3);
        break;
      default:
        out.push(byte);
    }
  }
  return out.moved();
}

/**
 * `bytes` as UTF-16 code units, as in JavaScript, and for each unit the offset in `bytes` where its character starts.
 * The offsets end with `bytes.len()`.
 */
function codeUnits(bytes: Bytes): [Pinned<Vec<u16>>, Pinned<Vec<usize>>] {
  const units = pinned(roomy<u16>(bytes.length));
  const starts = pinned(roomy<usize>(bytes.length + 1));
  let iterator = wtf8Codepoints(bytes);
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const [at, c] = result;
    if (c >= 0x10000) {
      const c2 = c - 0x10000;
      units.pushAll(55296 | ((c2 >>> 10) & 0xffff), 56320 | (c2 & 0x3ff));
      starts.pushAll(at, at);
    } else {
      units.push(c & 0xffff);
      starts.push(at);
    }
  }
  starts.push(bytes.length);
  return [units, starts];
}

/** `generateDifferences()`: which byte ranges of `source` to replace with which byte ranges of `formatted`. */
function differences(source: Bytes, formatted: Bytes): Vec<Hunk> {
  const differ = pinned(CharDiff.default());
  let hunks: Pinned<Vec<Hunk>>;
  if (firstNonAscii(source) === null && firstNonAscii(formatted) === null) {
    hunks = vecCopied(differ.diffAsFastDiffU8(source, formatted));
  } else {
    const units = codeUnits(source);
    const formattedCodeUnits = codeUnits(formatted);
    const [a, aStarts] = units;
    const [b, bStarts] = formattedCodeUnits;
    const all = differ.diffAsFastDiff(a.all(), b.all());
    const vec = pinned(new Vec<Hunk>());
    vec.reserve(all.length);
    for (const item of all) {
      const starts = aStarts.all();
      const at = item.aLo;
      const aLo = at < starts.length ? starts[at] : 0;
      const aStartsStarts = aStarts.all();
      const at2 = item.aHi;
      const aHi = at2 < aStartsStarts.length ? aStartsStarts[at2] : 0;
      const bStartsStarts = bStarts.all();
      const at3 = item.bLo;
      const bLo = at3 < bStartsStarts.length ? bStartsStarts[at3] : 0;
      const starts2 = bStarts.all();
      const at4 = item.bHi;
      vec.push(new Hunk(aLo, aHi, bLo, /* bHi */ at4 < starts2.length ? starts2[at4] : 0));
    }
    hunks = vec;
  }
  // Merge two hunks, together with the text between them, unless that text has a line break.
  hunks.dedupAt((i, k) => {
    const from = hunks.room[k].aHi;
    const to = hunks.room[i].aLo;
    const between = from <= to && to <= source.length ? cut(source, from, to) : null;
    const joins = between !== null && !containsJsLineBreak(between);
    if (joins) {
      const next = hunks.room[i].bHi;
      hunks.room[k] = hunks.room[k].withAHi(hunks.room[i].aHi);
      hunks.room[k] = hunks.room[k].withBHi(next);
    }
    return joins;
  });
  return hunks.moved();
}

/** The options, which are the same for both rules. */
export class Settings implements Value {
  constructor(
    readonly options: Json | null,
    readonly usesConfiguration: boolean,
    readonly fileInfoOptions: Json | null,
  ) {}

  static new(options: Lasting<Json[]>): Settings {
    const second = optionsObject(options, 1);
    const json = optionsGet(options, 0);
    const json2 = json !== null ? jsonClone(json) : null;
    const usesConfiguration = objectBoolOr(second, "usePrettierrc", true);
    const json3 = objectGet(second, "fileInfoOptions");
    return new Settings(json2, usesConfiguration, json3 !== null ? jsonClone(json3) : null);
  }

  /**
   * Returns the formatted text of `source`, which is the whole text of `file`, and the hunks where the two differ.
   * `null` if they don't differ.
   */
  compare(formatterKind: FormatterKind, file: File, source: Bytes): [Pinned<Buf>, Pinned<Vec<Hunk>>] | null | ThrownFormatsReason {
    const formatter = formatsFormatter(file);
    const formatted: Formatted =
      formatter !== null
        ? formatter.formats.formatted(
            new Request(
              formatterKind,
              formatter.pathOnDisk,
              file.path,
              /* text */ source,
              this.options,
              this.usesConfiguration,
              this.fileInfoOptions,
              packageModule(file),
              /* followsPackages */ !file.language.hasNoForeignConfig,
            ),
          )
        : { kind: FormattedKind.NotNative, value: Reason.NoFormatter };
    switch (formatted.kind) {
      case FormattedKind.Text: {
        const formatted2 = formatted.value;
        const hunks = pinned(differences(source, formatted2.bytes()));
        return [formatted2, hunks];
      }
      case FormattedKind.NotNative: {
        const reason = formatted.value;
        return new ThrownFormatsReason(reason);
      }
      case FormattedKind.Same:
      case FormattedKind.Skipped:
        return null;
    }
  }

  check<R>(formatterKind: FormatterKind, cx: Pinned<Cx<R>>): void {
    const file = cx.base.file;
    // ESLint's text doesn't include the byte order mark.
    const skipped = hasBom(file) ? 3 : 0;
    const source = skipped <= file.hir.text.length ? cut(file.hir.text, skipped) : NOTHING;
    const result = this.compare(formatterKind, file, source);
    if (!(!(result instanceof ThrownFormatsReason) && result !== null)) {
      if (
        (!(result instanceof ThrownFormatsReason) && result === null) ||
        (result instanceof ThrownFormatsReason && result.error === Reason.NoFormatter)
      )
        return;
      if (result instanceof ThrownFormatsReason) {
        const reason = result.error;
        if (formatterKind === FormatterKind.InstalledPrettier && !file.language.hasNoForeignConfig) {
          handBack(file, reason);
          return;
        }
      }
      if (!(result instanceof ThrownFormatsReason)) unreachable();
      const reason = result.error;
      // There's no package rule to fall back to, so report that the file wasn't checked.
      // Report after the comments at the top, one of which may turn the rule off.
      const at = programSpan(cx.base.file).start;
      cx.report(Span.new(at, at), UNCHECKED).data("reason", reasonText(reason)).drop();
      return;
    }
    const it = result;
    const [formatted, hunks] = it;
    for (const it of hunks.all()) {
      const deleted = it.aLo <= it.aHi && it.aHi <= source.length ? cut(source, it.aLo, it.aHi) : NOTHING;
      const inserted = it.bLo <= it.bHi && it.bHi <= formatted.length ? cut(formatted.room, it.bLo, it.bHi) : NOTHING;
      const span = Span.new((skipped + it.aLo) >>> 0, (skipped + it.aHi) >>> 0);
      const message = deleted.length === 0 ? INSERT : inserted.length === 0 ? DELETE : REPLACE;
      const gone = pinned(
        cx
          .report(span, message)
          .data<Pinned<Buf>>("deleteText", showInvisibles(deleted))
          .data<Pinned<Buf>>("insertText", showInvisibles(inserted))
          .fix((fixer: File): Pinned<Fix> => fixerReplace<Span, Bytes>(fixer, span, inserted)),
      );
      gone.drop();
    }
  }
}
