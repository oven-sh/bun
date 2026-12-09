"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { callInternal } from "../../../rust/script.ts";
import type { SystemError } from "../../jsc/system-error.ts";
import { string_TextOf } from "../core/string.ts";
import { type JSValue, jsValueOf } from "./js-value.ts";

function made(by: string, it: Pinned<SystemError>): JSValue {
  const code = string_TextOf(it.code) as Any;
  const message = string_TextOf(it.message) as Any;
  const path = string_TextOf(it.path) as Any;
  const dest = string_TextOf(it.dest) as Any;
  const syscall = string_TextOf(it.syscall) as Any;
  const hostname = string_TextOf(it.hostname) as Any;
  return jsValueOf(callInternal(by, [message, code, path, dest, it.fd, syscall, hostname, it.errno]));
}

export function SystemError__toErrorInstance(it: Pinned<SystemError>): JSValue {
  return made("systemError", it);
}
