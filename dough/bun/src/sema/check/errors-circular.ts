"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf } from "dough";
import { classSym, returnTypeOfFn, siblingAccessor, typeOfExpr, typeOfPat, typeOfSymbol } from "../../ahead.ts";
import { atomIsSome } from "../atom.ts";
import {
  type BindSymbol,
  DeclKind,
  type FnOwner,
  FnOwnerKind,
  MemberOwnerKind,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_VARIABLE,
  equalsDecl,
  scopeIdIsNone,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { isLeftOut } from "./aot/left-out-bodies.ts";
import { isNeverChecked, returnsBeforeTypeOfSymbol } from "./check-source-file.ts";
import { typeParamDeclarationWith, uncheckedJsdocTypes } from "./decl.ts";
import { firstDeclarationOfLiteralMember } from "./errors-access.ts";
import { startOfType } from "./errors-type-nodes.ts";
import { NOWHERE, atomText, sourceText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import {
  type CurrentNode,
  type Query,
  QueryKind,
  checkerBound,
  checkerHir,
  currentNode,
  nodeOfCurrentNode,
  spanOfCurrentNode,
  typeParam,
} from "./index.ts";
import { hasNonCircularBaseConstraint } from "./relate.ts";
import { baseConstructorTypeOfClass, baseTypes, symbolOfMember, typeOfMemberDeclaration, valueDeclarationOfProperty } from "./shape.ts";
import { ArgKind, Reported, addDiagnosticOf, errorAt, newDiagnostic, sinkHeld } from "./sink.ts";
import { endOfMemberName, endOfNameAt, endOfTypeNodeFrom, errorRangeOfFn } from "./spans.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  FnKind,
  type MemberId,
  MemberKind,
  PatKindTag,
  PropKind,
  type Span,
  type TextRange,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  exprIdIsSome,
  fileInIsInWith,
  stmtIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { type Node, nodeIsSome, rangeSetContain_BoxHirTextRanges, typeNodeIdToNode } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import type { TypeId } from "../types.ts";
import { anyFrom } from "../../../rust/lists.ts";

export function checkCircularities(self: Checker, file: FileId): void {
  checkCircularResolutions(self, file);
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const unchecked: Lasting<TextRange[]> = uncheckedJsdocTypes(self, file);
  // `checkClassLikeDeclaration`, `checkInterfaceDeclaration`
  const end = hir.classes.length;
  for (let c = 0; c < end; c++) {
    if (symbolIdIsSome(bound.classSymbol[c]) && !isNeverChecked(self, hir.classes[c].start)) {
      const own = classSym(self, file, c);
      baseConstructorTypeOfClass(self, own);
      baseTypes(self, own);
    }
  }
  for (const symbol of bound.interfaceSymbol) {
    if (!symbolIdIsSome(symbol)) continue;
    const own = self.files.sym(file, symbol);
    baseTypes(self, own);
  }
  const end2 = hir.typeParams.length;
  for (let p = 0; p < end2; p++) {
    const constraint = hir.typeParams[p].constraint;
    if (
      typeNodeIdIsNone(constraint) ||
      scopeIdIsNone(bound.typeParamScope[p]) ||
      symbolIdIsNone(bound.typeParamSymbol[p]) ||
      rangeSetContain_BoxHirTextRanges(unchecked, hir.types[constraint].pos) ||
      isNeverChecked(self, hir.types[constraint].pos)
    )
      continue;
    // `getConstraintDeclaration`: the merged declarations of a class or an interface all declare the same type
    // parameter.
    const [of, declaration]: [FileId, TypeParamId, [Span<TypeParamId>, Span<TypeParamId>] | null] = typeParamDeclarationWith(
      self,
      file,
      p,
      it => it.constraint,
    );
    if (!(of === file && declaration === p)) continue;
    const param = typeParam(self, file, p);
    if (!hasNonCircularBaseConstraint(self, param)) {
      const start = startOfType(hir, constraint);
      const end = endOfTypeNodeFrom(self, file, constraint, start);
      const name = pinned(atomText(self, hir.typeParams[p].name));
      const related = originOfCircularConstraint(self, param, file, constraint);
      const list = errorAt(self, [file, start, end], 2313, [{ kind: ArgKind.Bytes, value: name.bytes() }]).relatedInformation;
      if (related !== null) list.push(related);
    }
  }
}

/**
 * `GetDiagnostics` reads a file's diagnostics right after checking it, in program order, so diagnostics that checking
 * a later file adds to it are never read.
 */
function isCheckedBeforeVisitedFile(self: Checker, file: FileId): boolean {
  const files = self.files;
  const f = self.task.file;
  if (f === null) return false;
  const module = !files.module(file).isLib;
  const module2 = !files.module(f).isLib;
  const rankOfFile = files.rankOfFile(file);
  const filesRankOfFile = files.rankOfFile(f);
  return (bitOf(module) - bitOf(module2) || orderOf(rankOfFile, filesRankOfFile)) < 0;
}

/**
 * `getResolvedBaseConstraint`: reports 2313 for the key of the mapped type at `mapped`, whose base constraint
 * turned out to be circular.
 */
export function reportCircularMappedKey(self: Checker, file: FileId, mapped: TypeNodeId): void {
  const hir = checkerHir(self, file);
  const kind = hir.types[mapped].kind;
  if (kind.kind !== TypeNodeKindTag.Mapped) return;
  const m = kind.value;
  const list = hir.mapped;
  const id = (list !== null ? list.all() : [])[m].param;
  const param = hir.typeParams[id];
  const constraint = param.constraint;
  if (typeNodeIdIsNone(constraint) || isCheckedBeforeVisitedFile(self, file)) return;
  const start = startOfType(hir, constraint);
  const end = endOfTypeNodeFrom(self, file, constraint, start);
  const err = pinned(newDiagnostic(self, [file, start, end], 2313, [{ kind: ArgKind.Atom, value: param.name }]));
  const list2 = hir.mapped;
  const key = typeParam(self, file, (list2 !== null ? list2.all() : [])[m].param);
  if (!self.circularConstraintOrigins.all().some(x => x[0] === key)) {
    const current = currentNode(self) ?? self.currentSourceElement;
    const current2 = current !== null && self.eager.length === 0 ? current : null;
    self.circularConstraintOrigins.push([key, current2]);
  }
  const origin = originOfCircularConstraint(self, key, file, constraint);
  if (origin !== null) err.addRelatedInfo(origin);
  addDiagnosticOf(self, { kind: QueryKind.TypeNode, first: file, second: constraint }, err);
}

/**
 * Requests the types for which `reportCircularityError`, `getReturnTypeOfSignature` and
 * `getTypeOfAccessors` report cycles.
 */
function checkCircularResolutions(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const unchecked: Lasting<TextRange[]> = uncheckedJsdocTypes(self, file);
  const end = hir.pats.length;
  for (let i = 0; i < end; i++) {
    // "For a commonjs `const x = require`, validate the alias and exit"
    const holds = hir.pats[i].kind.kind !== PatKindTag.Ident || bound.patParent[i].kind === PatParentKind.None;
    if (
      holds ||
      rangeSetContain_BoxHirTextRanges(unchecked, hir.pats[i].pos) ||
      isNeverChecked(self, hir.pats[i].pos) ||
      returnsBeforeTypeOfSymbol(self, file, i) ||
      bound.requiredBy(hir, i) !== null
    )
      continue;
    typeOfPat(self, file, i);
    // `parameterInitializerContainsUndefined` is evaluated where the parameter is read. Reading it in its own
    // default is circular.
    const x = bound.patParent[i];
    if (x.kind === PatParentKind.Param) {
      const p = x.value;
      if (typeNodeIdIsSome(hir.params[p].ty) && exprIdIsSome(hir.params[p].default_)) typeOfExpr(self, file, hir.params[p].default_);
    }
  }
  const end2 = hir.members.length;
  for (let i = 0; i < end2; i++) {
    const kind = hir.members[i].kind;
    const holds =
      !(kind === MemberKind.Property || kind === MemberKind.Getter || kind === MemberKind.Setter) ||
      bound.memberOwner[i].kind === MemberOwnerKind.None;
    if (
      holds ||
      rangeSetContain_BoxHirTextRanges(unchecked, hir.members[i].start) ||
      isNeverChecked(self, hir.members[i].start) ||
      isLeftOut(self, file, hir.members[i].func)
    )
      continue;
    // `getTypeOfSymbol`: a symbol's property and accessor declarations form one property, identified by the
    // first.
    let isFirst2 = symbolIdIsSome(bound.memberSymbol[i]);
    if (isFirst2) {
      const sym = symbolOfMember(self, file, i);
      const valueDeclaration = valueDeclarationOfProperty(self, sym);
      isFirst2 =
        valueDeclaration !== null && valueDeclaration[0] === file && equalsDecl(valueDeclaration[1], { kind: DeclKind.Member, value: i });
    }
    if (isFirst2 || hir.members[i].kind === MemberKind.Property) typeOfMemberDeclaration(self, file, i);
  }
  const end3 = hir.fns.length;
  for (let i = 0; i < end3; i++) {
    const owner = bound.fns[i].owner;
    if (
      owner.kind === FnOwnerKind.None ||
      rangeSetContain_BoxHirTextRanges(unchecked, hir.fns[i].start) ||
      isNeverChecked(self, hir.fns[i].start) ||
      isLeftOut(self, file, i)
    )
      continue;
    const kind = hir.fns[i].kind;
    let isAnnotationRequested: boolean;
    switch (kind) {
      case FnKind.Getter:
        if ((bound.fns[i].owner as FnOwner).kind === FnOwnerKind.Expr) {
          isAnnotationRequested = true;
        } else {
          // An annotated accessor of a class, an interface or a type literal was already requested above, along
          // with the property it declares.
          // `checkSignatureDeclaration` is all that visits them. It doesn't call `getReturnTypeFromAnnotation`.
          isAnnotationRequested = false;
        }
        break;
      case FnKind.Setter:
      case FnKind.CallSignature:
      case FnKind.ConstructSignature:
      case FnKind.FunctionType:
      case FnKind.ConstructorType:
      case FnKind.IndexSignature:
        isAnnotationRequested = false;
        break;
      default:
        isAnnotationRequested = true;
    }
    const holds =
      (typeNodeIdIsSome(hir.fns[i].ret) && isAnnotationRequested) ||
      (typeNodeIdIsNone(hir.fns[i].ret) && hir.fns[i].body.kind !== FnBodyKind.None && isInferredReturnTypeRequested(self, file, i));
    if (holds) returnTypeOfFn(self, file, i);
  }
  checkCircularExports(self, file);
  checkCircularAssignmentDeclarations(self, file);
}

/**
 * True if checking the declaration `func` requests its inferred return type. `checkFunctionOrMethodDeclaration`
 * requests it only for a generator, `checkAccessorDeclaration` doesn't for a setter, and `checkReturnStatement`
 * requests it for the enclosing function.
 */
export function isInferredReturnTypeRequested(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const info = checkerBound(self, file).fns[func];
  const kind = hir.fns[func].kind;
  const isRequestedAtDeclaration =
    kind === FnKind.Setter
      ? false
      : kind === FnKind.Decl || kind === FnKind.Method
        ? info.owner.kind === FnOwnerKind.Expr || (hir.fns[func].flags & FLAGS_GENERATOR) !== 0
        : true;
  // `checkWithStatement` doesn't check the body.
  if (isRequestedAtDeclaration) return true;
  const range: [usize, usize] = info.returns.range();
  const all = checkerBound(self, file).ids;
  const from = range[0];
  const to = range[1];
  return anyFrom(from, to, i => !fileInIsInWith(hir, hir.stmts[stmtIdFrom(all[i])].start));
}

/**
 * The end of `getTypeOfAccessors`, where `popTypeResolution` finds the cycle. `members` are the declarations of
 * the property `sym`.
 */
export function reportCircularAccessors(self: Checker, sym: Sym, members: Lasting<[FileId, MemberId][]>): void {
  const getter = members.find(item => checkerHir(self, item[0]).members[item[1]].kind === MemberKind.Getter) ?? null;
  const setter = members.find(item => checkerHir(self, item[0]).members[item[1]].kind === MemberKind.Setter) ?? null;
  // `getAnnotatedAccessorTypeNode`
  let annotatedGetter: [FileId, MemberId] | null;
  if (getter !== null) {
    const hir = checkerHir(self, getter[0]);
    annotatedGetter = typeNodeIdIsSome(hir.fns[hir.members[getter[1]].func].ret) ? getter : null;
  } else {
    annotatedGetter = null;
  }
  let annotatedSetter: [FileId, MemberId] | null;
  if (setter !== null) {
    const hir = checkerHir(self, setter[0]);
    const node = hir.fns[hir.members[setter[1]].func].effectiveSetAccessorTypeAnnotationNode(hir);
    annotatedSetter = typeNodeIdIsSome(node) ? setter : null;
  } else {
    annotatedSetter = null;
  }
  // `core.Find(symbol.Declarations, ast.IsAutoAccessorPropertyDeclaration)`
  const found =
    members.find(item => {
      const member = checkerHir(self, item[0]).members[item[1]];
      return member.kind === MemberKind.Property && (member.flags & FLAGS_ACCESSOR) !== 0;
    }) ?? null;
  // `symbolToString`
  const [file, first] = members[0];
  const end = endOfMemberName(self, file, first);
  const name = pinned(sourceText(self, file, checkerHir(self, file).members[first].namePos, end));
  let fileId: [[FileId, MemberId], u32];
  if (annotatedGetter !== null) {
    fileId = [annotatedGetter, 2502];
  } else if (annotatedGetter === null && annotatedSetter !== null) {
    fileId = [annotatedSetter, 2502];
  } else if (found !== null && typeNodeIdIsSome(checkerHir(self, found[0]).members[found[1]].ty)) {
    // tsgo reports it on the set accessor, which may be nil.
    const accessor = setter ?? (found !== null && self.files.codeGraph.isCompileBuild ? found : null);
    if (accessor !== null) {
      fileId = [accessor, 2502];
    } else {
      const err = pinned(Reported.new(NOWHERE, 2502, sinkHeld(vecOf([name]))));
      addDiagnosticOf(self, { kind: QueryKind.Symbol, value: sym }, err);
      return;
    }
  } else if (getter !== null && moduleOptions(self, getter[0]).noImplicitAny) {
    fileId = [getter, 7023];
  } else {
    return;
  }
  const fileIdFile = fileId[0][0];
  const accessor = fileId[0][1];
  const code = fileId[1];
  const at = checkerHir(self, fileIdFile).members[accessor].namePos;
  const err = pinned(
    newDiagnostic(self, [fileIdFile, at, endOfMemberName(self, fileIdFile, accessor)], code, [
      { kind: ArgKind.Bytes, value: name.bytes() },
    ]),
  );
  addDiagnosticOf(self, { kind: QueryKind.Symbol, value: sym }, err);
}

/** `symbol.ValueDeclaration` of the CommonJS export `symbol`, or `null` if it isn't an assignment. */
export function commonjsValueDeclaration(self: Checker, symbol: BindSymbol): ExprId | null {
  const at = symbol.valueDeclaration;
  if (at >= symbol.decls.length) return null;
  const decl = symbol.decls[at];
  if (decl.kind === DeclKind.ModuleExports || decl.kind === DeclKind.ExportsProperty) return decl.value;
  return null;
}

/**
 * `checkExportAssignment`, `checkBinaryLikeExpression`: requests the types of `export default e`, `export = e` and
 * `module.exports = e`.
 */
function checkCircularExports(checker: Checker, file: FileId): void {
  const self = checkerBound(checker, file).symbols;
  const end = self.list.length;
  for (let i = 0; i < end; i++) {
    const symbol = self.at(i);
    if ((symbol.flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY)) !== 0) {
      const decl = symbol.decls.length > 0 ? symbol.decls[0] : null;
      if (decl !== null && (decl.kind === DeclKind.ExportExpr || decl.kind === DeclKind.ModuleExports)) {
        const sym = checker.files.sym(file, i >>> 0);
        typeOfSymbol(checker, sym);
      }
    }
  }
}

/**
 * `checkPropertyAccessExpression` resolves the type of a property declared by `f.a = e`, `this.a = e` or
 * `exports.a = e` when it checks the left side, provided that's the property it finds there. (In a file that also
 * has `module.exports = e`, `exports` has the type of `e`.) `Object.defineProperty(f, "a", descriptor)` resolves
 * it only if the descriptor reads the property.
 */
function checkCircularAssignmentDeclarations(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!hir.isJs) return;
  const end = bound.symbols.list.length;
  const list = bound.expandoDeclarations;
  const all: Lasting<u32[]> = list !== null ? list.all() : [];
  for (const declaration of all) {
    const kind = hir.exprs[declaration].kind;
    const checked = kind.kind === ExprKindTag.Assign ? kind.target : declaration;
    typeOfExpr(self, file, checked);
  }
  for (let i = 0; i < end; i++) {
    const symbol = bound.symbols.at(i);
    for (const declaration of symbol.decls) {
      const exprId = declaration.kind === DeclKind.ThisProperty || declaration.kind === DeclKind.ExportsProperty ? declaration.value : null;
      if (exprId === null) continue;
      const kind = hir.exprs[exprId].kind;
      const checked = kind.kind === ExprKindTag.Assign ? kind.target : exprId;
      typeOfExpr(self, file, checked);
    }
  }
}

/**
 * `getNameOfDeclaration`: the position of `func`'s own name or, for an anonymous function expression, of the name
 * it's assigned to (`GetAssignedName`).
 */
function nameOfFunction(self: Checker, file: FileId, func: FnId): u32 | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind === FnOwnerKind.Member) {
    const m = owner.value;
    return hir.members[m].namePos;
  }
  if (atomIsSome(hir.fns[func].name)) return hir.fns[func].namePos;
  if (owner.kind !== FnOwnerKind.Expr) return null;
  const e = owner.value;
  // A method or an accessor of an object literal, with a computed name.
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Prop) {
    const p = parentOfExpr.value;
    const kind = hir.props[p].kind;
    if (kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) return hir.props[p].pos;
  }
  return bound.getAssignedName(hir, e);
}

/**
 * The end of `getReturnTypeOfSignature`, where `popTypeResolution` finds the cycle. Reports 2577, 7023 at the
 * function's name, or 7024 at an unnamed function. For an accessor of an object literal this is the end of
 * `getTypeOfAccessors`. For `owner`, see `addDiagnosticOf`.
 */
export function reportCircularReturnType(self: Checker, owner: Query | null, file: FileId, func: FnId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const noImplicitAny = moduleOptions(self, file).noImplicitAny;
  const fnOwner = bound.fns[func].owner;
  const reportAtName = (c: Checker, of: FnId, code: u32, printed: u32 | null): boolean => {
    // `printed` is the position of the name shown in the message, if it isn't `of`'s name.
    const start = nameOfFunction(c, file, of);
    if (start !== null) {
      const end = endOfNameAt(c, file, start);
      const printed2 = printed ?? start;
      const name = pinned(sourceText(c, file, printed2, endOfNameAt(c, file, printed2)));
      const err = pinned(newDiagnostic(c, [file, start, end], code, [{ kind: ArgKind.Bytes, value: name.bytes() }]));
      addDiagnosticOf(c, owner, err);
      return true;
    }
    return false;
  };
  const kind = hir.fns[func].kind;
  if (kind === FnKind.Getter || kind === FnKind.Setter) {
    // Accessors of classes, interfaces and type literals are reported with the property they declare.
    if (fnOwner.kind === FnOwnerKind.Expr) {
      // `symbolToString`: the name of the symbol's first declaration.
      const parentOfExpr = bound.parentOfExpr(fnOwner.value);
      let symbol: u32 | null;
      if (parentOfExpr.kind === ParentKind.Prop) {
        const first = firstDeclarationOfLiteralMember(self, file, parentOfExpr.value);
        symbol = hir.props[first].pos;
      } else {
        symbol = null;
      }
      const getter = hir.fns[func].kind === FnKind.Getter ? func : null;
      let setter: FnId | null;
      if (getter !== null) {
        const accessor = siblingAccessor(self, file, getter, FnKind.Setter);
        setter = accessor !== null ? accessor[1] : null;
      } else {
        setter = func;
      }
      let setter2: FnId | null;
      if (setter !== null) {
        const node = hir.fns[setter].effectiveSetAccessorTypeAnnotationNode(hir);
        setter2 = typeNodeIdIsSome(node) ? setter : null;
      } else {
        setter2 = null;
      }
      if (getter !== null && typeNodeIdIsSome(hir.fns[getter].ret)) reportAtName(self, getter, 2502, symbol);
      else if (setter2 !== null) reportAtName(self, setter2, 2502, symbol);
      else if (getter !== null && setter2 === null) noImplicitAny && reportAtName(self, getter, 7023, symbol);
      return;
    }
    return;
  }
  if (typeNodeIdIsSome(hir.fns[func].ret)) {
    const ret = hir.fns[func].ret;
    const start = startOfType(hir, ret);
    const err = pinned(newDiagnostic(self, [file, start, endOfTypeNodeFrom(self, file, ret, start)], 2577, []));
    addDiagnosticOf(self, owner, err);
    return;
  }
  if (noImplicitAny && hir.fns[func].body.kind !== FnBodyKind.None && !reportAtName(self, func, 7023, null)) {
    const [start, end]: [u32, u32] = errorRangeOfFn(self, file, func);
    const err = pinned(newDiagnostic(self, [file, start, end], 7024, []));
    addDiagnosticOf(self, owner, err);
  }
}

/**
 * `getResolvedBaseConstraint`: 2751 at what `c.currentNode` was when `param`'s constraint was found to be
 * circular, unless that node is inside `errorNode` (the constraint) or encloses it.
 */
function originOfCircularConstraint(self: Checker, param: TypeId, file: FileId, errorNode: TypeNodeId): Pinned<Reported> | null {
  const all = self.circularConstraintOrigins.all();
  let found: [u32, CurrentNode | null] | null = null;
  for (const item of all) {
    if (item[0] === param) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const current = found[1];
  if (current === null) return null;
  const [of, currentNode]: [FileId, Node] = nodeOfCurrentNode(self, current);
  const hir = checkerHir(self, file);
  const errorNode2 = hir.node<TypeNodeId>(errorNode, typeNodeIdToNode);
  // `isNodeDescendantOf`
  if (
    of === file &&
    (nodeIsSome(hir.findAncestor(errorNode2, n => n === currentNode)) || nodeIsSome(hir.findAncestor(currentNode, n => n === errorNode2)))
  )
    return null;
  return Reported.bare(spanOfCurrentNode(self, current), 2751);
}
