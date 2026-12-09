"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { letters } from "dough";
import { type Data, Kind0, MetadataKind, Msg, kindString } from "../ast/index.ts";
import { CoreString } from "../bun-core/string/index.ts";
import { jsBuildMessageFromJs } from "../codegen/generated-bindgen-bun-jsc.ts";
import { createUtf8ForJs, stringToJs } from "./bun-string-jsc.ts";
import { CommonStringsForRust, commonStringsForRustToJs } from "./common-strings.ts";
import type { WrapperGuard } from "./index.ts";
import { jsGlobalObjectCommonStrings } from "./jsglobal-object.ts";
import { jsValueCreateArrayFromIter, jsValueCreateEmptyObject, jsValueFromI32, jsValueFromUsize, jsValuePut } from "./jsvalue.ts";
import { create } from "../model/jsc/build-message.ts";
import { JSVALUE_NULL, type JSValue } from "../model/jsc/js-value.ts";

export function kindToJs(self: Kind0): JSValue {
  if (self === Kind0.Err) return jsGlobalObjectCommonStrings().error();
  if (self === Kind0.Verbose) return commonStringsForRustToJs(CommonStringsForRust.FetchOptionVerbose);
  return stringToJs(CoreString.static(kindString(self)));
}

export class BuildMessage {
  constructor(readonly msg: Msg) {}

  getNotes(): JSValue {
    "use inline";
    const all = this.msg.notes;
    return jsValueCreateArrayFromIter<Lasting<Data[]>>(all, note =>
      create(
        new Msg(Kind0.Note, /* data */ note.clone(), { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false),
      ),
    );
  }

  static generatePositionObject(msg: Msg): JSValue {
    const location = msg.data.location;
    if (location === null) return JSVALUE_NULL;
    const object = jsValueCreateEmptyObject(7);
    const lineText = location.lineText;
    jsValuePut<Bytes>(object, letters("lineText"), createUtf8ForJs(lineText ?? NOTHING));
    jsValuePut<Bytes>(object, letters("file"), createUtf8ForJs(location.file));
    jsValuePut<Bytes>(object, letters("namespace"), createUtf8ForJs(location.namespace));
    jsValuePut<Bytes>(object, letters("line"), jsValueFromI32(location.line));
    jsValuePut<Bytes>(object, letters("column"), jsValueFromI32(location.column));
    jsValuePut<Bytes>(object, letters("length"), jsValueFromUsize(location.length));
    jsValuePut<Bytes>(object, letters("offset"), jsValueFromUsize(location.offset));
    return object;
  }

  static fromJs(value: JSValue): WrapperGuard<BuildMessage> | null {
    return jsBuildMessageFromJs(value);
  }
}
