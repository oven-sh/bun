import * as b from "../../codegen/bindgen-lib.ts";

const js = { capability: "js", throws: true } as const;
// `StringDecoder.call(object)` makes a receiver of any object, and the receiver is checked before the arguments.
const decodes = { returns: b.string.local, invalidThis: "accept", configurable: true, ...js } as const;

export const StringDecoder = b.class({
  rustPath: "crate::node::string_decoder::StringDecoder",
  threads: "locked",
  ownerMayMove: true,
  jsType: "JSC::ObjectType",
  construct: { args: { encoding: b.any }, length: 0, ...js },
  call: { args: { encoding: b.any }, returns: b.object, invalidThis: "accept", ...js },
  proto: {
    lastChar: { getter: b.bufferSource, capability: "heap", throws: true },
    lastNeed: { getter: b.u8 },
    lastTotal: { getter: b.u8 },
    encoding: { getter: b.any.returning("string"), capability: "heap" },
    write: { args: { buf: b.any.ifPassed }, length: 1, ...decodes },
    end: { args: { buf: b.any.ifPassed }, length: 1, ...decodes },
    text: { args: { buf: b.any, offset: b.any.ifPassed }, length: 2, ...decodes },
  },
});
