"use dough";
import { isUtf8 } from "node:buffer";

export default {
  utf8Validate(bytes) {
    return isUtf8(bytes);
  },
}.utf8Validate;
