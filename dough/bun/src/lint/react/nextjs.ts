"use on demand";
"use among threads";
import { orderOfTextAndBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, startsWithText } from "../../../rust/bytes.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, rsplitOnce, split, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { ImportSpec } from "../ast/decl.ts";
import { body } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { Stmt, StmtKindTag } from "../ast/stmt.ts";
import type { File } from "../runner.ts";

/** Sorted. */
const NEXT_POLYFILLED_FEATURES: Lasting<string[]> = [
  "Array.from",
  "Array.of",
  "Array.prototype.@@iterator",
  "Array.prototype.at",
  "Array.prototype.copyWithin",
  "Array.prototype.fill",
  "Array.prototype.find",
  "Array.prototype.findIndex",
  "Array.prototype.flat",
  "Array.prototype.flatMap",
  "Array.prototype.includes",
  "Function.prototype.name",
  "Map",
  "Number.EPSILON",
  "Number.Epsilon",
  "Number.MAX_SAFE_INTEGER",
  "Number.MIN_SAFE_INTEGER",
  "Number.isFinite",
  "Number.isInteger",
  "Number.isNaN",
  "Number.isSafeInteger",
  "Number.parseFloat",
  "Number.parseInt",
  "Object.assign",
  "Object.entries",
  "Object.fromEntries",
  "Object.getOwnPropertyDescriptor",
  "Object.getOwnPropertyDescriptors",
  "Object.is",
  "Object.keys",
  "Object.values",
  "Promise",
  "Promise.prototype.finally",
  "Reflect",
  "Set",
  "String.fromCodePoint",
  "String.prototype.@@iterator",
  "String.prototype.codePointAt",
  "String.prototype.endsWith",
  "String.prototype.includes",
  "String.prototype.padEnd",
  "String.prototype.padStart",
  "String.prototype.repeat",
  "String.prototype.startsWith",
  "String.prototype.trimEnd",
  "String.prototype.trimStart",
  "String.raw",
  "Symbol",
  "Symbol.asyncIterator",
  "URL",
  "URL.prototype.toJSON",
  "URLSearchParams",
  "WeakMap",
  "WeakSet",
  "es2015",
  "es2016",
  "es2017",
  "es2018",
  "es2019",
  "es5",
  "es6",
  "es7",
  "fetch",
];

/** `NEXT_POLYFILLED_FEATURES.contains(feature)` */
export function isNextPolyfilledFeature(feature: Bytes): boolean {
  "use inline";
  return !(searchBy(NEXT_POLYFILLED_FEATURES, it => orderOfTextAndBytes(it, feature)) instanceof ThrownUsize);
}

export function isInAppDir(filePath: Bytes): boolean {
  "use inline";
  return contains(filePath, letters("app/")) || contains(filePath, letters("app\\"));
}

export function isDocumentPage(filePath: Bytes): boolean {
  const parts = rsplitOnce(filePath, letters("pages"));
  const page = parts !== null ? parts[1] : filePath;
  return startsWithText(page, "/_document") || startsWithText(page, "\\_document");
}

/** Returns the first local name that the file imports from `next/script`, whichever export it is. */
export function getNextScriptImportLocalName(file: File): Name | null {
  let found: Name | null = null;
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Import && kind.value.spec().is("next/script")) {
      const import_ = kind.value;
      const named2 = import_.named().first(ImportSpec);
      const named = named2 !== null ? named2.local() : null;
      const namespace = import_.default() ?? import_.namespace() ?? named;
      const name = namespace !== null ? namespace.name : null;
      if (name !== null) {
        found = name;
        break;
      }
    }
  }
  return found;
}

/** `find_url_query_value("https://example.com/?foo=bar&baz=qux", "baz")` returns `qux`. */
export function findUrlQueryValue(url: Bytes, key: Bytes): Bytes | null {
  if (!startsWithText(url, "http://") && !startsWithText(url, "https://")) return null;
  const iterator = split(url, letters("?"));
  let query: Bytes | null = null;
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    query = next;
    break;
  }
  if (query === null) return null;
  const iterator2 = split(query, letters("&"));
  let bytes: Bytes | null = null;
  for (let pair = iterator2.iteratorNext(); pair !== null; pair = iterator2.iteratorNext()) {
    const parts = splitOnceChar(pair, ch("="));
    if (parts !== null && isSame(parts[0], key)) {
      bytes = parts[1];
      break;
    }
  }
  return bytes;
}
