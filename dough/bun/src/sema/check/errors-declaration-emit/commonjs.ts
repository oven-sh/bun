"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Statement, StatementKind } from "../../../ahead.ts";
import { sortedKeyIndex } from "../../../bun-core/comptime-string-map.ts";
import { quoted } from "../print.ts";

/** The result of `getNameExpressionPreferringIdentifier`. */
export class ExportName implements Value {
  constructor(
    /** `name.Text()` */
    readonly text: Pinned<Buf>,
    readonly isIdentifier: boolean,
  ) {}

  /** The name as the printer emits it. */
  printedName(): Buf {
    if (this.isIdentifier) return this.text.clone();
    return quoted(this.text.bytes(), ch('"'), false);
  }

  /** `export { local as name };` */
  exportOf(local: Bytes): Statement {
    "use inline";
    const buffer = pinned(this.printedName());
    const text = pinned(concat(letters("export { "), local, letters(" as "), buffer.bytes(), letters(" };")));
    return Statement.new(StatementKind.ExportDeclaration, text);
  }
}

const SORTED_BUCKETS_KEYWORDS: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [12, 6],
  [39, 15],
  [79, 25],
  [159, 41],
  [261, 58],
  [331, 68],
  [387, 75],
  [450, 82],
  [470, 84],
  [481, 85],
];

const SORTED_KEYS_KEYWORDS: Bytes = bytesOf(
  "asdoifinisofanyforgetletnewoutsettryvarcaseelseenumfromnullthistruetypevoidwithasyncawaitbreakcatchclassconstdeferfalseinferkeyofneversuperthrowusingwhileyieldassertbigintdeleteexportglobalimportmodulenumberobjectpublicreturnstaticstringswitchsymboltypeofuniqueassertsbooleandeclaredefaultextendsfinallypackageprivaterequireunknownabstractaccessorcontinuedebuggerfunctionoverridereadonlyimmediateinterfaceintrinsicnamespaceprotectedsatisfiesundefinedimplementsinstanceofconstructor",
);

const SORTED_ORDER_KEYWORDS: Lasting<u16[]> = [
  3, 20, 31, 35, 40, 84, 2, 27, 30, 42, 46, 55, 61, 70, 77, 9, 21, 22, 28, 47, 67, 69, 71, 78, 80, 82, 83, 8, 10, 11, 13, 18, 25, 36, 41,
  45, 64, 68, 76, 79, 81, 5, 6, 19, 23, 58, 34, 43, 48, 49, 53, 59, 62, 63, 65, 66, 72, 74, 4, 7, 16, 17, 24, 26, 50, 51, 57, 75, 0, 1, 12,
  15, 29, 54, 56, 32, 38, 39, 44, 52, 60, 73, 33, 37, 14,
];

export function keywordsContains(key: Bytes): boolean {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_KEYWORDS, SORTED_BUCKETS_KEYWORDS, SORTED_ORDER_KEYWORDS) !== 0xffffffff;
}
