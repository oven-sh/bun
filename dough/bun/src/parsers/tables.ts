"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { XML_BYTE_CLASS } from "../codegen/xml-byte-class.ts";

export const XML_BYTE_CLASS_AT_HAND: Inline<Bytes, 256> = XML_BYTE_CLASS.slice();
