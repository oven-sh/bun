"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import type { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { slice } from "../ast/index.ts";
import { wireWords } from "./wire.ts";
import type { Label } from "../linter/directives.ts";
import { configComments } from "../linter/per-file.ts";
import type { File } from "../runner.ts";
import { type TokensToken, comments as tokensComments } from "../tokens/index.ts";

const NUMBER_OF_TABLE: Inline<Lasting<u32[]>, 8> = [0, 0, 1, 2, 3, 4, 0, 0];

/** src/jsc/bindings/LintSourceCode.cpp has the same numbers. */
function directivesNumberOf(label: Label): u32 {
  return NUMBER_OF_TABLE[label];
}

export function write(file: File, offsets: Utf16OffsetTable, out: Pinned<Buf>): void {
  const iterator = pinned(tokensComments(file));
  const all = pinned(new Vec<[TokensToken, u32]>());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const i = count++;
    all.push([next, i]);
  }
  let comments = all.all();
  for (const it of configComments(file)) {
    // ESLint ignores `// eslint-disable` and `oxlint-disable`.
    if (it.isOxlintOnly || startsWithText(slice(file, it.labelSpan), "oxlint")) continue;
    // Both lists are in source order.
    for (;;) {
      const left = comments;
      if (left.length === 0) break;
      const comment = left[0][0];
      if (comment.raw.start >= it.span.start) break;
      comments = subarray(left, 1);
      if (left[0] === null) break;
    }
    if (comments.length === 0) break;
    const index = comments[0][1];
    const span = it.value;
    const utf16 = offsets.toUtf16(span.start);
    const utf162 = offsets.toUtf16(span.end);
    const span2 = it.justification;
    const utf163 = offsets.toUtf16(span2.start);
    const utf164 = offsets.toUtf16(span2.end);
    wireWords(out, [index, directivesNumberOf(it.label), utf16, utf162, utf163, utf164]);
  }
}
