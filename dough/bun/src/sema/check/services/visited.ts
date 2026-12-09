"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { type Decl, DeclKind, OfBindDecl, SYMBOL_ID_NONE, SYM_FLAGS_TRANSIENT, type SymbolId } from "../../bind/index.ts";
import type { Checker } from "../flow.ts";
import { checkerBound, checkerHir } from "../index.ts";
import { jsxIntrinsicTagName } from "../jsx.ts";
import {
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  type FnId,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type MemberId,
  type NameId,
  type PatId,
  type PatPropId,
  type PropId,
  type StmtId,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
} from "../../hir.ts";
import { Kind, type Node, NodeDataKind, Part, nodePart_205, nodeRow } from "../../node.ts";
import type { FileId } from "../../program.ts";

/** The HIR counterpart of a visited node. */
export const enum VisitedKindTag {
  /** A HIR expression, without the enclosing parentheses. */
  Expression,
  /**
   * A `ParenthesizedExpression` around the expression, with its index counted from the
   * outermost.
   */
  Parenthesized,
  /** The `b` of `a.b`, the `target` of `new.target`, the `meta` of `import.meta`. */
  AccessName,
  /**
   * An identifier in place of the required string of `import a = require("m")` or
   * `export * from "m"`, which is not in an expression context.
   */
  ModuleSpecifier,
  /** The `defer` of `import.defer("m")`. */
  ImportDeferName,
  /** The `const` of `x as const` and of `<const>x`. */
  ConstOfAsConst,
  /**
   * An intrinsic element's name in a tag of this JSX element, and the string the HIR stores for
   * it.
   */
  JsxIntrinsicTagName,
  /** One of the two identifiers of a `JsxNamespacedName`. */
  JsxNamespacedNamePart,
  /** A declaration's name, with the declaration's symbol. */
  DeclarationName,
  /** The `a` of `import { a as b }` and of `export { a as b }`, with the specifier and its symbol. */
  SpecifierPropertyName,
  /** The name of a member of a class, interface or type literal. */
  MemberName,
  /** The name of an object literal property or a JSX attribute. */
  PropertyName,
  ImportAttributeName,
  /** The name a variable, parameter or binding element declares. */
  BindingName,
  /** The `a` of `{ a: b }` in a binding pattern. */
  BindingPropertyName,
  ThisParameter,
  /** The `"a"` of the member name `["a"]`, the `0` of `[0]`. */
  LiteralInMemberName,
  /** The same in an object literal. */
  LiteralInPropertyName,
  /** The same in an object binding pattern. */
  LiteralInBindingPropertyName,
  /** The same in an enum. */
  LiteralInEnumMemberName,
  /** `true`, `false` or `-1` right under a `LiteralType`. */
  LiteralType,
  /** The `1` of that `-1`. */
  LiteralTypeOperand,
  /** The label of a labeled statement, a `break` or a `continue`. */
  Label,
  /** The identifier at an index in the `A.B.C` of a type reference. */
  TypeReferenceName,
  /**
   * The identifier at an index in the `A.B.C` of `implements A.B.C`, or of the `extends A.B.C`
   * of an interface. The HIR stores a type reference there, but in TypeScript's tree it's an
   * `ExpressionWithTypeArguments` (`parseHeritageClause`).
   */
  HeritageClauseName,
  /** The property access in it that ends with the identifier at an index: `A.B`, `A.B.C`. */
  HeritageClausePropertyAccess,
  /** The identifier at an index in the `A.B` of `import("m").A.B`. */
  ImportTypeQualifierName,
  /** The identifier at an index in the `a.b` of `import x = a.b`. */
  ImportEqualsName,
  /** The `x` of `x is T` and of `asserts x`. */
  TypePredicateParameter,
}
export type VisitedKind =
  | { readonly kind: VisitedKindTag.Expression; readonly value: ExprId }
  | { readonly kind: VisitedKindTag.Parenthesized; readonly first: ExprId; readonly second: u32 }
  | { readonly kind: VisitedKindTag.AccessName; readonly value: ExprId }
  | { readonly kind: VisitedKindTag.ModuleSpecifier; readonly value: ExprId }
  | { readonly kind: VisitedKindTag.ImportDeferName; readonly value: ExprId }
  | { readonly kind: VisitedKindTag.ConstOfAsConst; readonly value: ExprId }
  | { readonly kind: VisitedKindTag.JsxIntrinsicTagName; readonly first: ExprId; readonly second: ExprId }
  | { readonly kind: VisitedKindTag.JsxNamespacedNamePart }
  | { readonly kind: VisitedKindTag.DeclarationName; readonly first: Decl; readonly second: SymbolId }
  | { readonly kind: VisitedKindTag.SpecifierPropertyName; readonly first: Decl; readonly second: SymbolId }
  | { readonly kind: VisitedKindTag.MemberName; readonly value: MemberId }
  | { readonly kind: VisitedKindTag.PropertyName; readonly value: PropId }
  | { readonly kind: VisitedKindTag.ImportAttributeName; readonly value: PropId }
  | { readonly kind: VisitedKindTag.BindingName; readonly value: PatId }
  | { readonly kind: VisitedKindTag.BindingPropertyName; readonly value: PatPropId }
  | { readonly kind: VisitedKindTag.ThisParameter; readonly value: FnId }
  | { readonly kind: VisitedKindTag.LiteralInMemberName; readonly value: MemberId }
  | { readonly kind: VisitedKindTag.LiteralInPropertyName; readonly value: PropId }
  | { readonly kind: VisitedKindTag.LiteralInBindingPropertyName; readonly value: PatPropId }
  | { readonly kind: VisitedKindTag.LiteralInEnumMemberName; readonly value: EnumMemberId }
  | { readonly kind: VisitedKindTag.LiteralType; readonly value: TypeNodeId }
  | { readonly kind: VisitedKindTag.LiteralTypeOperand; readonly value: TypeNodeId }
  | { readonly kind: VisitedKindTag.Label; readonly value: StmtId }
  | { readonly kind: VisitedKindTag.TypeReferenceName; readonly first: TypeNodeId; readonly second: u32 }
  | { readonly kind: VisitedKindTag.HeritageClauseName; readonly first: TypeNodeId; readonly second: u32 }
  | { readonly kind: VisitedKindTag.HeritageClausePropertyAccess; readonly first: TypeNodeId; readonly second: u32 }
  | { readonly kind: VisitedKindTag.ImportTypeQualifierName; readonly first: TypeNodeId; readonly second: u32 }
  | { readonly kind: VisitedKindTag.ImportEqualsName; readonly first: ImportEqualsId; readonly second: u32 }
  | { readonly kind: VisitedKindTag.TypePredicateParameter; readonly value: TypeNodeId };

/**
 * `node.Symbol` for every declaration of `file`. `declareSymbolEx`: `Symbol.decls` also lists
 * the declarations the symbol rejected. Each has its own symbol, created later.
 */
export function symbolsOfDeclarations(checker: Checker, file: FileId): HashMap<Decl, SymbolId, typeof OfBindDecl> {
  const symbols = pinned(HashMap.default2<Decl, SymbolId, typeof OfBindDecl>(OfBindDecl));
  const self = checkerBound(checker, file).symbols;
  const end = self.list.length;
  for (let index = 0; index < end; index++) {
    const symbol = self.at(index);
    // `cloneSymbol` copies the declarations, whose `Symbol` is still the one the binder
    // created.
    if ((symbol.flags & SYM_FLAGS_TRANSIENT) === 0) {
      const id = index >>> 0;
      for (const decl of symbol.decls) symbols.insert(decl, id);
    }
  }
  return symbols.moved();
}

/**
 * The HIR counterpart of the visited `node`. `null` if neither a type nor a symbol is printed
 * for it.
 *
 * `symbols` looks a declaration up in `symbolsOfDeclarations`. It's called for a declaration
 * that its symbol rejected.
 */
export function visitedKind(self: Checker, file: FileId, node: Node, symbols: (a: Decl) => SymbolId | null): VisitedKind | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `node.Parent.Symbol`
  const parent = hir.parent(node);
  const inEntityName = (name: NameId, isAccess: boolean): VisitedKind | null => {
    // The identifier `name` of an entity name, or the part of the entity name that ends with it.
    const owner = hir.findAncestor(parent, n => nodePart_205(n) !== Part.Qualified);
    const data = hir.data(owner);
    if (data.kind === NodeDataKind.Type) {
      const t = data.value;
      const kind = hir.types[t].kind;
      switch (kind.kind) {
        case TypeNodeKindTag.Ref: {
          const all = kind.name;
          if (isAccess) return { kind: VisitedKindTag.HeritageClausePropertyAccess, first: t, second: (name - all.start) >>> 0 };
          const name2 = kind.name;
          if (hir.withKind(owner) === Kind.ExpressionWithTypeArguments) {
            return { kind: VisitedKindTag.HeritageClauseName, first: t, second: (name - name2.start) >>> 0 };
          }
          return { kind: VisitedKindTag.TypeReferenceName, first: t, second: (name - kind.name.start) >>> 0 };
        }
        case TypeNodeKindTag.Import:
          return { kind: VisitedKindTag.ImportTypeQualifierName, first: t, second: (name - kind.name.start) >>> 0 };
        default:
          return null;
      }
    } else if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ImportEquals) {
        const i = kind.value;
        const list = hir.importEquals;
        const importEqualsTarget = (list !== null ? list.all() : [])[i].target;
        if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity) {
          return { kind: VisitedKindTag.ImportEqualsName, first: i, second: (name - importEqualsTarget.value.start) >>> 0 };
        }
        return null;
      }
      return null;
    } else {
      return null;
    }
  };
  const data = hir.data(node);
  if (hir.withKind(node) === Kind.OmittedExpression) return null;
  switch (data.kind) {
    case NodeDataKind.Expr: {
      const e = data.value;
      const kind = hir.withKind(parent);
      const data2 = hir.data(nodeRow(parent));
      if (data2.kind === NodeDataKind.Expr && hir.isJsxTagName(node) && jsxIntrinsicTagName(self, file, e) !== null) {
        const element = data2.value;
        return { kind: VisitedKindTag.JsxIntrinsicTagName, first: element, second: e };
      }
      if (kind === Kind.ShorthandPropertyAssignment && data2.kind === NodeDataKind.Prop && hir.withName(parent) === node) {
        // The only identifier in `{ a }` is its name.
        return { kind: VisitedKindTag.PropertyName, value: data2.value };
      }
      const kind2 = hir.exprs[e].kind;
      const holds =
        kind2.kind === ExprKindTag.Ident &&
        (kind === Kind.ExternalModuleReference || (hir.specifierExpressions !== null ? hir.specifierExpressions.all() : []).includes(e));
      if (holds) return { kind: VisitedKindTag.ModuleSpecifier, value: e };
      return { kind: VisitedKindTag.Expression, value: e };
    }
    case NodeDataKind.Paren: {
      const p = data.value;
      const e = hir.parens[p][0];
      const all = hir.parens;
      const from = p + 1;
      let count = 0;
      for (let i = from; i < all.length; i++) {
        if (all[i][0] !== e) break;
        count++;
      }
      return { kind: VisitedKindTag.Parenthesized, first: e, second: count >>> 0 };
    }
    case NodeDataKind.Pat: {
      const pat = data.value;
      const data2 = hir.data(parent);
      if (data2.kind === NodeDataKind.Param && hir.fns[bound.paramFn[data2.value]].thisParam === data2.value) {
        const p = data2.value;
        return { kind: VisitedKindTag.ThisParameter, value: bound.paramFn[p] };
      }
      return { kind: VisitedKindTag.BindingName, value: pat };
    }
    case NodeDataKind.Name: {
      const name = data.value;
      return inEntityName(name, false);
    }
    case NodeDataKind.Part: {
      const { first: part, second: row } = data;
      const data2 = hir.data(row);
      switch (part) {
        case Part.Qualified:
          if (data2.kind === NodeDataKind.Name) {
            const name = data2.value;
            return inEntityName(name, true);
          }
          break;
        case Part.Name:
          if (data2.kind === NodeDataKind.Expr) {
            const e = data2.value;
            const kind = hir.exprs[e].kind;
            switch (kind.kind) {
              case ExprKindTag.AsConst:
                return { kind: VisitedKindTag.ConstOfAsConst, value: e };
              case ExprKindTag.ImportCall:
                return { kind: VisitedKindTag.ImportDeferName, value: e };
              case ExprKindTag.Fn: {
                const f = kind.value;
                const f2 = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f2({ kind: DeclKind.Fn, value: f });
              }
              case ExprKindTag.Class: {
                const c = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.Class, value: c });
              }
              default:
                return { kind: VisitedKindTag.AccessName, value: e };
            }
          }
          if (data2.kind === NodeDataKind.Stmt) {
            const s = data2.value;
            const kind = hir.stmts[s].kind;
            switch (kind.kind) {
              case StmtKindTag.Fn: {
                const f = kind.value;
                const f2 = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f2({ kind: DeclKind.Fn, value: f });
              }
              case StmtKindTag.Class: {
                const c = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.Class, value: c });
              }
              case StmtKindTag.Interface: {
                const i = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.Interface, value: i });
              }
              case StmtKindTag.TypeAlias: {
                const a = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.Alias, value: a });
              }
              case StmtKindTag.Enum: {
                const e = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.Enum, value: e });
              }
              case StmtKindTag.Module: {
                const m = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.Module, value: m });
              }
              case StmtKindTag.ImportEquals: {
                const i = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.ImportEquals, value: i });
              }
              case StmtKindTag.Import: {
                const i = kind.value;
                const f = (decl: Decl): VisitedKind | null => {
                  const own = bound.symbolOfDeclaration(decl);
                  const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                  if (symbolId === null) return null;
                  return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
                };
                return f({ kind: DeclKind.ImportDefault, value: i });
              }
              case StmtKindTag.ExportAsNamespace: {
                // `bindNamespaceExportDeclaration` declares a symbol for it only at the top
                // level of a module.
                const decl: Decl = { kind: DeclKind.UmdGlobal, value: s };
                const own = bound.symbolOfDeclaration(decl);
                const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                const symbol = symbolId ?? SYMBOL_ID_NONE;
                return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbol };
              }
              default:
                return null;
            }
          }
          if (data2.kind === NodeDataKind.Member) return { kind: VisitedKindTag.MemberName, value: data2.value };
          if (data2.kind === NodeDataKind.Prop) {
            const p = data2.value;
            if (hir.withKind(parent) === Kind.ImportAttribute) return { kind: VisitedKindTag.ImportAttributeName, value: p };
          }
          if (data2.kind === NodeDataKind.Prop) return { kind: VisitedKindTag.PropertyName, value: data2.value };
          if (data2.kind === NodeDataKind.EnumMember) {
            const m = data2.value;
            const f = (decl: Decl): VisitedKind | null => {
              const own = bound.symbolOfDeclaration(decl);
              const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
              if (symbolId === null) return null;
              return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
            };
            return f({ kind: DeclKind.EnumMember, value: m });
          }
          if (data2.kind === NodeDataKind.TypeParam) {
            const p = data2.value;
            const f = (decl: Decl): VisitedKind | null => {
              const own = bound.symbolOfDeclaration(decl);
              const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
              if (symbolId === null) return null;
              return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
            };
            return f({ kind: DeclKind.TypeParam, value: p });
          }
          if (data2.kind === NodeDataKind.ImportSpec) {
            const s = data2.value;
            const f = (decl: Decl): VisitedKind | null => {
              const own = bound.symbolOfDeclaration(decl);
              const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
              if (symbolId === null) return null;
              return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
            };
            return f({ kind: DeclKind.ImportSpec, value: s });
          }
          if (data2.kind === NodeDataKind.ExportSpec) {
            const s = data2.value;
            const f = (decl: Decl): VisitedKind | null => {
              const own = bound.symbolOfDeclaration(decl);
              const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
              if (symbolId === null) return null;
              return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
            };
            return f({ kind: DeclKind.ExportSpec, value: s });
          }
          if (data2.kind === NodeDataKind.Type) return { kind: VisitedKindTag.TypePredicateParameter, value: data2.value };
          break;
        case Part.BindingsName:
          if (data2.kind === NodeDataKind.Stmt) {
            const s = data2.value;
            const kind = hir.stmts[s].kind;
            if (kind.kind === StmtKindTag.Import) {
              const i = kind.value;
              const f = (decl: Decl): VisitedKind | null => {
                const own = bound.symbolOfDeclaration(decl);
                const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
                if (symbolId === null) return null;
                return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
              };
              return f({ kind: DeclKind.ImportNamespace, value: i });
            }
            const f = (decl: Decl): VisitedKind | null => {
              const own = bound.symbolOfDeclaration(decl);
              const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
              if (symbolId === null) return null;
              return { kind: VisitedKindTag.DeclarationName, first: decl, second: symbolId };
            };
            return f({ kind: DeclKind.ExportStarAs, value: s });
          }
          break;
        case Part.PropertyName:
          if (data2.kind === NodeDataKind.ImportSpec) {
            const decl: Decl = { kind: DeclKind.ImportSpec, value: data2.value };
            const own = bound.symbolOfDeclaration(decl);
            const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
            if (symbolId === null) return null;
            return { kind: VisitedKindTag.SpecifierPropertyName, first: decl, second: symbolId };
          }
          if (data2.kind === NodeDataKind.ExportSpec) {
            const decl: Decl = { kind: DeclKind.ExportSpec, value: data2.value };
            const own = bound.symbolOfDeclaration(decl);
            const symbolId = own === SYMBOL_ID_NONE ? symbols(decl) : own;
            if (symbolId === null) return null;
            return { kind: VisitedKindTag.SpecifierPropertyName, first: decl, second: symbolId };
          }
          if (data2.kind === NodeDataKind.PatProp) return { kind: VisitedKindTag.BindingPropertyName, value: data2.value };
          break;
        case Part.NameLiteral:
          if (data2.kind === NodeDataKind.Member) return { kind: VisitedKindTag.LiteralInMemberName, value: data2.value };
          if (data2.kind === NodeDataKind.Prop) return { kind: VisitedKindTag.LiteralInPropertyName, value: data2.value };
          if (data2.kind === NodeDataKind.PatProp) return { kind: VisitedKindTag.LiteralInBindingPropertyName, value: data2.value };
          if (data2.kind === NodeDataKind.EnumMember) return { kind: VisitedKindTag.LiteralInEnumMemberName, value: data2.value };
          break;
        case Part.Literal:
          if (data2.kind === NodeDataKind.Type) {
            const t = data2.value;
            if (hir.withKind(node) !== Kind.NullKeyword) {
              // `IsPartOfTypeNode` treats the keyword `null` as a type wherever it appears.
              return { kind: VisitedKindTag.LiteralType, value: t };
            }
          }
          break;
        case Part.Operand:
          if (data2.kind === NodeDataKind.Type) return { kind: VisitedKindTag.LiteralTypeOperand, value: data2.value };
          break;
        case Part.Label:
          if (data2.kind === NodeDataKind.Stmt) return { kind: VisitedKindTag.Label, value: data2.value };
          break;
        case Part.Namespace:
        case Part.LocalName:
          return { kind: VisitedKindTag.JsxNamespacedNamePart };
      }
      return null;
    }
  }
  return null;
}
