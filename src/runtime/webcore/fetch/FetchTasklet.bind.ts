import * as b from "../../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::webcore::fetch::fetch_tasklet" });

const reaction = {
  args: { value: b.any, context: b.promisePtr("crate::webcore::fetch::FetchTasklet") },
  capability: "js",
} as const;
export const onResolveRequestStream = b.fn({ ...reaction, export: "Bun__FetchTasklet__onResolveRequestStream" });
export const onRejectRequestStream = b.fn({ ...reaction, export: "Bun__FetchTasklet__onRejectRequestStream" });

const bytes = b.bytes({ from: ["string", "buffer"] });

/** What `internal/fetch_dispatcher` reports to. */
export const FetchDispatch = b.class({
  rustPath: "crate::webcore::fetch::FetchDispatch",
  refCounted: true,
  finalize: true,
  /** For a dispatcher that outlives the readers of the response, and has to hear that. */
  internalFields: ["control"],
  proto: {
    head: {
      args: { status: b.f64.loose, statusText: b.string.utf8, fields: b.jsArray },
      capability: "js",
      throws: true,
    },
    /** Whether there is room for more. `undefined`: nobody wants the rest. */
    data: { args: { chunk: bytes }, returns: b.bool.optional, capability: "heap", throws: true },
    end: {},
    /** Without a message, `cause` is the error. */
    fail: { args: { message: b.string.optional, cause: b.any, code: b.any }, capability: "js" },
    toFields: { args: { headers: b.any }, returns: b.any, capability: "js", throws: true },
    toBytes: { args: { chunk: bytes.withValue }, returns: b.any, capability: "heap", throws: true },
    toStream: { args: { file: b.any }, returns: b.any, capability: "js", throws: true },
    toText: { args: { chunk: bytes }, returns: b.string.utf8 },
  },
});
