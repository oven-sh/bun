"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { classSym } from "../../ahead.ts";
import { Held } from "../../model/held.ts";
import { atomIsNone } from "../atom.ts";
import { type Decl, DeclKind, ModuleInstanceState } from "../bind/index.ts";
import { type VisitedNode, enclosingScopeOfVisitedNode, visitedNodes } from "./visit-node.ts";
import { Enclosing } from "../check/enclosing-declaration.ts";
import type { Checker } from "../check/flow.ts";
import { checkerBound, checkerHir, intern } from "../check/index.ts";
import { jsxIntrinsicTagName } from "../check/jsx.ts";
import { typeToStringForBaselineWith } from "../check/print.ts";
import { getTypeOfVisitedNode } from "../check/services/type-at-location.ts";
import { type VisitedKind, VisitedKindTag } from "../check/services/visited.ts";
import { baseTypes, typeWithThisArgument } from "../check/shape.ts";
import {
  type ExprId,
  ExprKindTag,
  ImportEqualsTargetKind,
  ModuleNameKind,
  ResolutionMode,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  VAR_DECL_ID_NONE,
  fileInIsInJsdoc,
  fileInIsInWith,
  nonNullEndsIn,
  typeNodeIdIsSome,
} from "../hir.ts";
import { text as semaMessagesText } from "../messages.ts";
import { Kind, NODE_FILE, type Node, NodeDataKind, Part, nodePart_205, nodeRow } from "../node.ts";
import type { FileId } from "../program.ts";
import { TYPE_ID_ERROR, TypeDataKind, type TypeId, typeIdIsAny } from "../types.ts";
import { listDeref } from "../util.ts";

/** `typeWriterResult` */
export class TypeAtLocation implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly typeText: string,
  ) {}
}

/** State carried from node to node during a file's type walk. */
class TypeWalk implements Value {
  constructor(
    /**
     * The last type printed for each expression, and its text. The parentheses around an
     * expression and a property access's name reuse it.
     */
    readonly textOfExpr: Inline<Pinned<Vec<[TypeId, string] | null>>>,
  ) {}
}

/** `typeWriterWalker.getTypes`. The file must have been checked, as in the harness. */
export function typesAtLocations(self: Checker, file: FileId): Vec<TypeAtLocation> {
  if (isFlowAnalysisLeftDisabled(self, file)) self.disableFlowAnalysis(file);
  const hir = checkerHir(self, file);
  const walk = pinned(new TypeWalk(vecOf(filled<[u32, string] | null>(hir.exprs.length, null))));
  const nodes = pinned(visitedNodes(self, file));
  const results = pinned(roomy<TypeAtLocation>(nodes.length));
  for (const node of nodes.all()) writeTypeOfVisitedNode(self, file, node, walk, results);
  self.recheckedExprs.clear();
  self.recheckedMembers.clear();
  return results.moved();
}

/** `writeTypeOrSymbol`, in the walk for types. */
function writeTypeOfVisitedNode(
  self: Checker,
  file: FileId,
  node: VisitedNode,
  walk: Pinned<TypeWalk>,
  results: Pinned<Vec<TypeAtLocation>>,
): void {
  if (isOmittedFromTypes(self, file, node.kind)) return;
  const ty = getTypeOfWrittenNode(self, file, node);
  const typeText =
    ty === TYPE_ID_ERROR && isErrorTypePrintedAsAny(self, file, node.node) ? "any" : typeTextOfVisitedNode(self, file, node, ty, walk);
  // The other `NonNullExpression`s in a run of `!` have the same type. They're listed outermost first.
  const kind = node.kind;
  const inside: Lasting<[ExprId, u32][]> = kind.kind === VisitedKindTag.Expression ? nonNullEndsIn(checkerHir(self, file), kind.value) : [];
  const all: Lasting<u32[]> = [node.end];
  for (const item of all) results.push(new TypeAtLocation(node.start, item, typeText));
  for (let i = inside.length - 1; i >= 0; i--) results.push(new TypeAtLocation(node.start, inside[i][1], typeText));
}

function typeTextOfVisitedNode(self: Checker, file: FileId, given: VisitedNode, ty: TypeId, walk: Pinned<TypeWalk>): string {
  const { node, kind } = given;
  let repeated: usize | null;
  if (kind.kind === VisitedKindTag.Expression || kind.kind === VisitedKindTag.Parenthesized || kind.kind === VisitedKindTag.AccessName) {
    const e =
      kind.kind === VisitedKindTag.Expression
        ? kind.value
        : kind.kind === VisitedKindTag.Parenthesized
          ? kind.first
          : kind.kind === VisitedKindTag.AccessName
            ? kind.value
            : unreachable();
    repeated = e;
  } else {
    repeated = null;
  }
  if (repeated !== null) {
    const item = walk.textOfExpr.room[repeated];
    if (item !== null) {
      const [printedType, text] = item;
      if (printedType === ty) return text;
    }
  }
  const scope = enclosingScopeOfVisitedNode(self, file, kind);
  if (kind.kind === VisitedKindTag.DeclarationName || kind.kind === VisitedKindTag.SpecifierPropertyName) {
    const decl = kind.first;
    self.enclosingModuleSpecifierMode = modeOfModuleSpecifierOfDeclaration(self, file, decl);
  }
  const hir = checkerHir(self, file);
  const data = hir.data(hir.parent(node));
  const variable = data.kind === NodeDataKind.VarDecl ? data.value : VAR_DECL_ID_NONE;
  const base = Enclosing.atScope(file, scope);
  const enclosingDeclaration = new Enclosing(base.file, base.scope, variable, base.fakeScope);
  const text = pinned(typeToStringForBaselineWith(self, ty, enclosingDeclaration));
  const text2 = semaMessagesText(text.bytes());
  self.enclosingModuleSpecifierMode = null;
  if (repeated !== null) walk.textOfExpr.room[repeated] = [ty, text2];
  return text2;
}

/**
 * `getTypeOfNode`, preceded by `writeTypeOrSymbol`'s special case for the node after a class's
 * `extends`.
 */
function getTypeOfWrittenNode(self: Checker, file: FileId, node: VisitedNode): TypeId {
  const hir = checkerHir(self, file);
  const kind = node.kind;
  if (
    (kind.kind === VisitedKindTag.Expression || kind.kind === VisitedKindTag.Parenthesized || kind.kind === VisitedKindTag.AccessName) &&
    !fileInIsInWith(hir, node.start)
  ) {
    // `IsExpressionWithTypeArgumentsInClassExtendsClause(node.Parent)`: the base type, unless it's `any` or missing.
    const parent = hir.parent(node.node);
    // A class's base expressions after the first aren't wrapped in an
    // `ExpressionWithTypeArguments`.
    const parentPart = nodePart_205(parent);
    if (parentPart !== null && (parentPart === Part.Base || parentPart === Part.Extends)) {
      const class_ = classSym(self, file, hir.classOf(nodeRow(parent)));
      const all = listDeref<TypeId>(baseTypes(self, class_));
      if (all.length > 0) {
        const base = all[0];
        if (!typeIdIsAny(base)) {
          const this_ = intern(self, new Held({ kind: TypeDataKind.ThisParam, value: class_ }));
          return typeWithThisArgument(self, base, this_);
        }
      }
    }
  }
  return getTypeOfVisitedNode(self, file, node.kind, node.start);
}

/** True if `writeTypeOrSymbol` skips the node in the type walk. */
function isOmittedFromTypes(self: Checker, file: FileId, kind: VisitedKind): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  matched: {
    let node: TypeNodeId;
    let index: u32;
    switch (kind.kind) {
      case VisitedKindTag.Expression: {
        const e = kind.value;
        const kind2 = hir.exprs[e].kind;
        let ty: TypeNodeId;
        switch (kind2.kind) {
          case ExprKindTag.Null:
            // `IsPartOfTypeNode` treats the keyword `null` as a type wherever it appears.
            return true;
          case ExprKindTag.As:
            ty = kind2.ty;
            break;
          case ExprKindTag.Satisfies:
            ty = kind2.ty;
            break;
          case ExprKindTag.AsConst:
            return hir.isJs;
          default:
            return false;
        }
        // An assertion whose type node is reparsed from a `@type` or `@satisfies` tag.
        return typeNodeIdIsSome(ty) && fileInIsInJsdoc(hir, hir.types[ty].pos);
        break matched;
      }
      case VisitedKindTag.DeclarationName:
        if (kind.first.kind === DeclKind.Interface || kind.first.kind === DeclKind.TypeParam) return true;
        if (kind.first.kind === DeclKind.Module) {
          const m = kind.first.value;
          const list = hir.modules;
          const moduleName = (list !== null ? list.all() : [])[m].name;
          return (
            moduleName.kind === ModuleNameKind.Ident &&
            (bound.moduleInstanceState !== null ? bound.moduleInstanceState.all() : [])[m] !== ModuleInstanceState.Instantiated
          );
        }
        return false;
      case VisitedKindTag.ConstOfAsConst:
      case VisitedKindTag.TypePredicateParameter:
        // `GetMeaningFromDeclaration(node.Parent)` lacks `SemanticMeaningValue`. A type alias's
        // name is printed anyway, and so is a namespace's if it's
        // `ModuleInstanceStateInstantiated`.
        // `IsPartOfTypeNode`: `const` is a type reference, and a `TypePredicate` is a type node.
        return true;
      case VisitedKindTag.TypeReferenceName: {
        const node2 = kind.first;
        const index2 = kind.second;
        node = node2;
        index = index2;
        break;
      }
      case VisitedKindTag.HeritageClauseName: {
        const node2 = kind.first;
        const index2 = kind.second;
        node = node2;
        index = index2;
        break;
      }
      case VisitedKindTag.HeritageClausePropertyAccess: {
        const node2 = kind.first;
        const index2 = kind.second;
        node = node2;
        index = index2;
        break;
      }
      case VisitedKindTag.ImportTypeQualifierName: {
        const node = kind.first;
        const index = kind.second;
        // The `b` of `typeof import("m").a.b` isn't skipped, because `isPartOfTypeNodeInParent`
        // excludes an `ImportType` with `IsTypeOf`.
        const kind2 = hir.types[node].kind;
        if (kind2.kind === TypeNodeKindTag.Import && !kind2.isTypeof) {
          const name = kind2.name;
          if (index + 1 === name.len) return true;
        }
        return false;
      }
      default:
        return false;
    }
    // `isPartOfTypeNodeInParent`: in `A.B.C`, only `C` and the whole name are direct children
    // of a type node. In a heritage clause the same applies to the property accesses
    // (`isPartOfTypeExpressionWithTypeArguments`).
    const kind2 = hir.types[node].kind;
    return !(kind2.kind === TypeNodeKindTag.Ref && index + 1 !== kind2.name.len);
  }
}

/**
 * `writeTypeOrSymbol`'s exceptions. True if the node's error type is printed as `any` even in a
 * test without errors.
 */
function isErrorTypePrintedAsAny(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  const parent = hir.parent(node);
  // `isIntrinsicJsxTag`
  const withKind = hir.withKind(parent);
  switch (withKind) {
    case Kind.BindingElement:
    case Kind.PropertyAccessExpression:
    case Kind.QualifiedName:
    case Kind.MetaProperty:
    case Kind.ImportSpecifier:
    case Kind.ExportSpecifier:
      // `IsBindingElement`, `IsPropertyAccessOrQualifiedName` and `IsMetaProperty` of `node.Parent`, and specifier names
      // (`isImportStatementName`, `isExportStatementName`)
      // `IsLabelName`
      return true;
  }
  if (nodePart_205(node) === Part.Label) return true;
  switch (withKind) {
    case Kind.ModuleDeclaration: {
      const data = hir.data(parent);
      if (data.kind === NodeDataKind.Stmt) {
        const s = data.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Module) {
          const m = kind.value;
          const list = hir.modules;
          const moduleName = (list !== null ? list.all() : [])[m].name;
          if (moduleName.kind === ModuleNameKind.Global) return true;
        }
      }
      return false;
    }
    case Kind.ImportClause:
    case Kind.ImportEqualsDeclaration:
      // `IsGlobalScopeAugmentation(node.Parent)`
      // `isImportStatementName`
      return hir.withName(parent) === node;
    case Kind.ExportAssignment:
      // `isExportStatementName`
      return hir.expression(parent) === node;
  }
  const data = hir.data(node);
  if (data.kind === NodeDataKind.Expr) {
    const tag = data.value;
    if (hir.isJsxTagName(node) && jsxIntrinsicTagName(self, file, tag) !== null) return true;
  }
  return false;
}

/**
 * True if `flowAnalysisDisabled` is still set after `file` has been checked. `checkBlock` resets it at the end of a function
 * or module block, so it only stays set for a reference outside any such block.
 */
function isFlowAnalysisLeftDisabled(self: Checker, file: FileId): boolean {
  if (!checkerBound(self, file).canReachFlowDepthLimit()) return false;
  const end = checkerHir(self, file).exprs.length;
  return anyFrom(
    0,
    end,
    i => self.p.flowsTooDeep.get(self.task, [file, i]) !== null && self.functionOrModuleBlockOf(file, i) === NODE_FILE,
  );
}

/**
 * `GetModeForUsageLocation` of `TryGetModuleSpecifierFromDeclaration`, for an import or an
 * export.
 */
function modeOfModuleSpecifierOfDeclaration(self: Checker, file: FileId, decl: Decl): ResolutionMode | null {
  const hir = checkerHir(self, file);
  const files = self.files;
  let declaredMode: ResolutionMode;
  switch (decl.kind) {
    case DeclKind.ImportDefault: {
      const import_ = decl.value;
      declaredMode = hir.imports[import_].mode;
      break;
    }
    case DeclKind.ImportNamespace: {
      const import_ = decl.value;
      declaredMode = hir.imports[import_].mode;
      break;
    }
    case DeclKind.ImportSpec: {
      const spec = decl.value;
      declaredMode = hir.imports[hir.importSpecs[spec].import_].mode;
      break;
    }
    case DeclKind.ExportSpec: {
      const spec = decl.value;
      const export_ = hir.exports[hir.exportSpecs[spec].export_];
      if (atomIsNone(export_.spec)) return null;
      declaredMode = export_.mode;
      break;
    }
    case DeclKind.ExportStarAs: {
      const stmt = decl.value;
      const kind = hir.stmts[stmt].kind;
      if (kind.kind === StmtKindTag.ExportStar) declaredMode = kind.mode;
      else return null;
      break;
    }
    case DeclKind.ImportEquals: {
      const import_ = decl.value;
      const list = hir.importEquals;
      const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
      return importEqualsTarget.kind === ImportEqualsTargetKind.Require ? ResolutionMode.Require : null;
    }
    default:
      return null;
  }
  return files.modeOfImport(file, declaredMode);
}

/**
 * Placeholder printed for a node whose type is the error type. The caller that has the test's
 * report replaces it with `error` (`IntrinsicName()`) if the test has no errors, or else with `any`
 * (`typeWriterWalker.hadErrorBaseline`).
 */
export const ERROR_TYPE_TEXT: string = "\u0001error";
