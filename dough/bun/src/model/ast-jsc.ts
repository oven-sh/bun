"use on demand";
import { Buf } from "../../rust/buf.ts";
import { callInternal } from "../../rust/script.ts";
import { letters } from "dough";
import { Data, Kind0, Location, MetadataKind, Msg } from "../ast/index.ts";
import { jsValueToBunString, jsValueToError } from "../jsc/jsvalue.ts";
import { CowKind } from "./alloc/borrow.ts";
import { type JSValue, jsValueAny, jsValueOf } from "./jsc/js-value.ts";
import { callCheckSlow } from "./jsc/top-exception-scope.ts";

export function msgFromJs(file: Pinned<Buf>, err: JSValue): Msg {
  const text = callCheckSlow<JSValue>(() => jsValueOf(callInternal("messageOf", [jsValueAny(jsValueToError(err) ?? err)])));
  const location: Location | null = new Location(
    file.bytes(),
    /* namespace */ letters("file"),
    /* lineText */ null,
    /* length */ 0,
    /* offset */ 0,
    /* line */ 0,
    /* column */ 0,
  );
  const data = new Data({ kind: CowKind.Owned, value: jsValueToBunString(text).toOwnedSlice() }, location);
  return new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false);
}
