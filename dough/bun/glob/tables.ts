"use on demand";
import { fixed } from "dough";

/** Bytes that are always literal in a pattern. */
export const IS_PLAIN = fixed<boolean>(256, false);
/** Bytes that are always literal in a pattern and never end anything. */
export const IS_TEXT = fixed<boolean>(256, false);

for (let byte = 0; byte < 128; byte++) {
  IS_PLAIN[byte] = !"*?[{\\/!+@".includes(String.fromCharCode(byte));
  IS_TEXT[byte] = IS_PLAIN[byte] && !"(),|}".includes(String.fromCharCode(byte));
}
