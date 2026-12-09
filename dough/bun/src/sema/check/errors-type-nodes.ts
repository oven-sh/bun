"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, isText } from "../../../rust/bytes.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch } from "dough";
import { checkIndexedAccessIndexType, isArrayLike, templateConstraintType } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { DeclKind, MemberOwnerKind, ParentKind, SYM_FLAGS_ENUM_MEMBER, equalsDecl, symbolIdIsNone } from "../bind/index.ts";
import { earlyErrorAt } from "./aot/early-errors/sink.ts";
import { constraintOfTypeParam, enumMemberType, typeFromNode } from "./decl.ts";
import { startInsideParentheses, startOf } from "./errors.ts";
import { grammarErrorInModifiers } from "./errors-grammar-modifiers.ts";
import { checkTypeAssignableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir, checkerTypes, data, exprsByKind, isArray, isTuple, parts, typeParam } from "./index.ts";
import { getIndexTypeForMappedType, indexTypeOfType, isGeneric, isGenericMappedType, isGenericObjectType, keyof } from "./mapped.ts";
import { isAssignable, isIdentical, mappedNameType, mappedTypeParam } from "./relate.ts";
import { spanOfToken } from "./related.ts";
import {
  apparentType,
  isApplicableIndexType,
  isSignatureInsideAClass,
  isValidIndexKeyType,
  propRef,
  propertyNameOfType,
  typeArguments,
} from "./shape.ts";
import { ArgKind, errorAt, grammarErrorAt } from "./sink.ts";
import {
  endInsideParentheses,
  endOfBrackets,
  endOfMemberName,
  endOfTupleElem,
  endOfTypeNode,
  endOfTypeNodeFrom,
  skipTrivia,
  skipTriviaBack,
  spansWordAt,
  wordEnd,
} from "./spans.ts";
import {
  type AliasId,
  BinOp,
  ExprKindTag,
  ExprTag,
  type ExprsByKind,
  FLAGS_READONLY,
  FLAGS_STATIC,
  type IdList,
  type InterfaceId,
  Keyword,
  type MemberId,
  MemberKind,
  PatKindTag,
  PropKeyKind,
  type Span,
  type StmtId,
  type TupleElem,
  type TupleElemId,
  TupleMemberType,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  VarKind,
  exprIdIsSome,
  fileInNamePos,
  fnIdIsNone,
  isParenthesized,
  isPrivateNameAt,
  tupleElemIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { type FileInInArena, Kind, type Node, NodeDataKind, memberIdToNode, nodeIsNone, stmtIdToNode, typeNodeIdToNode } from "../node.ts";
import type { FileId } from "../program.ts";
import {
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TypeDataKind,
  type TypeId,
  typeIdIsNever,
} from "../types.ts";

/**
 * `hasParseDiagnostics`: the parser or the scanner reported an error in the file, so `grammarErrorOnNode` and similar
 * functions don't report anything. The parser sets the flag by the origin of each error, so a code the parser shares
 * with `grammarErrorOnNode` (1005 ..) doesn't count.
 */
export function hasParseDiagnostics(hir: Pinned<FileInInArena>): boolean {
  return hir.hasParseDiagnostics || hir.hasErrors;
}

/** The position after the string or template that starts at `pos`. */
function endOfString(text: Bytes, pos: usize): usize | null {
  const quote = text[pos];
  let at: usize = pos + 1;
  for (;;) {
    const at2 = at;
    if (at2 >= text.length) return null;
    const c = text[at2];
    if (c === ch("\\")) {
      at += 2;
    } else {
      if (c === quote) return at + 1;
      done2: {
        if (c === ch("$")) {
          if (quote === ch("`")) {
            const at2 = at + 1;
            if (at2 < text.length && text[at2] === ch("{")) {
              const x: usize | null = endOfBrackets(text, at + 1);
              if (x === null) return null;
              at = x;
              break done2;
            }
          }
        }
        at++;
      }
    }
  }
}

/** Position of the `>` that closes the type argument list whose last type is at `pos`. */
function endOfTypeArguments(text: Bytes, pos: usize): usize | null {
  let depth: usize = 0;
  let at: usize = pos;
  for (;;) {
    at = skipTrivia(text, at);
    const at2 = at;
    if (at2 >= text.length) return null;
    const c = text[at2];
    matched: {
      arm: {
        switch (c) {
          case ch("<"):
          case ch("("):
          case ch("["):
          case ch("{"):
            depth++;
            break matched;
          case ch("="): {
            const at2 = at + 1;
            if (at2 < text.length && text[at2] === ch(">")) {
              at++;
              break matched;
            }
            break;
          }
          case ch(">"):
            if (depth === 0) return at;
            break arm;
          case ch(")"):
            if (depth === 0) break matched;
            break arm;
          case ch("]"):
          case ch("}"):
            break arm;
          case ch('"'):
          case ch("'"):
          case ch("`"): {
            const end: usize | null = endOfString(text, at);
            if (end === null) return null;
            at = end;
            continue;
          }
        }
        break matched;
      }
      // Closes parentheses around the type, which aren't stored.
      if (!(depth >= 1)) return null;
      depth -= 1;
    }
    at++;
  }
}

/**
 * The start in the source of the type `node`. Neither the parentheses around a type nor a `|` or `&` before its only
 * member are stored. Only use it for a type that follows some other token: a whole element or argument, a return type,
 * a constraint, a default.
 */
export function startOfType(hir: Pinned<FileInInArena>, node: TypeNodeId): u32 {
  const text = cowDeref_U8s(hir.text);
  let at: usize = hir.types[node].pos;
  // `(T)`, `| T`: a bar before the whole type is a leading bar.
  for (;;) {
    const end = skipTriviaBack(text, at);
    if (!(end > 0 && (text[end - 1] === 40 || text[end - 1] === 124 || text[end - 1] === 38))) return hir.skipTriviaOfNodeAt(at >>> 0);
    at = end - 1;
  }
}

/**
 * Position of `implements` in the head of the interface whose name is at `namePos`. `null` if there's none, or if a
 * second `extends` comes first: `checkGrammarInterfaceDeclaration` stops at whichever comes first.
 */
function implementsInInterfaceHead(text: Bytes, namePos: usize): usize | null {
  let at: usize = wordEnd(text, namePos);
  let depth: usize = 0;
  let seenExtends: boolean = false;
  let previous: u8 = 0;
  for (;;) {
    at = skipTrivia(text, at);
    if (at >= text.length) return null;
    const c = text[at];
    matched: {
      arm: {
        switch (c) {
          case ch("{"):
            if (depth === 0) return null;
            depth++;
            break matched;
          case ch("<"):
          case ch("("):
          case ch("["):
            depth++;
            break matched;
          case ch(">"):
            if (previous === ch("=")) break matched;
            break arm;
          case ch(")"):
          case ch("]"):
          case ch("}"):
            break arm;
          case ch('"'):
          case ch("'"):
          case ch("`"): {
            const end: usize | null = endOfString(text, at);
            if (end === null) return null;
            at = end;
            previous = c;
            continue;
          }
        }
        if (spansWordAt(text, at).length !== 0) {
          const start = at;
          const more = spansWordAt(text, at).length;
          at += more;
          if (depth === 0 && previous !== ch(".")) {
            const x = cut(text, start, at);
            if (isText(x, "implements")) return start;
            if (isText(x, "extends") && seenExtends) return null;
            if (isText(x, "extends")) seenExtends = true;
          }
          previous = c;
          continue;
        }
        break matched;
      }
      if (!(depth >= 1)) return null;
      depth -= 1;
    }
    previous = c;
    at++;
  }
}

/** `getArrayElementTypeNode`: `X` for `X[]`, `[...X[]]`, `[...[...X[]]]`. */
export function arrayElementTypeNode(hir: Pinned<FileInInArena>, node: TypeNodeId): TypeNodeId | null {
  if (typeNodeIdIsNone(node)) return null;
  const kind = hir.types[node].kind;
  if (kind.kind === TypeNodeKindTag.Array) {
    return kind.value;
  }
  if (kind.kind === TypeNodeKindTag.Tuple) {
    const elems = kind.value;
    if (elems.len === 1) {
      const id = elems.at(0);
      const list = hir.tupleElems;
      if ((list !== null ? list.all() : [])[id].hasDots) {
        const elemsId = elems.at(0);
        const tupleElems = hir.tupleElems;
        return restElementTypeNode(hir, (tupleElems !== null ? tupleElems.all() : [])[elemsId]);
      }
    }
  }
  return null;
}

/**
 * `getArrayElementTypeNode(node.Type())` for an element that starts with `...`: a `RestType`, or a `NamedTupleMember`
 * with a `DotDotDotToken`. The type in `...name: ...T` is a `RestType`, and the one in `...name: T?` is an
 * `OptionalType`.
 */
export function restElementTypeNode(hir: Pinned<FileInInArena>, elem: TupleElem): TypeNodeId | null {
  "use inline";
  if (elem.memberType === TupleMemberType.Plain) return arrayElementTypeNode(hir, elem.written);
  return null;
}

/** `getTupleElementFlags`. Among unnamed elements, only those without `...` are optional. */
function tupleElementFlags(hir: Pinned<FileInInArena>, elem: TupleElem): Wide {
  if (elem.optional) return ELEM_FLAGS_OPTIONAL;
  if (!elem.hasDots) return ELEM_FLAGS_REQUIRED;
  if (restElementTypeNode(hir, elem) !== null) return ELEM_FLAGS_REST;
  return ELEM_FLAGS_VARIADIC;
}

export function checkAllInstantiationExpressions(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  // The default library's text isn't stored.
  if (cowDeref_U8s(hir.text).length === 0) return;
  const exprs = exprsByKind(self, file);
  checkInstantiationExpressions(self, file, exprs);
  checkInstantiationsAfterInstanceof(self, file, exprs);
}

/** `checkTupleType`: 2574, 1265 1266 1257. */
export function checkTupleType(self: Checker, file: FileId, elems: Span<TupleElemId>): void {
  const hir = checkerHir(self, file);
  // The default library's text isn't stored.
  if (cowDeref_U8s(hir.text).length === 0) return;
  let seenOptional: boolean = false;
  let seenRest: boolean = false;
  const from = elems.start;
  const end = (elems.start + elems.len) >>> 0;
  for (let i = from; i < end; i++) {
    const e = tupleElemIdFrom(i);
    const list = hir.tupleElems;
    const elem = (list !== null ? list.all() : [])[e];
    let flags = tupleElementFlags(hir, elem);
    if (flags.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
      const ty = typeFromNode(self, file, elem.ty);
      // `isArrayLikeType` compares a tuple with `anyReadonlyArrayType`.
      const tuple = isTuple(self, ty);
      if (tuple) {
        const typeIds = typeArguments(self, ty);
        if (typeIds.length === 1) {
          const element = typeIds[0];
          const deferred = checkerTypes(self).deferred(element);
          if (deferred !== null && deferred.file === file) typeArguments(self, element);
        }
      }
      if (!isArrayLike(self, ty)) {
        const start = hir.skipTriviaOfNodeAt(elem.start);
        errorAt(self, [file, start, endOfTupleElem(self, file, e)], 2574, []);
        break;
      }
      let array = isArray(self, ty);
      if (!array) {
        const it = data(self, ty).it;
        array = it.kind === TypeDataKind.Tuple && it.flags.some(x => x.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST));
      }
      if (array) flags = flags.or(ELEM_FLAGS_REST);
    }
    let code: u32;
    if (flags.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) {
      const old = seenRest;
      seenRest = true;
      if (!old) continue;
      code = 1265;
    } else if (flags.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL)) {
      seenOptional = true;
      if (!seenRest) continue;
      code = 1266;
    } else if (flags.and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED) && seenOptional) {
      code = 1257;
    } else {
      continue;
    }
    const start = hir.skipTriviaOfNodeAt(elem.start);
    grammarErrorAt(self, [file, start, endOfTupleElem(self, file, e)], code, []);
    break;
  }
}

/** `checkTemplateLiteralType` compares each placeholder with `templateConstraintType`: 2322. */
export function checkTemplateLiteralType(self: Checker, file: FileId, types: IdList<TypeNodeId>): void {
  const hir = checkerHir(self, file);
  if (cowDeref_U8s(hir.text).length === 0) return;
  const constraint = templateConstraintType(self);
  const range = types.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const placeholder = typeNodeIdFrom(all[i]);
    const ty = typeFromNode(self, file, placeholder);
    const start = startOfType(hir, placeholder);
    const errorNode = endOfTypeNodeFrom(self, file, placeholder, start);
    checkTypeAssignableTo(self, ty, constraint, [file, start, errorNode], null);
  }
}

/** `checkInferType`: 1338, 2838. */
export function checkInferType(self: Checker, file: FileId, node: TypeNodeId, param: TypeParamId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const isExtendsType = (n: Node): boolean => {
    const data = hir.data(hir.parent(n));
    if (data.kind === NodeDataKind.Type) {
      const parent = data.value;
      const kind = hir.types[parent].kind;
      if (kind.kind === TypeNodeKindTag.Cond && hir.node<TypeNodeId>(kind.extends_, typeNodeIdToNode) === n) return true;
    }
    return false;
  };
  if (nodeIsNone(hir.findAncestor(hir.node<TypeNodeId>(node, typeNodeIdToNode), isExtendsType))) {
    grammarErrorAt(self, [file, hir.types[node].pos, endOfTypeNode(self, file, node)], 1338, []);
    return;
  }
  // Several occurrences of `infer T` declare one type parameter, so it's reported once for all of them
  // (`typeParametersChecked`).
  const symbol = bound.typeParamSymbol[param];
  if (symbolIdIsNone(symbol)) return;
  // An index signature's type is bound twice, so a declaration in it is listed twice.
  const decls = bound.symbol(symbol).decls;
  if (!(decls.length > 0 && equalsDecl(decls[0], { kind: DeclKind.TypeParam, value: param })) || decls.every(x => equalsDecl(x, decls[0])))
    return;
  // `areTypeParametersIdentical`
  const target = typeParam(self, file, param);
  const expected = constraintOfTypeParam(self, target);
  if (expected === null) return;
  for (const p of decls) {
    const typeParamId = p.kind === DeclKind.TypeParam ? p.value : null;
    if (typeParamId === null) continue;
    const p2 = typeParamId;
    if (typeNodeIdIsNone(hir.typeParams[p2].constraint)) continue;
    const own = typeFromNode(self, file, hir.typeParams[p2].constraint);
    if (!isIdentical(self, own, expected)) {
      for (const p of decls) {
        const typeParamId = p.kind === DeclKind.TypeParam ? p.value : null;
        if (typeParamId === null) continue;
        const name = spanOfToken(self, file, hir.typeParams[typeParamId].pos);
        errorAt(self, name, 2838, [{ kind: ArgKind.Atom, value: hir.typeParams[typeParamId].name }]);
      }
      return;
    }
  }
}

/** `checkGrammarTypeOperatorNode` */
export function checkGrammarTypeOperatorNode(self: Checker, file: FileId, node: TypeNodeId): void {
  const hir = checkerHir(self, file);
  // The default library's text isn't stored.
  if (cowDeref_U8s(hir.text).length === 0) return;
  const kind = hir.types[node].kind;
  if (kind.kind === TypeNodeKindTag.Unique) {
    const inner = kind.value;
    // `unique (symbol)` applies `unique` to a parenthesized type.
    const operand = skipTrivia(cowDeref_U8s(hir.text), hir.types[node].pos + 6) >>> 0;
    const end = endOfTypeNodeFrom(self, file, inner, operand);
    grammarErrorAt(self, [file, operand, end], 1005, [{ kind: ArgKind.Text, value: "symbol" }]);
    return;
  }
  const kind2 = hir.types[node].kind;
  if (kind2.kind === TypeNodeKindTag.Readonly) {
    const inner = kind2.value;
    // `readonly (string[])` applies `readonly` to a parenthesized type.
    const operand = skipTrivia(cowDeref_U8s(hir.text), hir.types[node].pos + 8);
    const kind = hir.types[inner].kind;
    if (!(kind.kind === TypeNodeKindTag.Array || kind.kind === TypeNodeKindTag.Tuple) || hir.types[inner].pos !== operand)
      grammarErrorAt(self, spanOfToken(self, file, hir.types[node].pos), 1354, []);
    return;
  }
  // `WalkUpParenthesizedTypes(node.Parent)`: parentheses aren't stored.
  const parent = hir.parent(hir.node<TypeNodeId>(node, typeNodeIdToNode));
  const data = hir.data(parent);
  let name: [u32, u32, u32] | null;
  let code: u32;
  if (data.kind === NodeDataKind.VarDecl) {
    const d = data.value;
    if (hir.pats[hir.varDecls[d].pat].kind.kind !== PatKindTag.Ident) {
      // `isVariableDeclarationInVariableStatement`
      name = null;
      code = 1333;
    } else if (hir.withKind(hir.parent(hir.parent(parent))) !== Kind.VariableStatement) {
      name = null;
      code = 1334;
    } else {
      const kind = hir.varDecls[d].kind;
      if (!(kind === VarKind.Const || kind === VarKind.AwaitUsing)) {
        // `NodeFlagsConst` is one of the two bits of `NodeFlagsAwaitUsing`.
        name = spanOfToken(self, file, hir.pats[hir.varDecls[d].pat].pos);
        code = 1332;
      } else {
        return;
      }
    }
  } else {
    if (data.kind === NodeDataKind.Member && hir.members[data.value].kind === MemberKind.Property) {
      const m = data.value;
      let needs: u32;
      let code2: u32;
      if (checkerBound(self, file).memberOwner[m].kind === MemberOwnerKind.Class) {
        needs = FLAGS_STATIC | FLAGS_READONLY;
        code2 = 1331;
      } else {
        needs = FLAGS_READONLY;
        code2 = 1330;
      }
      if ((hir.members[m].flags & needs) >>> 0 === needs) return;
      name = [file, hir.members[m].namePos, endOfMemberName(self, file, m)];
      code = code2;
    } else {
      name = null;
      code = 1335;
    }
  }
  grammarErrorAt(self, name ?? [file, hir.types[node].pos, endOfTypeNode(self, file, node)], code, []);
}

/** `checkTypeAliasDeclaration`: 2795. */
export function checkIntrinsicAlias(self: Checker, file: FileId, alias: AliasId): void {
  const hir = checkerHir(self, file);
  const alias2 = hir.aliases[alias];
  if (cowDeref_U8s(hir.text).length === 0 || typeNodeIdIsNone(alias2.ty)) return;
  const kind = hir.types[alias2.ty].kind;
  if (!(kind.kind === TypeNodeKindTag.Keyword && kind.value === Keyword.Intrinsic)) return;
  // It's a keyword only directly after the `=`. In parentheses it's an ordinary name.
  const start = hir.types[alias2.ty].pos;
  if (!endsWithText(cut(cowDeref_U8s(hir.text), 0, skipTriviaBack(cowDeref_U8s(hir.text), start)), "=")) return;
  const name = atoms(self).bytes(alias2.name);
  const len = alias2.typeParams.len;
  const isProvided =
    len === 0
      ? isText(name, "BuiltinIteratorReturn")
      : len === 1 &&
        (isText(name, "Uppercase") ||
          isText(name, "Lowercase") ||
          isText(name, "Capitalize") ||
          isText(name, "Uncapitalize") ||
          isText(name, "NoInfer"));
  if (!isProvided) {
    errorAt(self, spanOfToken(self, file, start), 2795, []);
  }
}

/** `checkGrammarIndexSignatureParameters`, starting at the check of the parameter's type: 1337 1268 1021. */
export function checkGrammarIndexSignatureParameters(self: Checker, file: FileId, m: MemberId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (hasParseDiagnostics(hir)) return;
  const member = hir.members[m];
  if (member.kind !== MemberKind.IndexSignature || fnIdIsNone(member.func) || bound.memberOwner[m].kind === MemberOwnerKind.None) return;
  const func = hir.fns[member.func];
  // `checkGrammarModifiers` runs first, and if it reports an error nothing else is reported.
  if (grammarErrorInModifiers<MemberId>(self, file, m, memberIdToNode) !== null || func.params.len !== 1) return;
  // A parameter that isn't exactly `name: type` has already been reported.
  const param = hir.params[func.params.at(0)];
  if (param.flags !== 0 || exprIdIsSome(param.default_) || typeNodeIdIsNone(param.ty)) return;
  const keys = typeFromNode(self, file, param.ty);
  // `TypeFlagsStringOrNumberLiteralOrUnique`. An enum is the union of its members, whatever else is in it.
  let isLiteral: boolean = false;
  for (const t of parts(self, keys)) {
    const data2 = data(self, t);
    let holds: boolean;
    switch (data2.it.kind) {
      case TypeDataKind.StringLit:
      case TypeDataKind.NumberLit:
      case TypeDataKind.EnumLit:
      case TypeDataKind.UniqueSymbol:
        holds = true;
        break;
      case TypeDataKind.Enum: {
        const of = data2.it.symbol;
        holds = self.files
          .exports(of)
          .all()
          .some(([, member]) => {
            const ty = (self.files.flags(member) & SYM_FLAGS_ENUM_MEMBER) !== 0 ? enumMemberType(self, member) : TYPE_ID_NEVER;
            return data(self, ty).it.kind === TypeDataKind.EnumLit;
          });
        break;
      }
      default:
        holds = false;
    }
    isLiteral ||= holds;
  }
  const name = hir.pats[param.pat].pos;
  if (isLiteral || isGeneric(self, keys)) {
    errorAt(self, spanOfToken(self, file, name), 1337, []);
    return;
  }
  if (!parts(self, keys).every(x => isValidIndexKeyType(self, x)) || typeIdIsNever(keys)) {
    errorAt(self, spanOfToken(self, file, name), 1268, []);
    return;
  }
  if (typeNodeIdIsNone(member.ty)) {
    errorAt(self, [file, member.start, member.loc.end], 1021, []);
  }
}

/**
 * `checkPropertySignature`, `checkMethodDeclaration`: 18016 for a signature with a private name. A property
 * signature is always an error, a method signature only outside every class, an accessor signature never.
 */
export function checkPrivateNameInSignature(self: Checker, file: FileId, m: MemberId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const member = hir.members[m];
  // Outside every class the front end doesn't give a private name a key (`getDeclarationName`), so the source
  // text decides.
  const key = member.key;
  const isPrivate = key.kind === PropKeyKind.Private || (key.kind === PropKeyKind.None && isPrivateNameAt(hir, member.namePos));
  if (!isPrivate) return;
  const item = bound.memberOwner[m];
  if (!(item.kind === MemberOwnerKind.Interface || item.kind === MemberOwnerKind.TypeLiteral)) return;
  const kind = member.kind;
  if (kind === MemberKind.Property) {
    earlyErrorAt(self, spanOfToken(self, file, member.namePos), 18016, []);
    return;
  }
  if (kind === MemberKind.Method && !isSignatureInsideAClass(self, file, m)) {
    // `GetErrorRangeForNode` has no case for a method signature, so the error starts at the first modifier.
    earlyErrorAt(self, [file, member.start, member.loc.end], 18016, []);
  }
}

/** `checkGrammarInterfaceDeclaration`: 1176. */
export function checkGrammarInterfaceDeclaration(self: Checker, file: FileId, i: InterfaceId): void {
  const hir = checkerHir(self, file);
  if (hasParseDiagnostics(hir)) return;
  const interface_ = hir.interfaces[i];
  const keyword = implementsInInterfaceHead(cowDeref_U8s(hir.text), interface_.namePos);
  if (keyword === null) return;
  // `checkGrammarModifiers` runs first, and if it reports an error nothing else is reported.
  if (grammarErrorInModifiers<StmtId>(self, file, interface_.stmt, stmtIdToNode) === null) {
    errorAt(self, spanOfToken(self, file, keyword >>> 0), 1176, []);
  }
}

/** `checkExpressionWithTypeArguments` for an `f<T>` that isn't called: 2848 for `a instanceof B<T>`. */
function checkInstantiationExpressions(self: Checker, file: FileId, exprs: Pinned<ExprsByKind>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const item of exprs.of(ExprTag.Instantiation)) {
    const kind = hir.exprs[item].kind;
    if (kind.kind !== ExprKindTag.Instantiation) continue;
    const expr = kind.expr;
    if (bound.isUnchecked(item)) continue;
    // Parentheses aren't stored, so its direct parent is the result of `WalkUpParenthesizedExpressions`.
    const parentOfExpr = bound.parentOfExpr(item >>> 0);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const p = parentOfExpr.value;
      const kind = hir.exprs[p].kind;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Instanceof && kind.right === item) {
        const end = endInsideParentheses(self, file, item >>> 0);
        errorAt(self, [file, startOf(self, file, expr), end], 2848, []);
      }
    }
  }
}

/**
 * Same as `check_instantiation_expressions`, where the type arguments weren't stored because the list is empty or
 * the parser bailed out: 2848. They're searched for after the name.
 */
function checkInstantiationsAfterInstanceof(self: Checker, file: FileId, exprs: Pinned<ExprsByKind>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const text = cowDeref_U8s(hir.text);
  for (const item of exprs.of(ExprTag.Binary)) {
    const kind = hir.exprs[item].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Instanceof)) continue;
    const right = kind.right;
    if (bound.isUnchecked(item)) continue;
    const exprKind = fileInCheckedKind(hir, right);
    let name: u32;
    let namePos: u32;
    if (exprKind.kind === ExprKindTag.Ident) {
      name = exprKind.value;
      namePos = hir.exprs[right].pos;
    } else if (exprKind.kind === ExprKindTag.Dot) {
      name = exprKind.name;
      namePos = fileInNamePos(hir, right);
    } else {
      continue;
    }
    const after = skipTrivia(text, namePos + atoms(self).bytes(name).length);
    if (!(after < text.length && text[after] === ch("<"))) continue;
    const at = after + 1;
    if (at < text.length && (text[at] === 60 || text[at] === 61)) continue;
    // `a instanceof B < c` is a comparison. Within its own parentheses, the name wouldn't be the only content.
    const isInParentheses = isParenthesized(hir, right);
    const parentOfExpr = bound.parentOfExpr(item >>> 0);
    let isCompared: boolean = false;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const p = parentOfExpr.value;
      const kind = hir.exprs[p].kind;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Lt && kind.left === item) {
        isCompared = true;
      }
    }
    if (isInParentheses || !isCompared) {
      const start = startInsideParentheses(self, file, right);
      const x = endOfTypeArguments(text, after + 1);
      const end = x !== null ? ((x >>> 0) + 1) >>> 0 : 0;
      errorAt(self, [file, start, end], 2848, []);
    }
  }
}

/** `checkIndexedAccessType` */
export function checkIndexedAccessType(self: Checker, file: FileId, node: TypeNodeId): void {
  // The default library's text isn't stored.
  if (cowDeref_U8s(checkerHir(self, file).text).length === 0) return;
  // `getTypeFromIndexedAccessTypeNode`, which comes before `getConditionalFlowTypeOfType`.
  const whole = typeFromNode(self, file, node);
  const wholeData = data(self, whole);
  const wholeDataWhole = wholeData.it.kind === TypeDataKind.Substitution ? wholeData.it.base : whole;
  const accessNode = checkerHir(self, file).types[node].pos;
  const accessNode2 = endOfTypeNode(self, file, node);
  checkIndexedAccessIndexType(self, wholeDataWhole, [file, accessNode, accessNode2], null);
}

/**
 * `checkIndexedAccessIndexType` for a deferred indexed access type `object[keys]`: the error code (4105 or 2536)
 * if `keys` can't index `object`.
 */
export function invalidIndexKeyCode(self: Checker, object: TypeId, keys: TypeId): u32 | null {
  const objectKeys = objectIndexType(self, object);
  const hasNumberIndex = indexTypeOfType(self, object, TYPE_ID_NUMBER) !== null;
  const areValidKeys = parts(self, keys).every(
    x => isAssignable(self, x, objectKeys) || (hasNumberIndex && isApplicableIndexType(self, x, TYPE_ID_NUMBER)),
  );
  if (areValidKeys) return null;
  if (isGenericObjectType(self, object)) {
    const name = propertyNameOfType(self, keys);
    if (name !== null) {
      // `getConstituentProperty`
      const apparent = apparentType(self, object);
      for (const part of parts(self, apparent)) {
        const ref = propRef(self, apparentType(self, part), name);
        if (ref !== null) {
          const prop = ref[0];
          if ((prop.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) !== 0) return 4105;
          break;
        }
      }
    }
  }
  return 2536;
}

/** `objectIndexType` of `checkIndexedAccessIndexType`: "skip index type deferral on remapping mapped types" */
function objectIndexType(self: Checker, object: TypeId): TypeId {
  if (isGenericMappedType(self, object)) {
    const nameType = mappedNameType(self, object);
    if (nameType !== null) {
      // `MappedTypeNameTypeKindRemapping`
      const param = mappedTypeParam(self, object);
      if (!isAssignable(self, nameType, param)) return getIndexTypeForMappedType(self, object, 0);
    }
  }
  return keyof(self, object);
}
