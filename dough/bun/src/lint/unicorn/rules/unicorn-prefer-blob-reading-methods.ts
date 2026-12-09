"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { ExprExpr as Expr } from "../../../ahead.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { Chain } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string] = ["readAsText", "readAsArrayBuffer"];
const START_TABLE_4: Lasting<string[]> = [METHODS[0], METHODS[1]];

/**
 * Recommends using `Blob#text()` and `Blob#arrayBuffer()` over `FileReader#readAsText()` and
 * `FileReader#readAsArrayBuffer()`.
 */
export class PreferBlobReadingMethods implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-blob-reading-methods", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["readAsText", "readAsArrayBuffer"]);
  }

  static new(given: Lasting<Json[]>): PreferBlobReadingMethods {
    return new PreferBlobReadingMethods();
  }

  start(file: File): [Name, Name] | null {
    return START_TABLE_4.some(x => findName(file, x) !== null) ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1])] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferBlobReadingMethods, [Name, Name]>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const callee = callExpr.callee();
    const dot = callee.asDot();
    if (dot === null) return;
    const dotName = dot[1].name;
    const expr2 = dotName.eq2(cx.state[0]) || dotName.eq2(cx.state[1]) ? dot : null;
    if (expr2 === null) return;
    const [, name, chain] = expr2;
    if (callExpr.args().getLen(Expr) !== 1 || callExpr.isOptional()) return;
    const bytes = name.bytes();
    let goodMethod: string;
    if (isText(bytes, "readAsText")) goodMethod = "text";
    else if (isText(bytes, "readAsArrayBuffer")) goodMethod = "arrayBuffer";
    else return;
    if (chain !== Chain.Start && !callee.isParenthesized()) {
      cx.report(name, PREFER_BLOB_READING_METHODS).data("good_method", goodMethod).data("bad_method", name).drop();
    }
  }
}

const PREFER_BLOB_READING_METHODS: Message = Message.new("", "Prefer `Blob#{{good_method}}()` over `FileReader#{{bad_method}}(blob)`.");
