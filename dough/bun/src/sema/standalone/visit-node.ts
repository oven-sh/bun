"use on demand";
"use among threads";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, roomy, rotate, vecOf } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { DeclKind, type ScopeId } from "../bind/index.ts";
import {
  enclosingScopeOfDeclaration,
  enclosingScopeOfExpr,
  enclosingScopeOfMember,
  enclosingScopeOfPat,
  enclosingScopeOfProperty,
  orFileScope,
} from "../check/enclosing-declaration.ts";
import type { Checker } from "../check/flow.ts";
import { checkerBound, checkerHir } from "../check/index.ts";
import { type VisitedKind, VisitedKindTag, symbolsOfDeclarations, visitedKind } from "../check/services/visited.ts";
import { endOfNode, endOfTokenBefore, skipTriviaFrom } from "../check/spans.ts";
import { type TypeNodeId, fileInIsInJsdoc, patIdIsSome } from "../hir.ts";
import { Kind, NODE_FILE, type Node } from "../node.ts";
import type { FileId } from "../program.ts";

/** A node that `visitNode` accepts. */
export class VisitedNode implements Value {
  constructor(
    /** `SkipTrivia(text, node.Pos())` */
    readonly start: u32,
    /** `node.End()` */
    readonly end: u32,
    readonly node: Node,
    readonly kind: VisitedKind,
  ) {}
}

/** `typeWriterWalker.visitNode` over `forEachASTNode`. */
export function visitedNodes(self: Checker, file: FileId): Vec<VisitedNode> {
  const hir = checkerHir(self, file);
  const symbols = pinned(symbolsOfDeclarations(self, file));
  const nodes = pinned(roomy<VisitedNode>(hir.exprs.length * 2));
  const work = pinned(vecOf<u32>([NODE_FILE]));
  const children = pinned(new Vec<u32>());
  while (work.length > 0) {
    const node = work.pop();
    const start = hir.start(node);
    // Nodes reparsed from a JSDoc comment are skipped, and a comment isn't a child of a node.
    if (node !== NODE_FILE && fileInIsInJsdoc(hir, start)) continue;
    if (hir.isExpressionNode(node) || hir.withKind(node) === Kind.Identifier || hir.isDeclarationName(node)) {
      const kind = visitedKind(self, file, node, decl => symbols.get(decl));
      if (kind !== null) {
        if (!hir.isMissing(node)) {
          // `GetSourceTextOfNodeFromSourceFile`: a node that starts with a missing
          // identifier starts at the next token.
          const start2 = hir.hasParseDiagnostics ? skipTriviaFrom(self, file, start) : start;
          const end = endOfNode(self, file, node);
          if (start2 < end) nodes.push(new VisitedNode(start2, end, node, kind));
        } else if (hir.hasParseDiagnostics || hir.withKind(hir.parent(node)) === Kind.ThrowStatement) {
          // `createMissingNode` makes a node without text at the end of the previous token. The
          // harness puts it on the next token's line (`SkipTrivia`). Only `parseThrowStatement`
          // doesn't report an error for its missing identifier.
          const start2 = skipTriviaFrom(self, file, endOfTokenBefore(self, file, start));
          nodes.push(new VisitedNode(start2, /* end */ start2, node, kind));
        }
      }
    }
    hir.forEachChild(node, child => {
      children.push(child);
      return false;
    });
    const all = children.drainFrom(0);
    for (let i = all.length - 1; i >= 0; i--) work.push(all[i]);
  }
  // The HIR turns a stray decorator into a statement before the one that contains it
  // (`noteStrayDecorators`). TypeScript's tree keeps it in place.
  const list = hir.strayDecorators;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  for (const [start, end] of all) {
    const visitedNodes2 = nodes.all();
    const first = positionFrom(0, visitedNodes2.length, i => {
      const it = visitedNodes2[i];
      return start <= it.start && it.end <= end;
    });
    if (first === null) continue;
    let count = 0;
    for (let i = first; i < nodes.length; i++) {
      const it = nodes.room[i];
      if (!(start <= it.start && it.end <= end)) break;
      count++;
    }
    const from = first + count;
    let count2 = 0;
    for (let i = from; i < nodes.length; i++) {
      const it = nodes.room[i];
      if (it.start >= start) break;
      count2++;
    }
    const to = first + count + count2;
    rotate(nodes.room, first, to, count);
  }
  return nodes.moved();
}

/**
 * Returns `node.Parent` as a scope. Names are resolved from it when a type or a symbol is
 * printed for the node.
 */
export function enclosingScopeOfVisitedNode(self: Checker, file: FileId, kind: VisitedKind): ScopeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let node: TypeNodeId;
  switch (kind.kind) {
    case VisitedKindTag.Expression:
      return enclosingScopeOfExpr(self, file, kind.value);
    case VisitedKindTag.Parenthesized:
      return enclosingScopeOfExpr(self, file, kind.first);
    case VisitedKindTag.AccessName:
      return enclosingScopeOfExpr(self, file, kind.value);
    case VisitedKindTag.ModuleSpecifier:
      return enclosingScopeOfExpr(self, file, kind.value);
    case VisitedKindTag.ImportDeferName:
      return enclosingScopeOfExpr(self, file, kind.value);
    case VisitedKindTag.ConstOfAsConst:
      return enclosingScopeOfExpr(self, file, kind.value);
    case VisitedKindTag.JsxIntrinsicTagName:
      return enclosingScopeOfExpr(self, file, kind.first);
    case VisitedKindTag.DeclarationName: {
      const decl = kind.first;
      return enclosingScopeOfDeclaration(self, file, decl);
    }
    case VisitedKindTag.SpecifierPropertyName: {
      const decl = kind.first;
      return enclosingScopeOfDeclaration(self, file, decl);
    }
    case VisitedKindTag.BindingName: {
      const pat = kind.value;
      return enclosingScopeOfPat(self, file, pat);
    }
    case VisitedKindTag.LiteralInBindingPropertyName: {
      const p = kind.value;
      if (patIdIsSome(hir.patProps[p].value)) return enclosingScopeOfPat(self, file, hir.patProps[p].value);
      return 0;
    }
    case VisitedKindTag.BindingPropertyName: {
      const p = kind.value;
      if (patIdIsSome(hir.patProps[p].value)) return enclosingScopeOfPat(self, file, hir.patProps[p].value);
      return 0;
    }
    case VisitedKindTag.ThisParameter:
      return enclosingScopeOfDeclaration(self, file, { kind: DeclKind.Fn, value: kind.value });
    case VisitedKindTag.LiteralInEnumMemberName:
      return enclosingScopeOfDeclaration(self, file, { kind: DeclKind.EnumMember, value: kind.value });
    case VisitedKindTag.LiteralInMemberName:
      return enclosingScopeOfMember(self, file, kind.value);
    case VisitedKindTag.MemberName:
      return enclosingScopeOfMember(self, file, kind.value);
    case VisitedKindTag.LiteralInPropertyName:
      return enclosingScopeOfProperty(self, file, kind.value);
    case VisitedKindTag.PropertyName:
      return enclosingScopeOfProperty(self, file, kind.value);
    case VisitedKindTag.ImportAttributeName:
      return enclosingScopeOfProperty(self, file, kind.value);
    case VisitedKindTag.LiteralType:
      node = kind.value;
      break;
    case VisitedKindTag.LiteralTypeOperand:
      node = kind.value;
      break;
    case VisitedKindTag.TypeReferenceName:
      node = kind.first;
      break;
    case VisitedKindTag.HeritageClauseName:
      node = kind.first;
      break;
    case VisitedKindTag.HeritageClausePropertyAccess:
      node = kind.first;
      break;
    case VisitedKindTag.ImportTypeQualifierName:
      node = kind.first;
      break;
    case VisitedKindTag.TypePredicateParameter:
      node = kind.value;
      break;
    case VisitedKindTag.ImportEqualsName: {
      const import_ = kind.first;
      return enclosingScopeOfDeclaration(self, file, { kind: DeclKind.ImportEquals, value: import_ });
    }
    case VisitedKindTag.Label:
      return orFileScope(bound.scopeOfStmt(kind.value));
    case VisitedKindTag.JsxNamespacedNamePart:
      return 0;
  }
  return orFileScope(bound.typeScope[node]);
}
