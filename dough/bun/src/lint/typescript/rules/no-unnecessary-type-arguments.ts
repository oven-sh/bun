"use on demand";
"use among threads";
import { Vec, isSameList, pinned, reversePart } from "../../../../rust/vec.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { boolCmp } from "../../../common/answers.ts";
import type { Class } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { Fixable, Kind as LintRuleKind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { IdSet } from "../../types/id-set.ts";
import { TsNode } from "../../types/node.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import type { Type } from "../../types/ty.ts";
import { isTypeReferenceType } from "../../types/utils/predicates.ts";
import { query } from "../../../model/lint/ast.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

const CALLS: [ExprTag, ExprTag, ExprTag, ExprTag] = [ExprTag.Call, ExprTag.New, ExprTag.TaggedTemplate, ExprTag.Jsx];
const ON_TABLE_5: Lasting<ExprTag[]> = [CALLS[0], CALLS[1], CALLS[2], CALLS[3]];

/** Disallow type arguments that are equal to the default. */
export class NoUnnecessaryTypeArguments implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-type-arguments", LintRuleKind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Instantiation]).withTypes([TypeTag.Ref, TypeTag.Heritage]).classes().withExprs(ON_TABLE_5);
  }

  /** A `TSTypeReference`, a `TSInterfaceHeritage` or a `TSClassImplements`. */
  checkType(node: TypeNode, cx: Pinned<Cx<NoUnnecessaryTypeArguments>>): void {
    const kind = node.kind();
    if (!(kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Heritage)) return;
    const args = kind.args;
    if (args.isEmpty(TypeNode)) return;
    // `typeName` of a `TypeReference`, `expression` of an `ExpressionWithTypeArguments`
    const self = node.tsNode();
    const children = query(self.file, q => q.nodeChildren(self.raw));
    const self2 = node.tsNode();
    const children2 = query(self2.file, q => q.nodeChildren(self2.raw));
    const name: TsNode | null = 0 < children2.length ? TsNode.new(self2.file, self2.raw.file, children2[0]) : null;
    const symbol = name !== null ? name.getSymbolAtLocation() : null;
    const isOxlint = cx.base.file.language.isOxlint;
    const parent = node.parent();
    const isInterfaceHeritage = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Interface;
    // For tsgolint an interface's `extends` entry isn't in a type context.
    const isInTypeContext = !(isOxlint && isInterfaceHeritage);
    const typeParameters = getTypeParametersFromType(symbol, isInTypeContext, isOxlint);
    if (typeParameters !== null) checkTsArgsAndParameters(args, typeParameters.all(), cx);
  }

  checkClass(class_: Class, cx: Pinned<Cx<NoUnnecessaryTypeArguments>>): void {
    const args = class_.extendsArgs();
    if (args.isEmpty(TypeNode)) return;
    const expression = class_.extends();
    const symbol = expression !== null ? getSymbolAtLocation(expression) : null;
    const typeParameters = getTypeParametersFromType(symbol, false, cx.base.file.language.isOxlint);
    if (typeParameters !== null) checkTsArgsAndParameters(args, typeParameters.all(), cx);
  }

  checkCall(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeArguments>>): void {
    const kind = node.kind();
    let args: List<TypeNode>;
    let class_: Call | null;
    switch (kind.kind) {
      case ExprKindTag.Call:
        args = kind.value.typeArgs();
        class_ = null;
        break;
      case ExprKindTag.TaggedTemplate:
        args = kind.value.typeArgs();
        class_ = null;
        break;
      case ExprKindTag.New: {
        const call = kind.value;
        args = call.typeArgs();
        class_ = call;
        break;
      }
      case ExprKindTag.Jsx:
        args = kind.value.typeArgs();
        class_ = null;
        break;
      default:
        return;
    }
    const class2 = class_;
    if (args.isEmpty(TypeNode)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const resolvedSignature = node.resolvedSignature();
    const sigDecl = resolvedSignature !== null ? resolvedSignature.declaration() : null;
    let typeParameters: Pinned<Vec<TsNode>> | null;
    if (sigDecl !== null) {
      // A constructor has none. tsgolint falls back to the class's.
      const parametersOf = typeParametersOf(sigDecl);
      if (parametersOf !== null) {
        typeParameters = parametersOf;
      } else {
        const f = (): Pinned<Vec<TsNode>> | null => {
          if (class2 === null) return null;
          return getTypeParametersFromType(getSymbolAtLocation(class2.callee()), false, isOxlint);
        };
        const tsNodes = f();
        typeParameters = tsNodes !== null && isOxlint ? tsNodes : null;
      }
    } else {
      const f = (): Pinned<Vec<TsNode>> | null => {
        if (class2 === null) return null;
        return getTypeParametersFromType(getSymbolAtLocation(class2.callee()), false, isOxlint);
      };
      typeParameters = f();
    }
    if (typeParameters === null) return;
    if (
      isOxlint &&
      args.getLen(TypeNode) === 1 &&
      class2 !== null &&
      !class2.args().isEmpty(Expr) &&
      sigDecl !== null &&
      tsgolintArgumentsCanInfer(sigDecl, typeParameters.all())
    )
      return;
    checkTsArgsAndParameters(args, typeParameters.all(), cx);
  }

  /** An `A<B>` that isn't called. tsgolint treats it like the class that a class extends. */
  checkInstantiation(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeArguments>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Instantiation) {
      const { expr, typeArgs } = kind;
      const typeParameters = getTypeParametersFromType(getSymbolAtLocation(expr), false, isOxlint);
      if (typeParameters !== null) checkTsArgsAndParameters(typeArgs, typeParameters.all(), cx);
    }
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryTypeArguments {
    return new NoUnnecessaryTypeArguments();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (file.language.isOxlint) on = on.withExprs([ExprTag.Instantiation]);
    return on.withTypes([TypeTag.Ref, TypeTag.Heritage]).classes().withExprs(ON_TABLE_5);
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeArguments>>): void {
    switch (node.tag()) {
      case ExprTag.Instantiation:
        this.checkInstantiation(node, cx);
        return;
      case ExprTag.Call:
      case ExprTag.New:
      case ExprTag.TaggedTemplate:
      case ExprTag.Jsx:
        this.checkCall(node, cx);
        return;
      default:
        return;
    }
  }

  onTy(node: TypeNode, cx: Pinned<Cx<NoUnnecessaryTypeArguments>>): void {
    this.checkType(node, cx);
  }

  onClass(class_: Class, cx: Pinned<Cx<NoUnnecessaryTypeArguments>>): void {
    this.checkClass(class_, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARY_TYPE_PARAMETER: Message = Message.new(
  "unnecessaryTypeParameter",
  "This is the default value for this type parameter, so it can be omitted.",
);

/** `declaration.typeParameters`. `null` if it has none. */
function typeParametersOf(declaration: TsNode): Pinned<Vec<TsNode>> | null {
  // The type parameters are consecutive and come before the members.
  const children = query(declaration.file, q => q.nodeChildren(declaration.raw));
  const typeParameters = pinned(new Vec<TsNode>(64));
  let skips = true;
  for (const item of children) {
    const item2 = TsNode.new(declaration.file, declaration.raw.file, item);
    if (skips && item2.kind() !== SemaNodeKind.TypeParameter) continue;
    skips = false;
    if (item2.kind() !== SemaNodeKind.TypeParameter) break;
    typeParameters.push(item2);
  }
  return typeParameters.length !== 0 ? typeParameters : null;
}

function isTypeContextDeclaration(decl: TsNode): boolean {
  "use inline";
  const kind = decl.kind();
  if (kind === SemaNodeKind.TypeAliasDeclaration || kind === SemaNodeKind.InterfaceDeclaration) return true;
  return false;
}

/** `checker.getSymbolAtLocation(expression)`, which returns nothing for a `ParenthesizedExpression`. */
function getSymbolAtLocation(expression: Expr): TsSymbol | null {
  "use inline";
  if (expression.isParenthesized()) return null;
  return expression.tsSymbol();
}

function getConstructSignatureDeclaration(symbol: TsSymbol): TsNode | null {
  const constructSignatures = symbol.getType().getConstructSignatures().first();
  if (constructSignatures === null) return null;
  return constructSignatures.declaration();
}

/**
 * `symAtLocation` is the symbol of the name the type arguments follow. `isInTypeContext` means it's a type name,
 * not the class that a class extends or that `new` is applied to.
 */
function getTypeParametersFromType(
  symAtLocation: TsSymbol | null,
  isInTypeContext: boolean,
  isOxlint: boolean,
): Pinned<Vec<TsNode>> | null {
  if (symAtLocation === null) return null;
  const symbol = symAtLocation.skipAlias();
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  const declarations2 = pinned(new Vec<TsNode>(64));
  declarations2.reserve(declarations.length);
  for (const declaration of declarations) declarations2.push(TsNode.of(file, declaration));
  if (isOxlint) {
    // tsgolint keeps the relative order of the type declarations and of the others. The first declaration that can
    // have type parameters decides, even if it has none.
    sortSliceByKey(declarations2.all(), given => isTypeContextDeclaration(given) !== isInTypeContext, boolCmp);
    const tsNodes = declarations2.all();
    let declaration: TsNode | null = null;
    for (const tsNode of tsNodes) {
      const kind = tsNode.kind();
      let tsNode2: TsNode | null;
      switch (kind) {
        case SemaNodeKind.TypeAliasDeclaration:
        case SemaNodeKind.InterfaceDeclaration:
        case SemaNodeKind.ClassDeclaration:
        case SemaNodeKind.ClassExpression:
          tsNode2 = tsNode;
          break;
        case SemaNodeKind.VariableDeclaration:
          tsNode2 = getConstructSignatureDeclaration(symbol);
          break;
        default:
          tsNode2 = null;
      }
      if (tsNode2 !== null) {
        declaration = tsNode2;
        break;
      }
    }
    if (declaration === null) return null;
    return typeParametersOf(declaration);
  }
  sortSliceByKey(declarations2.all(), given => !isTypeContextDeclaration(given), boolCmp);
  if (!isInTypeContext) reversePart(declarations2.room, 0, declarations2.length);
  const tsNodes = declarations2.all();
  let found: Pinned<Vec<TsNode>> | null = null;
  for (const tsNode of tsNodes) {
    const f = (decl: TsNode): Pinned<Vec<TsNode>> | null => {
      switch (decl.kind()) {
        case SemaNodeKind.TypeAliasDeclaration:
        case SemaNodeKind.InterfaceDeclaration:
        case SemaNodeKind.ClassDeclaration:
        case SemaNodeKind.ClassExpression:
          return typeParametersOf(decl);
        case SemaNodeKind.VariableDeclaration: {
          const declaration = getConstructSignatureDeclaration(symAtLocation);
          if (declaration === null) return null;
          return typeParametersOf(declaration);
        }
        default:
          return null;
      }
    };
    const tsNodeF = f(tsNode);
    if (tsNodeF !== null) {
      found = tsNodeF;
      break;
    }
  }
  return found;
}

/**
 * tsgolint's `constructorArgumentsCanInferTypeParameters`: true if a parameter type of `constructor` mentions one of
 * `typeParameters`, so that without type arguments they'd be inferred from the arguments of `new`.
 */
function tsgolintArgumentsCanInfer(constructor_: TsNode, typeParameters: Lasting<TsNode[]>): boolean {
  const set: Pinned<IdSet<TsSymbol>> = IdSet.default();
  for (const it of typeParameters) {
    const name = it.getName();
    if (name === null) continue;
    const symbolAtLocation = name.getSymbolAtLocation();
    if (symbolAtLocation === null) continue;
    set.insert(symbolAtLocation);
  }
  const children = query(constructor_.file, q => q.nodeChildren(constructor_.raw));
  const pending = pinned(new Vec<TsNode>(128));
  for (const item of children) {
    const item2 = TsNode.new(constructor_.file, constructor_.raw.file, item);
    if (item2.kind() !== SemaNodeKind.Parameter) continue;
    const typeNode = item2.typeNode();
    if (typeNode === null) continue;
    pending.push(typeNode);
  }
  while (pending.length > 0) {
    const node = pending.pop();
    if (node.kind() === SemaNodeKind.Identifier) {
      const symbolAtLocation = node.getSymbolAtLocation();
      if (symbolAtLocation !== null && set.contains(symbolAtLocation)) return true;
    }
    const children = query(node.file, q => q.nodeChildren(node.raw));
    for (const item of children) pending.push(TsNode.new(node.file, node.raw.file, item));
  }
  return false;
}

/** True if two distinct types are references to the same generic type with the same type arguments. */
function isSameTypeReference(a: Type, b: Type): boolean {
  const typeReferenceType = isTypeReferenceType(a);
  const isTypeReferenceType2 = isTypeReferenceType(b);
  if (typeReferenceType && isTypeReferenceType2) {
    if (!a.hasSameTargetAs(b)) return false;
    const iterator = pinned(a.getTypeArguments().iter());
    const iterator2 = pinned(b.getTypeArguments().intoIter());
    const all = pinned(new Vec<Type>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
    const vec = pinned(new Vec<Type>());
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) vec.push(next);
    return isSameList<Type>(all.all(), vec.all(), (x, y) => x.eq2(y));
  }
  if (typeReferenceType && !isTypeReferenceType2) return a.target()?.eq2(b) === true && a.getTypeArguments().isEmpty();
  if (!typeReferenceType && isTypeReferenceType2) return b.target()?.eq2(a) === true && b.getTypeArguments().isEmpty();
  return false;
}

function checkTsArgsAndParameters(
  esParameters: List<TypeNode>,
  typeParameters: Lasting<TsNode[]>,
  cx: Pinned<Cx<NoUnnecessaryTypeArguments>>,
): void {
  // Only the last one. The ones before it have to stay as long as it's there.
  const len = esParameters.getLen(TypeNode);
  if (len < 1) return;
  const i = len - 1;
  const arg = esParameters.get(i, TypeNode);
  const param = i < typeParameters.length ? typeParameters[i] : null;
  if (!(arg !== null && param !== null)) return;
  const default_ = param.defaultType();
  if (default_ === null) return;
  const defaultType = default_.getTypeAtLocation();
  const argType = arg.ty();
  if (defaultType.isUnresolved() || argType.isUnresolved()) return;
  if (!defaultType.eq2(argType) && !isSameTypeReference(defaultType, argType)) return;
  const gone = pinned(
    cx.report(arg, UNNECESSARY_TYPE_PARAMETER).fix((fixer: File): Pinned<Fix> | null => {
      const previous = i >= 1 ? esParameters.get(i - 1, TypeNode) : null;
      let range: Span;
      if (previous !== null) {
        range = Span.new(previous.span().end, arg.span().end);
      } else {
        const angleBracketsSpan = esParameters.angleBracketsSpan();
        if (angleBracketsSpan === null) return null;
        range = angleBracketsSpan;
      }
      return pinned(fixerRemove(fixer, range));
    }),
  );
  gone.drop();
}
