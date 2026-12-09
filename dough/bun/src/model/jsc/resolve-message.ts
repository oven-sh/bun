"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { callInternal, listOf } from "../../../rust/script.ts";
import { textOfUtf8 } from "../../../rust/texts.ts";
import { mappedList } from "../../../rust/vec.ts";
import { letters } from "dough";
import { BuildMessage, ResolveMessage, jsValueCreateEmptyObject, jsValuePut } from "../../ahead.ts";
import type { Msg } from "../../ast/index.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { cowDeref_U8s } from "../alloc/borrow.ts";
import { JSValue, jsValueAny, jsValueOf } from "./js-value.ts";

export function create(msg: Msg, referrer: Bytes): JSValue {
  const it = new ResolveMessage(msg.clone(), kept(referrer));
  const all = jsValueCreateEmptyObject(10);
  jsValuePut<Bytes>(all, letters("message"), createUtf8ForJs(cowDeref_U8s(it.getMessage())));
  jsValuePut<Bytes>(all, letters("text"), createUtf8ForJs(cowDeref_U8s(msg.data.text)));
  jsValuePut<Bytes>(all, letters("specifier"), createUtf8ForJs(it.getSpecifier()));
  jsValuePut<Bytes>(all, letters("referrer"), createUtf8ForJs(referrer));
  jsValuePut<Bytes>(all, letters("position"), it.getPosition());
  jsValuePut<Bytes>(all, letters("level"), it.getLevel());
  jsValuePut<Bytes>(all, letters("importKind"), it.getImportKind());
  jsValuePut<Bytes>(all, letters("code"), it.getCode());
  const stack = it.getRequireStack();
  if (stack !== null) {
    const stack2 = mappedList<Bytes, Any>(stack, item => textOfUtf8(item));
    jsValuePut<Bytes>(all, letters("requireStack"), jsValueOf(listOf(stack2.all())));
  }
  const room = new BuildMessage(msg.clone());
  jsValuePut<Bytes>(all, letters("notes"), room.getNotes());
  jsValuePut<Bytes>(all, letters("line"), JSValue.jsNumberFromInt32(it.getLine()));
  jsValuePut<Bytes>(all, letters("column"), JSValue.jsNumberFromInt32(it.getColumn()));
  return jsValueOf(callInternal("resolveMessage", [jsValueAny(all)]));
}
