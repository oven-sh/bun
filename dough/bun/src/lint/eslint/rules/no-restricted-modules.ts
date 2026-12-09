"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { ignoreRules } from "./no-restricted-imports.ts";
import type { IgnoreRules } from "../../ignore.ts";
import { objectArray, objectHas, objectOf, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, JsonKind } from "../../../sema/json.ts";

/** Disallow specified modules when loaded by `require`. */
export class NoRestrictedModules implements Value {
  constructor(
    /** Each path with its custom message. If two have the same name, the last one wins. */
    readonly paths: Pinned<Vec<[Pinned<Buf>, Pinned<Buf> | null]>>,
    readonly patterns: Pinned<IgnoreRules> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-restricted-modules", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoRestrictedModules {
    const first = optionsObject(options, 0);
    let paths: Lasting<Json[]>;
    let patterns: Pinned<Vec<string>>;
    if (objectHas(first, "paths") || objectHas(first, "patterns")) {
      paths = objectArray(first, "paths");
      patterns = objectStrings(first, "patterns");
    } else {
      paths = options;
      patterns = new Vec<string>();
    }
    const all = pinned(new Vec<[Pinned<Buf>, Pinned<Buf> | null]>());
    for (const path of paths) {
      const f = (path: Json): [Pinned<Buf>, Pinned<Buf> | null] | null => {
        if (path.kind === JsonKind.String) {
          const name = path.value;
          return [name.clone(), null];
        }
        const path2 = objectOf(path);
        const str2 = objectStr(path2, "message");
        const message = str2 !== null && str2 !== "" ? str2 : null;
        const str3 = objectStr(path2, "name");
        if (str3 === null) return null;
        return [Buf.ofText(str3), message !== null ? Buf.ofText(message) : null];
      };
      const buf = f(path);
      if (buf === null) continue;
      all.push(buf);
    }
    return new NoRestrictedModules(all, patterns.length !== 0 ? ignoreRules(patterns.all(), true) : null);
  }

  start(given: File): true | null {
    "use inline";
    return this.paths.length !== 0 || this.patterns !== null ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoRestrictedModules>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    if (!call.callee().isIdent("require")) return;
    const args = call.args().first(Expr);
    const exprKind = args !== null ? args.kind() : null;
    const name =
      exprKind !== null && exprKind.kind === ExprKindTag.String
        ? exprKind.value
        : exprKind !== null && exprKind.kind === ExprKindTag.Template
          ? exprKind.value.asStatic()
          : null;
    const name2 = name !== null ? trimJsWhitespace(name.bytes()) : null;
    if (!(name2 !== null && name2.length !== 0)) return;
    const all = this.paths.all();
    let found: [Pinned<Buf>, Pinned<Buf> | null] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item[0].bytes(), name2)) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      const message = found[1];
      if (message !== null) cx.report(e, CUSTOM_MESSAGE).data("name", name2).data<Pinned<Buf>>("customMessage", message.clone()).drop();
      else cx.report(e, DEFAULT_MESSAGE).data("name", name2).drop();
    }
    const patterns = this.patterns;
    if (patterns !== null && patterns.ignores(name2)) cx.report(e, PATTERN_MESSAGE).data("name", name2).drop();
  }
}

const DEFAULT_MESSAGE: Message = Message.new("defaultMessage", "'{{name}}' module is restricted from being used.");
const CUSTOM_MESSAGE: Message = Message.new("customMessage", "'{{name}}' module is restricted from being used. {{customMessage}}");
const PATTERN_MESSAGE: Message = Message.new("patternMessage", "'{{name}}' module is restricted from being used by a pattern.");
