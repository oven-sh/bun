"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, startsWithText } from "../../../rust/bytes.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { pinned } from "../../../rust/vec.ts";
import { enableAnsiColorsStderr, isAiAgent } from "../../bun-core/output.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { DiffConfig, printDiffMain } from "./diff/print-diff.ts";
import { FormatOptions, MessageLevel, jestPrettyFormatFormat } from "./pretty-format.ts";

/**
 * Renders a Jest-style diff of two already-formatted values. Formatting a JS value runs user code
 * (getters, Proxy traps) and can throw, so it happens up front in `DiffFormatter.new`, never
 * inside `Display.fmt`.
 */
export class DiffFormatter implements Value {
  constructor(
    readonly receivedString: Cow<Bytes, Pinned<Buf>>,
    readonly expectedString: Cow<Bytes, Pinned<Buf>>,
    readonly not: boolean,
  ) {}

  static new(received: JSValue, expected: JSValue, not: boolean): DiffFormatter {
    const fmtOptions = new FormatOptions(/* enableColors */ false, /* addNewline */ false, /* flush */ false, /* quoteStrings */ true);
    const receivedBuf = pinned(new Buf());
    jestPrettyFormatFormat(MessageLevel.Debug, [received], 1, receivedBuf, fmtOptions);
    const expectedBuf = pinned(new Buf());
    jestPrettyFormatFormat(MessageLevel.Debug, [expected], 1, expectedBuf, fmtOptions);
    return new DiffFormatter(
      { kind: CowKind.Owned, value: trimOneNewline(receivedBuf) },
      { kind: CowKind.Owned, value: trimOneNewline(expectedBuf) },
      not,
    );
  }

  static fromStrings(received: Bytes, expected: Bytes, not: boolean): DiffFormatter {
    "use inline";
    return new DiffFormatter({ kind: CowKind.Borrowed, value: received }, { kind: CowKind.Borrowed, value: expected }, not);
  }

  fmt(f: Formatter): true | null {
    const diffConfig = DiffConfig.default(isAiAgent(), enableAnsiColorsStderr());
    return printDiffMain(this.not, cowDeref_U8s(this.receivedString), cowDeref_U8s(this.expectedString), f, diffConfig);
  }
}

function trimOneNewline(buf: Pinned<Buf>): Buf {
  "use inline";
  if (endsWithText(buf.bytes(), "\n")) buf.length > 0 ? buf.pop() : null;
  if (startsWithText(buf.bytes(), "\n")) buf.remove(0);
  return buf.moved();
}
