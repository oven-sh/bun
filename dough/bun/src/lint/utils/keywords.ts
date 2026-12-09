"use on demand";
"use among threads";
import { orderOfTextAndBytes } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";

/** ESLint's `keywords`: the reserved words of ES3, with `true`, `false` and `null`. Sorted. */
const KEYWORDS: Lasting<string[]> = [
  "abstract",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "double",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "final",
  "finally",
  "float",
  "for",
  "function",
  "goto",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "int",
  "interface",
  "long",
  "native",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "short",
  "static",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "transient",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "volatile",
  "while",
  "with",
];

/** ESLint's `keywords.includes(name)`. */
export function isKeyword(name: Bytes): boolean {
  "use inline";
  return !(searchBy(KEYWORDS, keyword => orderOfTextAndBytes(keyword, name)) instanceof ThrownUsize);
}
