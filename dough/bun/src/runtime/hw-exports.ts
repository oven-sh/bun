"use on demand";
import { caught } from "../../rust/core.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import type { SSLConfig } from "../http/ssl-config.ts";
import { jsGlobalObjectBunVmRef, jsGlobalObjectThrowOutOfMemory } from "../jsc/jsglobal-object.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { parsedTlsFromJs, parsedTlsOrDefaults } from "./socket/sslconfig.ts";

export function sslConfigFromJs(value: JSValue): Pinned<SSLConfig> | null {
  const vm = jsGlobalObjectBunVmRef();
  const parsed = caught(() => parsedTlsFromJs(vm, value, false), ThrownJsError);
  if (!(parsed instanceof ThrownJsError)) {
    // `sslmode` already asked for TLS, so `tls: {}` is `tls: true`.
    return parsedTlsOrDefaults(parsed, vm);
  }
  if (parsed instanceof ThrownJsError && parsed.error === JsError.OutOfMemory) {
    jsGlobalObjectThrowOutOfMemory();
    return null;
  }
  return null;
}
