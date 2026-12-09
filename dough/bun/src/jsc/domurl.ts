"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { virtualMachineGet } from "../ahead.ts";
import { WrapperGuard } from "./index.ts";
import { WebCoreDOMURLCast } from "../model/jsc/dom-url.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

function domurlCast_30(value: JSValue): WrapperGuard<JSObject> | null {
  return WrapperGuard.new<JSObject>(value, WebCoreDOMURLCast(value));
}

export function domurlCast_35(value: JSValue): WrapperGuard<JSObject> | null {
  "use inline";
  virtualMachineGet();
  return domurlCast_30(value);
}
