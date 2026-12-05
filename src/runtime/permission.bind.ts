import * as b from "../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::permission" });

export const isEnabled = b.fn({ returns: b.bool });
export const isAudit = b.fn({ returns: b.bool });

/** Empty for the whole scope. */
const reference = b.bytes({ from: ["string", "buffer"], held: "copied" });
export const has = b.fn({
  args: { scope: b.string.utf8, reference },
  returns: b.bool,
  capability: "js",
  throws: true,
});
export const drop = b.fn({ args: { scope: b.string.utf8, reference }, capability: "js", throws: true });

/** The error of an access that does not go ahead, or `undefined`. */
export const accessError = b.fn({
  args: { scope: b.string.utf8, resource: b.string.utf8 },
  returns: b.any.returning("Error", "undefined"),
  capability: "js",
  throws: true,
  runsOnlyOperandCode: true,
});
