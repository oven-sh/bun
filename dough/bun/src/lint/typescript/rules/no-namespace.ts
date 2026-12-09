"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { endsWithText } from "../../../../rust/bytes.ts";
import { ModuleNameKind } from "../../ast/decl.ts";
import { endOfTokenBefore, slice } from "../../ast/index.ts";
import { nodeAncestors, nodeAsStmt } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isDefinitionFile } from "../../utils/ts-utils/misc.ts";
import { FLAGS_AMBIENT } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow TypeScript namespaces. */
export class NoNamespace implements Value {
  constructor(
    readonly allowDeclarations: boolean,
    readonly allowDefinitionFiles: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-namespace", Kind.Suggestion).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Module]);
  }

  static new(options: Lasting<Json[]>): NoNamespace {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoNamespace(objectBoolOr(options2, "allowDeclarations", false), objectBoolOr(options2, "allowDefinitionFiles", true));
  }

  start(file: File): true | null {
    "use inline";
    if (this.allowDefinitionFiles && isDefinitionFile(file.path)) return null;
    return true;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoNamespace>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Module) return;
    const module = kind.value;
    const moduleName = module.getName();
    if (moduleName.kind !== ModuleNameKind.Ident) return;
    const name = moduleName.value;
    if (this.allowDeclarations && isDeclaration(stmt)) return;
    // oxlint points at the keyword, which comes right before the name.
    const end = endOfTokenBefore(cx.base.file, name.span().start);
    const keyword = endsWithText(slice(cx.base.file, Span.new(0, end)), "namespace") ? "namespace" : "module";
    const reportSpan = cx.base.file.language.isOxlint ? Span.new(Math.max(end - (keyword.length >>> 0), 0), end) : stmt.spanWithoutExport();
    cx.report(reportSpan, MODULE_SYNTAX_IS_PREFERRED).drop();
  }
}

const MODULE_SYNTAX_IS_PREFERRED: Message = Message.new("moduleSyntaxIsPreferred", "ES2015 module syntax is preferred over namespaces.");

/** True if it has the `declare` modifier, or is inside a namespace, a module or a `global` that does. */
function isDeclaration(stmt: Stmt): boolean {
  if (stmt.tag() === StmtTag.Module && (stmt.flags() & FLAGS_AMBIENT) !== 0) return true;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: stmt }));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const it = nodeAsStmt(next);
    if (it === null) continue;
    if (it.tag() === StmtTag.Module && (it.flags() & FLAGS_AMBIENT) !== 0) {
      found = true;
      break;
    }
  }
  return found;
}
