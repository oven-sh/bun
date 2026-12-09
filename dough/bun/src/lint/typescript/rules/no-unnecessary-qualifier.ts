"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { ImportEqualsTargetKind } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type EntityName, TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { typesGetSymbolInScope, typesTsNode } from "../../types/index.ts";
import { nameOfTsNode } from "../../types/locate.ts";
import { TsNode } from "../../types/node.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { query } from "../../../model/lint/ast.ts";
import { SYMBOL_FLAGS_ALIAS, type SymbolFlags } from "../../../sema/check/services/vocabulary.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary namespace qualifiers. */
export class NoUnnecessaryQualifier implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-qualifier", Kind.Suggestion).withFixable(Fixable.Code).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot]).withTypes([TypeTag.Ref, TypeTag.Import]).withStmts([StmtTag.ImportEquals]);
  }

  static report(cx: Pinned<Cx<NoUnnecessaryQualifier, Pinned<Vec<Span>>>>, qualifier: Span, name: Span): void {
    const gone = pinned(
      cx
        .report(qualifier, UNNECESSARY_QUALIFIER)
        .data("name", slice(cx.base.file, name))
        .fix(fixer => pinned(fixerRemove(fixer, Span.new(qualifier.start, name.start)))),
    );
    gone.drop();
  }

  /**
   * `A.B.c`, as an expression or after `typeof` in a type. Qualifiers inside a reported qualifier aren't checked, so
   * they're all checked starting from the outermost.
   */
  checkMember(node: Expr, cx: Pinned<Cx<NoUnnecessaryQualifier, Pinned<Vec<Span>>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const obj = kind.obj;
    if (!isInDeclaration(cx.state.all(), node.span().start)) return;
    const parent = node.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Dot && kind.obj.eq2(node) && !node.isChainRoot()) return;
    }
    if (!isEntityNameExpression(obj) || (node.isJsxTagName() && !cx.base.file.language.isOxlint)) return;
    const namespaces = pinned(namespacesInScope({ kind: NodeKind.Expr, value: node }, cx.base.file.language.isOxlint));
    if (namespaces.length === 0) return;
    const types = cx.base.file;
    for (;;) {
      const kind = node.kind();
      if (kind.kind !== ExprKindTag.Dot) break;
      const { obj, name } = kind;
      const qualifier = obj.tsNode();
      const nameText = slice(cx.base.file, name.span());
      if (qualifierIsUnnecessary(types, qualifier, nameOfTsNode(node), nameText, namespaces)) {
        NoUnnecessaryQualifier.report(cx, obj.span(), name.span());
        return;
      }
      node = obj;
    }
  }

  /** `owner` is the node `name` is part of. */
  static checkEntityName(cx: Pinned<Cx<NoUnnecessaryQualifier, Pinned<Vec<Span>>>>, owner: Node, name: EntityName): void {
    const first = name.first();
    if (!(first !== null && name.len() > 1)) return;
    if (!isInDeclaration(cx.state.all(), first.start)) return;
    const namespaces = pinned(namespacesInScope(owner, cx.base.file.language.isOxlint));
    if (namespaces.length === 0) return;
    const types = cx.base.file;
    const end = name.len();
    for (let i = end - 1; i >= 1; i--) {
      const left = name.get(i - 1);
      const right = name.get(i);
      if (!(left !== null && right !== null)) return;
      const qualifier = typesTsNode(types, left);
      const rightText = slice(cx.base.file, right.span());
      if (qualifierIsUnnecessary(types, qualifier, typesTsNode(types, right), rightText, namespaces)) {
        NoUnnecessaryQualifier.report(cx, first.span().to(left.span()), right.span());
        return;
      }
    }
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryQualifier {
    return new NoUnnecessaryQualifier();
  }

  start(file: File): Pinned<Vec<Span>> | null {
    const all = file.stmtsOf(StmtTag.Module);
    const stmtsOf = file.stmtsOf(StmtTag.Enum);
    const declarations = pinned(new Vec<Span>());
    for (const item of all) declarations.push(Stmt.fromRaw(file, item).span());
    for (const item of stmtsOf) declarations.push(Stmt.fromRaw(file, item).span());
    if (declarations.length === 0) return null;
    sortSliceUnstableByKey(declarations.all(), (it: Span): [u32, u32] => [it.start, it.end], u32AndReverseU32CmpOrd2);
    let end: u32 = 0;
    declarations.retain(it => {
      const isOutermost = it.start >= end;
      end = Math.max(end, it.end);
      return isOutermost;
    });
    return declarations;
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnnecessaryQualifier, Pinned<Vec<Span>>>>): void {
    this.checkMember(node, cx);
  }

  onTy(node: TypeNode, cx: Pinned<Cx<NoUnnecessaryQualifier, Pinned<Vec<Span>>>>): void {
    "use inline";
    const kind = node.kind();
    if (kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Import) {
      NoUnnecessaryQualifier.checkEntityName(cx, { kind: NodeKind.Type, value: node }, kind.name);
    }
  }

  onStmt(node: Stmt, cx: Pinned<Cx<NoUnnecessaryQualifier, Pinned<Vec<Span>>>>): void {
    const kind = node.kind();
    if (kind.kind === StmtKindTag.ImportEquals) {
      const import_ = kind.value;
      const target = import_.target();
      if (target.kind === ImportEqualsTargetKind.Entity) {
        const name = target.value;
        NoUnnecessaryQualifier.checkEntityName(cx, { kind: NodeKind.Stmt, value: node }, name);
      }
    }
  }
}

const UNNECESSARY_QUALIFIER: Message = Message.new("unnecessaryQualifier", "Qualifier is unnecessary since '{{ name }}' is in scope.");

/** True if `at` is in one of `declarations`, which don't overlap and are in source order. */
function isInDeclaration(declarations: Lasting<Span[]>, at: u32): boolean {
  const after = partitionPoint(declarations, 0, declarations.length, it => it.start <= at);
  let span: Span | null;
  if (after >= 1) {
    const at = after - 1;
    span = at < declarations.length ? declarations[at] : null;
  } else {
    span = null;
  }
  return span !== null && at < span.end;
}

/**
 * Returns the declarations of the namespaces and enums that contain `node`.
 *
 * `namespace A.B.C {}` is three declarations for TypeScript and one for ESLint. Here it yields the declaration of `A`,
 * and if it's exported also the one of `C`, because typescript-estree maps the `TSModuleDeclaration` to the former and
 * the `ExportNamedDeclaration` to the latter. tsgolint only has the one of `C`, exported or not: the `ModuleBlock`'s
 * parent.
 */
function namespacesInScope(node: Node, isOxlint: boolean): Vec<TsNode> {
  const namespaces = pinned(new Vec<TsNode>(64));
  const iterator = pinned(nodeAncestors(node));
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind !== NodeKind.Stmt) continue;
    const statement = ancestor.value;
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Enum: {
        const declaration = kind.value;
        namespaces.push(declaration.tsNode());
        break;
      }
      case StmtKindTag.Module: {
        const declaration = kind.value;
        if (isOxlint) {
          namespaces.push(declaration.innermost().tsNode());
          break;
        }
        const declaration2 = kind.value;
        namespaces.push(declaration2.tsNode());
        if (statement.isExported()) namespaces.push(declaration2.innermost().tsNode());
        break;
      }
    }
  }
  return namespaces.moved();
}

function symbolIsNamespaceInScope(symbol: TsSymbol, namespaces: Pinned<Vec<TsNode>>): boolean {
  for (let i = 0; i < 8; i++) {
    const file = symbol.file;
    const declarations = query(file, q => q.declarations(symbol.id));
    if (
      declarations.some(x => {
        const x2 = TsNode.of(file, x);
        return namespaces.all().some(other => other.eq(x2));
      })
    ) {
      return true;
    }
    if (!symbol.hasFlags(SYMBOL_FLAGS_ALIAS)) return false;
    symbol = symbol.getAliasedSymbol();
  }
  return false;
}

/** `checker.getSymbolsInScope(node, flags).find(it => it.name === name)`. `name` is the name as written. */
function getSymbolInScope(types: File, node: TsNode, flags: SymbolFlags, name: Bytes): TsSymbol | null {
  return typesGetSymbolInScope(types, node, flags, name);
}

function symbolsAreEqual(accessed: TsSymbol, inScope: TsSymbol): boolean {
  "use inline";
  return accessed.eq(inScope.getExportSymbol().getMergedSymbol());
}

/**
 * `qualifier` and `name` are the two sides of the last dot in `A.B.name`. For the checker the `B` represents all of
 * `A.B`.
 */
function qualifierIsUnnecessary(types: File, qualifier: TsNode, name: TsNode, nameText: Bytes, namespaces: Pinned<Vec<TsNode>>): boolean {
  const symbolAtLocation = qualifier.getSymbolAtLocation();
  if (!(symbolAtLocation !== null && symbolIsNamespaceInScope(symbolAtLocation, namespaces))) return false;
  const accessedSymbol = name.getSymbolAtLocation();
  if (accessedSymbol === null) return false;
  // If the symbol in scope is different, the qualifier is necessary.
  const inScope = getSymbolInScope(types, qualifier, accessedSymbol.flags(), nameText);
  return inScope !== null && symbolsAreEqual(accessedSymbol, inScope);
}

/** An `Identifier`, or a non-computed `MemberExpression` on one. */
function isEntityNameExpression(node: Expr): boolean {
  for (;;) {
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Ident) return true;
    if (kind.kind === ExprKindTag.Dot && !node.isChainRoot()) {
      // ESLint has a `ChainExpression` around the object of `(a?.b).c`.
      node = kind.obj;
    } else {
      return false;
    }
  }
}
