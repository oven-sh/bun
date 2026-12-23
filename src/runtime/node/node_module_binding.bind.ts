import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::node::node_module_binding" });

export const StrippedTypeScript = b.dictionary({
  /** The stripped code, or the message of the error. */
  text: b.string.utf8,
  isInvalid: b.bool,
  isUnsupported: b.bool,
  startLine: b.i32,
  snippet: b.string.utf8,
});

export const stripTypeScriptTypes = b.fn({ args: { code: b.string.utf8 }, returns: StrippedTypeScript });
