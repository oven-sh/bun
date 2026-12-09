"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { failureOf } from "../../../../rust/core.ts";
import { inspected } from "../../../../rust/testing.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { VecU8AsWrite, type Write } from "../../../bun-core/util.ts";
import { type JscFormatter, Tag } from "../../../jsc/console-object.ts";
import type { JSType } from "../../../jsc/jstype.ts";
import { type JSValue, jsValueAny, jsValueOf } from "../js-value.ts";
import { callCheckSlow } from "../top-exception-scope.ts";

export function printAs<COLORS extends Exact<boolean>>(
  it: Pinned<JscFormatter>,
  kind: Tag,
  to: Write,
  value: JSValue,
  given: JSType,
  colors: COLORS,
): void {
  const { indent: before, depth: before2, domPrinter: printNode, indent: numbers, depth: numbers2, maxDepth: numbers3 } = it;
  const flags: Lasting<boolean[]> = [it.singleLine, it.quoteStrings, it.callOwnGetters, colors, kind === Tag.Object, false];
  const it2: Pinned<JscFormatter> | null = it;
  const asNode = (value: Any, indent: u32, depth: u32): Bytes | null => {
    const text = pinned(new Buf());
    it2.indent = indent;
    it2.depth = depth & 0xffff;
    let isNode: boolean | ThrownJsError;
    try {
      if (printNode === null) return null;
      isNode = printNode(it2, new VecU8AsWrite(text), jsValueOf(value));
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      isNode = e;
    }
    it2.indent = before;
    it2.depth = before2;
    let holds: boolean;
    try {
      if (isNode instanceof ThrownJsError) throw isNode;
      holds = isNode;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      holds = true;
    }
    return holds ? text.bytes() : null;
  };
  failureOf(
    () => to.writeAll(callCheckSlow<Bytes>(() => inspected(jsValueAny(value), [numbers, numbers2, numbers3], flags, asNode))),
    ThrownErrorError,
  );
}
