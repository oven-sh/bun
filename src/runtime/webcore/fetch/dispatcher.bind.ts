import * as b from "../../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::webcore::fetch::dispatcher" });

const js = { capability: "js", throws: true } as const;

/**
 * `resolver(dispatcher, href)` returns the session of the request. Without one, it returns whether `dispatcher` is
 * a dispatcher. What it throws rejects the request.
 */
export const setResolver = b.fn({ args: { resolver: b.object }, capability: "heap" });
export const setGlobal = b.fn({ args: { dispatcher: b.object.optional }, capability: "heap" });
export const createSession = b.fn({ args: { options: b.object }, returns: b.any, ...js });
/** Without `addresses` the request fails. */
export const answerLookup = b.fn({
  args: { id: b.u64, addresses: b.array(b.string).optional, localAddress: b.string.utf8.optional },
  ...js,
});
/** For the packages that do not use undici in Node.js. */
export const fetchWithoutDispatcher = b.fn({
  args: { input: b.any, init: b.any },
  returns: b.any,
  ...js,
  name: "fetch",
  rejects: true,
  requiredArguments: 1,
});
