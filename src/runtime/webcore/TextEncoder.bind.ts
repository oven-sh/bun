import * as b from "../../codegen/bindgen-lib.ts";

const js = { capability: "js", throws: true } as const;

export const TextEncoderEncoding = b.enumeration(["utf-8"], { toJS: true });
export const TextEncoderEncodeIntoResult = b.dictionary({ read: b.usize, written: b.usize }, { toJS: true });

export const TextEncoder = b.class({
  rustPath: "crate::webcore::TextEncoder",
  webIDL: true,
  construct: {},
  proto: {
    encoding: { getter: b.string.local, capability: "heap" },
    encode: { args: { input: b.any }, returns: b.bufferSource, length: 1, ...js },
    encodeInto: {
      args: { source: b.any, destination: b.any },
      returns: b.any.returning("object"),
      requiredArguments: 2,
      ...js,
    },
  },
});
