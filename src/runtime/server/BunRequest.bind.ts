import * as b from "../../codegen/bindgen-lib.ts";
import { CookieMap } from "../webcore/Cookie.bind.ts";
import { Request } from "../webcore/response.bind.ts";

const accessor = { invalidThis: "undefined", passThis: true, threads: "any" } as const;

/** What a handler of the `routes` option of `Bun.serve()` gets. */
export const BunRequest = b.class({
  extends: Request,
  internalFields: { params: b.object, cookies: b.instance(() => CookieMap) },
  proto: {
    params: { getter: b.object, capability: "heap", ...accessor },
    cookies: { getter: b.any.returning("CookieMap", "undefined"), capability: "js", throws: true, ...accessor },
    clone: {
      returns: b.any.returning("BunRequest"),
      rustName: "clone_with_params",
      capability: "js",
      throws: true,
      passThis: true,
      configurable: true,
      length: 1,
    },
  },
});

const slots = (rust: string) => b.cell("JSC::JSCellButterfly", "JavaScriptCore/JSCellButterfly.h", rust);

/** The handlers of the `routes` option. Script never gets it. */
export const ServerRouteList = b.class({
  rustPath: "crate::server::route_list::ServerRouteList",
  internalFields: {
    handlers: slots("bindgen::JsHidden<'a, bindgen::Slots<JSValue>>"),
    shapes: slots("bindgen::JsHidden<'a, bindgen::HiddenSlots<bun_jsc::js_final_object::PlainObjectStructure>>"),
  },
});
