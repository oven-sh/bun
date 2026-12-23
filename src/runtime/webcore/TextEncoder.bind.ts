import * as b from "../../codegen/bindgen-lib.ts";

// The bodies look, which leaves a jump to them.
const js = { capability: "js", throws: true, checksTermination: false } as const;

export const TextEncoderEncoding = b.enumeration(["utf-8"], { toJS: true });
export const TextEncoderEncodeIntoResult = b.dictionary({ read: b.usize, written: b.usize }, { toJS: true });
export const TextEncoderInspectResult = b.dictionary({ encoding: TextEncoderEncoding }, { toJS: true });

export const TextEncoder = b.class({
  rustPath: "crate::webcore::TextEncoder",
  webIDL: true,
  privateMember: "#encoding",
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
    "@@inspectCustom": {
      args: { depth: b.any },
      returns: b.any,
      length: 2,
      invalidThis: "accept",
      capability: "heap",
      throws: true,
      alsoUnderPrivateSymbol: "inspectWithoutUtil",
    },
  },
});
