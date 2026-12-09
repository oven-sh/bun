"use on demand";
import { callInternal } from "../../../rust/script.ts";
import { BuildMessage, kindToJs } from "../../ahead.ts";
import type { Msg } from "../../ast/index.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { cowDeref_U8s } from "../alloc/borrow.ts";
import { type JSValue, jsValueAny, jsValueOf } from "./js-value.ts";

export function create(msg: Msg): JSValue {
  const text = createUtf8ForJs(cowDeref_U8s(msg.data.text));
  const level = kindToJs(msg.kind);
  const position = BuildMessage.generatePositionObject(msg);
  const notes = new BuildMessage(msg).getNotes();
  return jsValueOf(callInternal("buildMessage", [jsValueAny(text), jsValueAny(position), jsValueAny(level), jsValueAny(notes)]));
}
