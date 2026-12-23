import * as b from "../../../codegen/bindgen-lib.ts";

const js = { capability: "js", throws: true } as const;

export const FetchSession = b.class({
  rustPath: "crate::webcore::fetch::FetchSession",
  refCounted: true,
  finalize: true,
  thisValue: "this_value",
  construct: { args: { init: b.any }, ...js, passStructure: true, length: 0 },
  internalFields: ["checkServerIdentity", "tunneledCheckServerIdentity", "lookup", "makeRefusal"],
  proto: {
    close: {},
    fetch: { getter: b.any.returning("object"), cache: true, passThis: true, ...js },
    "@@dispose": { rustName: "close" },
  },
});
