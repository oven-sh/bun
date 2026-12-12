import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::node::node_url_binding" });

const converts = { returns: b.string.local, capability: "heap", throws: true } as const;
const text = b.string.loose.local;
const shared = b.string.loose.wtf;

export const domainToASCII = b.fn({ name: "domainToAscii", args: { domain: text }, requiredArguments: 1, ...converts });
export const domainToUnicode = b.fn({ args: { domain: text }, requiredArguments: 1, ...converts });
/** The step of `url.parse`, which parses no host. */
export const idnaToASCII = b.fn({ args: { domain: shared }, ...converts, throws: false });

/** Of `internalBinding("icu")`. */
export const icuToASCII = b.fn({ name: "toASCII", args: { domain: shared, lenient: b.bool.loose }, ...converts });
export const icuToUnicode = b.fn({ name: "toUnicode", args: { domain: text }, ...converts });
