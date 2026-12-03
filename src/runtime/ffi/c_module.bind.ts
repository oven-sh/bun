import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::ffi::c_module" });

/** Exported in place of a C function whose signature has no counterpart in JavaScript. Carries the reason as function data. */
export const refuseCall = b.fn({
  passCallee: true,
  capability: "js",
  throws: true,
  export: "Bun__CModule__refuseCall",
});
