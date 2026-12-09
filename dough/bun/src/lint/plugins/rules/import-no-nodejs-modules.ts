"use on demand";
"use among threads";
import { type Bytes, bytesNear, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import { ImportEqualsTargetKind } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { staticString } from "../../oxlint/ast-util.ts";
import { commonJsRequire } from "../../oxlint/import.ts";
import { ImportType, ImportTypes } from "../import-type.ts";
import { staticRequire } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { isBuiltinModule } from "../../utils/node.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid Node.js builtin modules. */
export class NoNodejsModules implements Value {
  constructor(readonly allow: Pinned<HashSet<Bytes, typeof OfBytes2>>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-nodejs-modules", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withStmts([StmtTag.Import, StmtTag.ImportEquals, StmtTag.ExportNamed, StmtTag.ExportStar])
      .withExprs([ExprTag.ImportCall, ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoNodejsModules {
    const all = objectStrings(optionsObject(options, 0), "allow").all();
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes2>(OfBytes2));
    for (const item of all) {
      const value = bytesNear(item);
      set.insert(value);
    }
    return new NoNodejsModules(set);
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]).withExprs([ExprTag.ImportCall]);
    // oxlint also checks `import a = require("a")`.
    if (file.language.isOxlint) on = on.withStmts([StmtTag.ImportEquals]);
    if (mentionsBit(file, REQUIRE_BIT)) on = on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(file: File): State | null {
    "use inline";
    if (file.language.isOxlint) return new State(null);
    const types = ImportTypes.of(file);
    if (types === null) return null;
    return new State(types);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoNodejsModules, State>>): void {
    const kind = stmt.kind();
    let moduleName: Name | null;
    switch (kind.kind) {
      case StmtKindTag.Import:
        moduleName = kind.value.spec();
        break;
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Require) {
          const targetModuleName = target.value;
          moduleName = targetModuleName;
        } else {
          moduleName = null;
        }
        break;
      }
      case StmtKindTag.ExportNamed:
        moduleName = kind.value.spec();
        break;
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        moduleName = spec;
        break;
      }
      default:
        moduleName = null;
    }
    if (moduleName !== null) {
      const isImportEquals = stmt.tag() === StmtTag.ImportEquals;
      const node = isImportEquals ? stmt.spanWithoutExport() : stmt.span();
      this.check(moduleName, node, isImportEquals, cx);
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNodejsModules, State>>): void {
    const isOxlint = cx.state.types === null;
    const kind = e.kind();
    let moduleName: Name | null;
    switch (kind.kind) {
      case ExprKindTag.ImportCall: {
        const args = kind.args;
        if (isOxlint) {
          // oxlint also accepts a template literal, and rejects anything parenthesized.
          const argsExpr = args.first(Expr);
          const expr2 = argsExpr !== null && !argsExpr.isParenthesized() ? argsExpr : null;
          moduleName = expr2 !== null ? staticString(expr2) : null;
          break;
        }
        const expr2 = kind.args.first(Expr);
        moduleName = expr2 !== null ? expr2.asString() : null;
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        if (isOxlint) {
          // oxlint skips `require?.("a")` and anything parenthesized.
          const callCommonJsRequire = commonJsRequire(call);
          const expr2 = callCommonJsRequire !== null && !call.isOptional() ? callCommonJsRequire : null;
          moduleName = expr2 !== null ? expr2.asString() : null;
          break;
        }
        const call2 = kind.value;
        const require = staticRequire(call2);
        moduleName = require !== null ? require.asString() : null;
        break;
      }
      default:
        moduleName = null;
    }
    if (moduleName !== null) this.check(moduleName, e.span(), e.tag() === ExprTag.Call, cx);
  }

  /** upstream's `reportIfMissing` */
  check(moduleName: Name, node: Span, isRequire: boolean, cx: Pinned<Cx<NoNodejsModules, State>>): void {
    const name = moduleName.bytes();
    if (this.allow.has(name)) return;
    const types = cx.state.types;
    if (types === null && (startsWithText(name, "node:") || isBuiltinModule(name))) {
      cx.report(node, OXLINT).data("module_name", moduleName).drop();
      return;
    }
    if (types !== null && types.ofName(name, isRequire) === ImportType.Builtin) {
      cx.report(node, NO_NODEJS_MODULES).data("name", moduleName).drop();
    }
  }
}

const NO_NODEJS_MODULES: Message = Message.new("", 'Do not import Node.js builtin module "{{name}}"');

const OXLINT: Message = Message.new("", "Do not import Node.js builtin module `{{module_name}}`");

export class State implements Value {
  constructor(
    /** `null` for oxlint, which only checks the name. */
    readonly types: Pinned<ImportTypes> | null,
  ) {}
}
