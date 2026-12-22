import * as b from "../../codegen/bindgen-lib.ts";

export const StringDecoderEncoding = b.enumeration(
  ["utf8", "utf16le", "latin1", "ascii", "base64", "base64url", "hex"],
  { toJS: true },
);

const js = { capability: "js", throws: true } as const;
// `StringDecoder.call(object)` makes a receiver of any object, and the receiver is checked before the arguments.
const decodes = { returns: b.string.local, invalidThis: "accept", configurable: true, ...js } as const;

export const StringDecoder = b.class({
  rustPath: "crate::node::string_decoder::StringDecoder",
  asHandWritten: true,
  jsType: "JSC::ObjectType",
  construct: { args: { encoding: b.any }, length: 0, ...js },
  call: { args: { encoding: b.any }, returns: b.object, invalidThis: "accept", ...js },
  proto: {
    lastChar: { getter: b.bufferSource, capability: "heap", throws: true },
    lastNeed: { getter: b.u8 },
    lastTotal: { getter: b.u8 },
    encoding: { getter: StringDecoderEncoding },
    write: { args: { buf: b.any.ifPassed }, length: 1, ...decodes },
    end: { args: { buf: b.any.ifPassed }, length: 1, ...decodes },
    text: { args: { buf: b.any, offset: b.any.ifPassed }, length: 2, ...decodes },
  },
});
