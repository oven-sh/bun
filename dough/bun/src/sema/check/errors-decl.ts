"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../rust/bytes.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { typeOfParam, typeOfPat, typeOfSymbol } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { atomIsSome, index_signature } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  PatParentKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_MERGED,
  equalsDecl,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { enterSourceElement } from "./check-source-file.ts";
import { constraintOfTypeParam, defaultOfTypeParam, typeFromNode, typeParamDecl, typeParamsOfSymbol, uncheckedJsdocTypes } from "./decl.ts";
import { errorRangeOfDeclaration } from "./errors.ts";
import { minTypeArgumentCount } from "./errors-call.ts";
import { NOWHERE } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { type CurrentNode, CurrentNodeKind, checkerBound, checkerHir, isErrorType, optional, optionalProperty, parts } from "./index.ts";
import { declarationsOfSymbolOfCheckedDeclaration } from "./late-bound.ts";
import { isIdentical } from "./relate.ts";
import { isPrototypeSymbol, membersAmong, symbolOfMember, typeOfMemberDeclaration, valueDeclarationOfProperty } from "./shape.ts";
import { type Arg, ArgKind, type Reported, addDiagnosticOf, error, errorAt, newDiagnostic } from "./sink.ts";
import { endOfMemberName, endOfNode, endOfPat, startOfErrorRange } from "./spans.ts";
import {
  type ExprId,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_ASYNC,
  FLAGS_OPTIONAL,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_READONLY,
  FLAGS_STATIC,
  type Flags,
  MemberKind,
  type ParamId,
  type PatId,
  PropKeyKind,
  type Span,
  type TextRange,
  type TypeParamId,
  fnIdIsNone,
  isBigintLiteralAt,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
} from "../hir.ts";
import { type Node, NodeDataKind, declToNode, exprIdToNode, nodeToNode, rangeSetContain_BoxHirTextRanges } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { TYPE_ID_BLANK, type TypeId } from "../types.ts";
import { listDeref } from "../util.ts";

export function checkDeclarations(self: Checker, file: FileId): void {
  "use inline";
  checkParameterReferences(self, file);
  checkMergedDeclarations(self, file);
  checkVariableLikeDeclarations(self, file);
  checkIndexSignatures(self, file);
}

/** Runs `checkReferenceInParameter` for the identifiers of `file`. */
function checkParameterReferences(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const list = bound.identifiersInParameters;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  for (const [id, within] of all) {
    const local = bound.symbolOfExpr(id);
    if (symbolIdIsNone(local) || bound.isInTypeQuery(id) || bound.isUnchecked(id)) continue;
    const candidate = self.files.sym(file, local);
    const associatedDeclaration = hir.node<Decl>({ kind: DeclKind.Param, value: within }, declToNode);
    checkReferenceInParameter(self, file, hir.node<ExprId>(id, exprIdToNode), candidate, associatedDeclaration);
  }
}

/**
 * `onSuccessfullyResolvedSymbol`: "If we're in a parameter initializer or binding name, we can't reference the
 * values of the parameter whose initializer we're within or parameters to the right". `associatedDeclaration` is
 * `associatedDeclarationForContainingInitializerOrBindingName`, where the name isn't `withinDeferredContext` and
 * is resolved as a value.
 */
export function checkReferenceInParameter(
  self: Checker,
  file: FileId,
  errorLocation: Node,
  candidate: Sym,
  associatedDeclaration: Node,
): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const name = hir.withName(associatedDeclaration);
  // `bindParameter` declares the property last, so that's the symbol of a parameter property.
  const data = hir.data(associatedDeclaration);
  const property =
    data.kind === NodeDataKind.Param ? bound.symbolOfDeclaration({ kind: DeclKind.ParameterProperty, value: data.value }) : SYMBOL_ID_NONE;
  const data2 = hir.data(name);
  const declared = symbolIdIsSome(property) ? property : data2.kind === NodeDataKind.Pat ? bound.patSymbol[data2.value] : SYMBOL_ID_NONE;
  if (symbolIdIsSome(declared) && candidate.equals(files.sym(file, declared))) {
    const from = hir.start(name);
    const to = endOfNode(self, file, name);
    const all = cowDeref_U8s(hir.text);
    const args: Arg = { kind: ArgKind.Bytes, value: from <= to && to <= all.length ? cut(all, from, to) : NOTHING };
    error<Node>(self, file, errorLocation, 2372, [args], nodeToNode);
    return;
  }
  const root = hir.getRootDeclaration(associatedDeclaration);
  const function_ = hir.functionOf(hir.parent(root));
  const valueDeclaration = files.valueDeclaration(candidate);
  const isDeclaredAfter =
    valueDeclaration !== null &&
    valueDeclaration[0] === file &&
    hir.start(hir.node(valueDeclaration[1], declToNode)) > hir.start(associatedDeclaration);
  if (!isDeclaredAfter || fnIdIsNone(function_)) return;
  const locals = bound.scopes[bound.fns[function_].scope].locals;
  const local = bound.lookup(locals, files.symbol(candidate).name);
  const sym = local !== null ? files.sym(file, local) : null;
  if (sym !== null && sym.equals(candidate)) {
    const from = hir.start(name);
    const to = endOfNode(self, file, name);
    const all = cowDeref_U8s(hir.text);
    const arg: Arg = { kind: ArgKind.Bytes, value: from <= to && to <= all.length ? cut(all, from, to) : NOTHING };
    // `DeclarationNameToString`
    const fromStart = hir.start(errorLocation);
    const toEndOfNode = endOfNode(self, file, errorLocation);
    const all2 = cowDeref_U8s(hir.text);
    const args: Arg = {
      kind: ArgKind.Bytes,
      value: fromStart <= toEndOfNode && toEndOfNode <= all2.length ? cut(all2, fromStart, toEndOfNode) : NOTHING,
    };
    error<Node>(self, file, errorLocation, 2373, [arg, args], nodeToNode);
  }
}

/** Merged declarations: 2428 2374. */
function checkMergedDeclarations(self: Checker, file: FileId): void {
  const bound = checkerBound(self, file);
  const end = bound.symbols.len();
  for (let i = 0; i < end; i++) {
    const symbol = bound.symbol(i >>> 0);
    if (
      (symbol.decls.length < 2 && (symbol.flags & SYM_FLAGS_MERGED) === 0) ||
      (symbol.flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) === 0
    )
      continue;
    const sym = self.files.sym(file, i >>> 0);
    if (sym.file === file && sym.id !== i) continue;
    const decls = self.files.declsOf(sym);
    checkTypeParameterListsIdentical(self, file, sym, listDeref<[FileId, Decl]>(decls));
  }
}

/** `checkTypeParameterListsIdentical` for the declarations `decls` that merge into `sym`. */
function checkTypeParameterListsIdentical(self: Checker, file: FileId, sym: Sym, decls: Lasting<[FileId, Decl][]>): void {
  if (self.symbolsWithIdenticalTypeParameters.has(sym)) return;
  // `getClassOrInterfaceDeclarationsOfSymbol`. Each with its `declaration.Name()`, which is nil for
  // `export default class {}`.
  const lists = pinned(new Vec<[u32, Span<TypeParamId>, u32 | null]>());
  for (const [f, d] of decls) {
    let fileId: [FileId, Span<TypeParamId>, u32 | null] | null;
    if (d.kind === DeclKind.Class) {
      const c = d.value;
      const class_ = checkerHir(self, f).classes[c];
      const name = atomIsSome(class_.name) ? class_.namePos : null;
      const name2 = name ?? (self.files.codeGraph.isCompileBuild ? class_.start : null);
      fileId = [f, class_.typeParams, name2];
    } else if (d.kind === DeclKind.Interface) {
      const i = d.value;
      fileId = [f, checkerHir(self, f).interfaces[i].typeParams, checkerHir(self, f).interfaces[i].namePos];
    } else {
      fileId = null;
    }
    if (fileId === null) continue;
    lists.push(fileId);
  }
  if (lists.length < 2) return;
  const targets = typeParamsOfSymbol(self, sym);
  const least = minTypeArgumentCount(self, listDeref<TypeId>(targets));
  let identical: boolean = true;
  outer: for (const list of lists.all()) {
    const [f, params] = list;
    if (params.len < least || params.len > listDeref<TypeId>(targets).length) {
      identical = false;
      break;
    }
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    const count = end - from;
    for (let k = 0; k < count; k++) {
      const tp = typeParamIdFrom(from + k);
      const decl = checkerHir(self, f).typeParams[tp];
      const paramDecl = typeParamDecl(self, listDeref<TypeId>(targets)[k]);
      if (paramDecl === null) continue;
      const target = paramDecl[1];
      if (decl.name !== target.name) {
        identical = false;
        break outer;
      }
      const all: Lasting<[u32, u32 | null][]> = [
        [decl.constraint, constraintOfTypeParam(self, listDeref<TypeId>(targets)[k])],
        [decl.default_, defaultOfTypeParam(self, listDeref<TypeId>(targets)[k])],
      ];
      for (const [node, expected] of all) {
        if (typeNodeIdIsSome(node) && expected !== null) {
          const own = typeFromNode(self, f, node);
          if (!isIdentical(self, own, expected)) {
            identical = false;
            break outer;
          }
        }
      }
    }
  }
  if (identical) self.symbolsWithIdenticalTypeParameters.insert(sym);
  if (!identical) {
    for (const l of lists.all()) {
      if (l[0] !== file) continue;
      const name = l[2];
      if (name !== null) {
        errorAt(self, [file, name, 0], 2428, [{ kind: ArgKind.Sym, value: sym }]);
      } else {
        // `c.error(nil, ..)`
        const diagnostic = pinned(newDiagnostic(self, NOWHERE, 2428, [{ kind: ArgKind.Sym, value: sym }]));
        addDiagnosticOf(self, null, diagnostic);
      }
    }
  }
}

/**
 * Calls `checkVariableLikeDeclaration` for the variables and parameters of `file` whose symbol has other
 * declarations. `checkMembers` calls it for a property.
 */
function checkVariableLikeDeclarations(self: Checker, file: FileId): void {
  const bound = checkerBound(self, file);
  const end = bound.symbols.list.length;
  for (let i = 0; i < end; i++) {
    const symbol = bound.symbols.at(i);
    // A late-bound member can be another declaration of a parameter property.
    if (symbol.decls.length < 2 && (symbol.flags & SYM_FLAGS_MERGED) === 0) {
      const decl = symbol.decls.length > 0 ? symbol.decls[0] : null;
      if (!(decl !== null && decl.kind === DeclKind.ParameterProperty)) continue;
    }
    for (const node of symbol.decls) {
      let isChecked: boolean;
      if (node.kind === DeclKind.Var || node.kind === DeclKind.ParameterProperty) {
        isChecked = true;
      } else if (node.kind === DeclKind.Param) {
        const pat = node.value;
        // `bindParameter` declares the property last, so that's the node's symbol.
        const item = bound.patParent[pat];
        isChecked = !(
          item.kind === PatParentKind.Param &&
          symbolIdIsSome(bound.symbolOfDeclaration({ kind: DeclKind.ParameterProperty, value: item.value }))
        );
      } else {
        isChecked = false;
      }
      // A module's or namespace's local symbol also lists the declarations exported under the name.
      if (isChecked && bound.symbolOfDeclaration(node) === i) {
        const current: CurrentNode = {
          kind: CurrentNodeKind.Node,
          first: file,
          second: checkerHir(self, file).node(node, declToNode),
        };
        const saved = enterSourceElement(self, current);
        checkVariableLikeDeclaration(self, file, node);
        self.currentSourceElement = saved;
      }
    }
  }
}

/**
 * The end of `checkVariableLikeDeclaration`, starting at `if ast.IsBigIntLiteral(name)`, except for the
 * initializer.
 */
export function checkVariableLikeDeclaration(self: Checker, file: FileId, node: Decl): void {
  const hir = checkerHir(self, file);
  // The default library's source text isn't stored, so there's no name to report.
  if (cowDeref_U8s(hir.text).length === 0) return;
  if (node.kind === DeclKind.Member) {
    const m = node.value;
    if (hir.members[m].key.kind === PropKeyKind.None && isBigintLiteralAt(hir, hir.members[m].namePos))
      errorAt(self, [file, hir.members[m].namePos, 0], 1539, []);
  }
  const declarations = declarationsOfSymbolOfCheckedDeclaration(self, file, node);
  if (listDeref<[FileId, Decl]>(declarations).length < 2) return;
  const symbol =
    node.kind === DeclKind.Member
      ? symbolOfMember(self, file, node.value)
      : self.files.sym(file, checkerBound(self, file).symbolOfDeclaration(node));
  const valueDeclaration = valueDeclarationOfProperty(self, symbol);
  if (valueDeclaration === null) return;
  let start: u32;
  let end: u32;
  matched: {
    let pat: PatId;
    switch (node.kind) {
      case DeclKind.Member: {
        const m = node.value;
        start = hir.members[m].namePos;
        end = endOfMemberName(self, file, m);
        break matched;
      }
      case DeclKind.ParameterProperty: {
        const p = node.value;
        start = hir.pats[hir.params[p].pat].pos;
        end = endOfPat(self, file, hir.params[p].pat);
        break matched;
      }
      case DeclKind.Var:
        pat = node.value;
        break;
      case DeclKind.Param:
        pat = node.value;
        break;
      default:
        return;
    }
    start = hir.pats[pat].pos;
    end = endOfPat(self, file, pat);
  }
  const start2 = startOfErrorRange(hir, start, end);
  // `DeclarationNameToString`
  const name = start2 === end ? letters("(Missing)") : cut(cowDeref_U8s(hir.text), start2, end);
  const name2: Arg = { kind: ArgKind.Bytes, value: name };
  let differs: boolean;
  if (valueDeclaration[0] === file && equalsDecl(valueDeclaration[1], node)) {
    const all = listDeref<[FileId, Decl]>(declarations);
    differs = all.some(
      x => !(x[0] === file && equalsDecl(x[1], node)) && isVariableLike(self, x) && !areDeclarationFlagsIdentical(self, x, [file, node]),
    );
  } else {
    const declared: [[FileId, Decl], [FileId, Decl]] = [valueDeclaration, [file, node]];
    checkTypeOfSecondaryDeclaration(self, symbol, declared, [file, start2, end], name2);
    differs = !areDeclarationFlagsIdentical(self, [file, node], valueDeclaration);
  }
  if (differs) errorAt(self, [file, start2, end], 2687, [name2]);
}

/**
 * "Node is a secondary declaration, check that type is identical to primary declaration", with
 * `errorNextVariableOrPropertyDeclarationMustHaveSameType`.
 */
function checkTypeOfSecondaryDeclaration(
  self: Checker,
  symbol: Sym,
  given: [[FileId, Decl], [FileId, Decl]],
  at: [FileId, u32, u32],
  name: Arg,
): void {
  const [valueDeclaration, node] = given;
  // A second parameter with the same name is a duplicate identifier.
  if (node[1].kind === DeclKind.Param || (self.files.flags(symbol) & SYM_FLAGS_ASSIGNMENT) !== 0) return;
  // `getTypeOfSymbol`: `getTypeOfAccessors` doesn't add optionality.
  let t: TypeId;
  if ((self.files.flags(symbol) & SYM_FLAGS_ACCESSOR) !== 0 || isPrototypeSymbol(self, symbol)) {
    const ty = typeOfSymbol(self, symbol);
    t = self.convertAutoToAny(ty);
  } else {
    t = getWidenedTypeForVariableLikeDeclaration(self, valueDeclaration);
  }
  const declarationType = getWidenedTypeForVariableLikeDeclaration(self, node);
  if (isErrorType(self, t) || isErrorType(self, declarationType) || isIdentical(self, t, declarationType)) return;
  const isProperty = (node[1] as Decl).kind === DeclKind.Member;
  const [of, first] = valueDeclaration;
  const related = errorRangeOfDeclaration(self, of, first);
  const related2: Pinned<Reported> | null = related !== null ? newDiagnostic(self, [of, related[0], related[1]], 6203, [name]) : null;
  const code = isProperty ? 2717 : 2403;
  const args: Arg = { kind: ArgKind.Type, value: t };
  const args2: Arg = { kind: ArgKind.Type, value: declarationType };
  const diagnostic = errorAt(self, at, code, [name, args, args2]);
  if (related2 !== null) diagnostic.relatedInformation.push(related2);
}

/**
 * `convertAutoToAny(getWidenedTypeForVariableLikeDeclaration(declaration, false))`. For `symbol.ValueDeclaration`
 * it's `getTypeOfSymbol(symbol)`.
 */
function getWidenedTypeForVariableLikeDeclaration(self: Checker, given: [FileId, Decl]): TypeId {
  const [file, declaration] = given;
  let ty: TypeId;
  switch (declaration.kind) {
    case DeclKind.Var: {
      const pat = declaration.value;
      ty = typeOfPat(self, file, pat);
      break;
    }
    case DeclKind.Param: {
      const pat = declaration.value;
      ty = typeOfPat(self, file, pat);
      break;
    }
    case DeclKind.ParameterProperty:
      ty = typeOfParam(self, file, declaration.value);
      break;
    case DeclKind.Member: {
      const m = declaration.value;
      const ty2 = typeOfMemberDeclaration(self, file, m);
      const flags = checkerHir(self, file).members[m].flags;
      if ((flags & FLAGS_OPTIONAL) === 0) ty = ty2;
      else if ((flags & FLAGS_ACCESSOR) !== 0) ty = optional(self, ty2);
      else ty = optionalProperty(self, ty2);
      break;
    }
    default:
      ty = TYPE_ID_BLANK;
  }
  return self.convertAutoToAny(ty);
}

/** `ast.IsVariableLike` */
function isVariableLike(self: Checker, given: [FileId, Decl]): boolean {
  const [file, decl] = given;
  if (decl.kind === DeclKind.Member) {
    const m = decl.value;
    return checkerHir(self, file).members[m].kind === MemberKind.Property;
  }
  if (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param || decl.kind === DeclKind.ParameterProperty) return true;
  const decl2 = decl as Decl;
  if (decl2.kind === DeclKind.EnumMember || decl2.kind === DeclKind.Property) return true;
  return false;
}

/** `areDeclarationFlagsIdentical` */
function areDeclarationFlagsIdentical(self: Checker, left: [FileId, Decl], right: [FileId, Decl]): boolean {
  // `isOptionalDeclaration`, `getSelectedModifierFlags`
  const interestingFlags = FLAGS_OPTIONAL | FLAGS_PRIVATE | FLAGS_PROTECTED | FLAGS_ASYNC | FLAGS_ABSTRACT | FLAGS_READONLY | FLAGS_STATIC;
  // "Differences in optionality between parameters and variables are allowed."
  const [file, decl] = left;
  let paramId: ParamId | null;
  if (decl.kind === DeclKind.ParameterProperty) {
    paramId = decl.value;
  } else if (decl.kind === DeclKind.Param) {
    const pat = decl.value;
    const x = checkerBound(self, file).patParent[pat];
    if (x.kind === PatParentKind.Param) paramId = x.value;
    else paramId = null;
  } else {
    paramId = null;
  }
  if (
    paramId !== null &&
    right[1].kind === DeclKind.Var &&
    checkerBound(self, right[0]).patParent[right[1].value].kind === PatParentKind.Var
  )
    return true;
  const [leftFile, leftDecl] = left;
  if (leftDecl.kind === DeclKind.Var && checkerBound(self, leftFile).patParent[leftDecl.value].kind === PatParentKind.Var) {
    const [file, decl] = right;
    let paramId: ParamId | null;
    if (decl.kind === DeclKind.ParameterProperty) {
      paramId = decl.value;
    } else if (decl.kind === DeclKind.Param) {
      const pat = decl.value;
      const x = checkerBound(self, file).patParent[pat];
      if (x.kind === PatParentKind.Param) paramId = x.value;
      else paramId = null;
    } else {
      paramId = null;
    }
    if (paramId !== null) return true;
  }
  const hir = checkerHir(self, left[0]);
  const decl3 = left[1];
  const [file2, decl4] = left;
  let paramId2: ParamId | null;
  if (decl4.kind === DeclKind.ParameterProperty) {
    paramId2 = decl4.value;
  } else if (decl4.kind === DeclKind.Param) {
    const pat = decl4.value;
    const x = checkerBound(self, file2).patParent[pat];
    if (x.kind === PatParentKind.Param) paramId2 = x.value;
    else paramId2 = null;
  } else {
    paramId2 = null;
  }
  let flags: Flags;
  if (decl3.kind === DeclKind.Member) {
    const m = decl3.value;
    flags = hir.members[m].flags;
  } else if (paramId2 !== null) {
    flags = hir.params[paramId2].flags;
  } else {
    flags = 0;
  }
  const x = (interestingFlags & flags) >>> 0;
  const hir2 = checkerHir(self, right[0]);
  const rightDecl = right[1];
  const [rightFile, decl6] = right;
  let paramId3: ParamId | null;
  if (decl6.kind === DeclKind.ParameterProperty) {
    // The parameter, if the declaration is itself a parameter rather than a binding element in one.
    paramId3 = decl6.value;
  } else if (decl6.kind === DeclKind.Param) {
    const pat = decl6.value;
    const x = checkerBound(self, rightFile).patParent[pat];
    if (x.kind === PatParentKind.Param) paramId3 = x.value;
    else paramId3 = null;
  } else {
    paramId3 = null;
  }
  let flags2: Flags;
  if (rightDecl.kind === DeclKind.Member) {
    const m = rightDecl.value;
    flags2 = hir2.members[m].flags;
  } else if (paramId3 !== null) {
    flags2 = hir2.params[paramId3].flags;
  } else {
    flags2 = 0;
  }
  return x === (interestingFlags & flags2) >>> 0;
}

/**
 * `checkTypeForDuplicateIndexSignatures`: 2374 for each `__index` of a class, an interface or a type literal in
 * `file`.
 */
function checkIndexSignatures(self: Checker, file: FileId): void {
  const bound = checkerBound(self, file);
  const files = self.files;
  const unchecked: Lasting<TextRange[]> = uncheckedJsdocTypes(self, file);
  const end = bound.symbols.list.length;
  for (let i = 0; i < end; i++) {
    const symbol = bound.symbols.at(i);
    if (symbol.name !== index_signature || (symbol.decls.length < 2 && (symbol.flags & SYM_FLAGS_MERGED) === 0)) continue;
    const decl = symbol.decls.length > 0 ? symbol.decls[0] : null;
    if (
      decl !== null &&
      decl.kind === DeclKind.Member &&
      rangeSetContain_BoxHirTextRanges(unchecked, checkerHir(self, file).members[decl.value].start)
    )
      continue;
    const indexSymbol = files.sym(file, i >>> 0);
    // `getIndexSymbol` searches the members. A class's static members are among its exports, which aren't
    // searched.
    const parentOfSymbol = files.parentOfSymbol(indexSymbol);
    const sym = parentOfSymbol !== null ? files.member(parentOfSymbol, index_signature) : null;
    if (!(sym !== null && sym.equals(indexSymbol))) continue;
    const indexSignatureMap = pinned(new Vec<[u32, Pinned<Vec<[u32, u32]>>]>());
    const all = membersAmong(listDeref(files.declsOf(indexSymbol))).all();
    for (const [of, m] of all) {
      const hir = checkerHir(self, of);
      const parameters = hir.fns[hir.members[m].func].params;
      if (parameters.len !== 1 || typeNodeIdIsNone(hir.params[parameters.at(0)].ty)) continue;
      const keys = typeFromNode(self, of, hir.params[parameters.at(0)].ty);
      for (const t of parts(self, keys)) {
        const all = indexSignatureMap.all();
        let entry: One<[u32, Pinned<Vec<[u32, u32]>>]> | null = null;
        for (let i2 = 0; i2 < all.length; i2++) {
          if (all[i2][0] === t) {
            entry = oneOf(all, i2);
            break;
          }
        }
        if (entry !== null) {
          entry[0][1].push([of, m]);
        } else {
          const fileIds = pinned(new Vec<[u32, u32]>(64));
          fileIds.push([of, m]);
          indexSignatureMap.push([t, fileIds]);
        }
      }
    }
    const indexSignatureMapAll = indexSignatureMap.all();
    for (const [t, declarations] of indexSignatureMapAll) {
      for (const declaration of declarations.all()) {
        if (declarations.length <= 1) continue;
        const [of, m] = declaration;
        const member = checkerHir(self, of).members[m];
        errorAt(self, [of, member.start, member.loc.end], 2374, [{ kind: ArgKind.Type, value: t }]);
      }
    }
  }
}
