import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::ffi::c_module" });

// `bun compile` turns the import of a C file into a call of one of these, which are members of `Bun.FFI`.
const loader = {
  args: { path: b.string.utf8 },
  returns: b.any,
  feature: "Ffi",
  capability: "js",
  throws: true,
} as const;
export const loadEmbedded = b.fn({ ...loader, export: "Bun__CModule__loadEmbedded" });
export const loadEmbeddedAddon = b.fn({ ...loader, export: "Bun__CModule__loadEmbeddedAddon" });

/** Runs what a file that has been compiled does when it is loaded. Carries the file as function data. */
export const evaluate = b.fn({
  args: { exports: b.any },
  returns: b.any,
  passCallee: true,
  capability: "js",
  throws: true,
  export: "Bun__CModule__evaluate",
});

/** Exported in place of a C function whose signature has no counterpart in JavaScript. Carries the reason as function data. */
export const refuseCall = b.fn({
  passCallee: true,
  capability: "js",
  throws: true,
  export: "Bun__CModule__refuseCall",
});
