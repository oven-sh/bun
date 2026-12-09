"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { isDeclarationFile } from "../../ast/index.ts";
import { nodeAncestors, nodeParent } from "../../ast/node.ts";
import { StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { FLAGS_AMBIENT, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `let` or `var` variables that are read but never assigned. */
export class NoUnassignedVars implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unassigned-vars", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls();
  }

  static new(given: Lasting<Json[]>): NoUnassignedVars {
    return new NoUnassignedVars();
  }

  onVarDecl(decl: VarDecl, cx: Pinned<Cx<NoUnassignedVars>>): void {
    if (decl.init() !== null || decl.varKind() === VarKind.Const) return;
    const name = decl.pat().asIdent();
    if (name === null) return;
    const parent = decl.parent();
    const isDeclarator = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Var;
    // Otherwise it's a `catch` parameter.
    if (!isDeclarator || isDeclared(decl)) return;
    const symbol = decl.pat().symbol();
    if (symbol === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // In oxc, a declaration's initializer isn't a write: `var a; var a = 1;`.
    let hasWrites = symbol.hasWrites();
    if (hasWrites) {
      let holds = !isOxlint;
      if (!holds) {
        const all = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        holds = all.some(x => {
          const it = new Reference(symbol.file, list[x]);
          return it.isWrite() && it.expr() !== null;
        });
      }
      hasWrites = holds;
    }
    if (!hasWrites && symbol.hasReads()) {
      // In oxc, the type `typeof a` doesn't read `a`, and JSX doesn't read `React`.
      if (isOxlint) {
        if (oxlintSkips(decl)) return;
        const all = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        const found = all.some(item => {
          const it = new Reference(symbol.file, list[item]);
          return it.isRead() && !it.isJsxPragma() && it.expr()?.isInTypeQuery() !== true;
        });
        if (!found) return;
      }
      // oxlint points at the name, without its type.
      const location = isOxlint ? decl.pat().span() : decl.span();
      cx.report(location, UNASSIGNED).data("name", name).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNASSIGNED: Message = Message.new("unassigned", "'{{name}}' is always 'undefined' because it's never assigned.");

/** True if the statement has the `declare` modifier, or is in a namespace that has it. */
function isDeclared(decl: VarDecl): boolean {
  // In a declaration file everything has the flag.
  if ((decl.flags() & FLAGS_AMBIENT) === 0) return false;
  if (!isDeclarationFile(decl.file)) return true;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.VarDecl, value: decl }));
  let found: boolean = false;
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Stmt) {
      const stmt = ancestor.value;
      const tag = stmt.tag();
      if ((tag === StmtTag.Var || tag === StmtTag.Module) && (stmt.flags() & FLAGS_AMBIENT) !== 0) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** oxlint doesn't report a variable declared in a loop's head, or anywhere in a namespace. */
function oxlintSkips(decl: VarDecl): boolean {
  const node = nodeParent(decl.parent());
  if (node.kind === NodeKind.Stmt && node.value.isLoop()) return true;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.VarDecl, value: decl }));
  let found: boolean = false;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.kind === NodeKind.Stmt && it.value.tag() === StmtTag.Module) {
      found = true;
      break;
    }
  }
  return found;
}
