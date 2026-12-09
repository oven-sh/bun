"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isSame, isText, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import {
  classSym,
  contextualThisParameterType,
  isAssignmentTarget,
  literalTypeFromPropertyName,
  positionInProgramOrder,
  spanOfRight,
  symbolOfIdentifier,
  thenableValue,
  thisContainerFrom,
  typeForBindingElementParent,
  typeOfSymbol,
} from "../../ahead.ts";
import { containsChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../common/answers.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import {
  KNOWN_Promise,
  SYMBOL_NAME_PREFIX,
  type SemaAtom,
  SymbolConstructor,
  atomIsNone,
  atomIsSome,
  computed,
  empty,
  numberToString,
  writtenName as atomWrittenName,
} from "../atom.ts";
import {
  type Decl,
  DeclKind,
  FnOwnerKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_VARIABLE,
  type SymFlags,
  type SymbolId,
  assignmentDeclarationKind,
  declTypeParamsOfClassOrInterface,
  equalsDecl,
  getValueOfDecl,
  patParentInitializer,
  symbolIdIsSome,
  symbolIdSome,
} from "../bind/index.ts";
import { type DiagnosticSubject, memberContainerOfType } from "./aot/diagnostic-subject.ts";
import { earlyErrorAt } from "./aot/early-errors/sink.ts";
import { singleCallSignature } from "./call.ts";
import {
  constraintOfTypeParam,
  declaredType as declDeclaredType,
  enumTypeOfMember,
  paramTypeAt,
  sigOfFn,
  sigParams,
  sigThisType,
} from "./decl.ts";
import { Enclosing } from "./enclosing-declaration.ts";
import { errorRangeOfDeclaration, filesStartOfDeclaration, isClose, spanOfExpr, spanOfParenthesizedExpr } from "./errors.ts";
import { fullyQualifiedName, rootPattern } from "./errors-names-and-exports.ts";
import { hasParseDiagnostics } from "./errors-type-nodes.ts";
import { markPropertyAsReferenced } from "./errors-unused.ts";
import { Line, atomText, sourceText } from "./explain.ts";
import { whyNeverIntersection } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  atoms as check_Atoms,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerIsBoolean,
  data,
  exprsByKind,
  globalTypeSymbol,
  isDeferred,
  isGlobalRef,
  isUnion,
  markTaintedFrom,
  parts as check_Parts,
  restoreDropsReported,
  saveDropsReported,
  stringLiteral,
  treesOfAnyFile,
} from "./index.ts";
import { declarationsOfMember, firstDeclarationOfMember, mergedSymbolOfProperty } from "./late-bound.ts";
import { indexTypeOfType, unionIndexInfos } from "./mapped.ts";
import { typeToString, typeToStringWithoutReduction } from "./print.ts";
import { ThrownClassIdAndBool } from "./records.ts";
import { distanceOfCandidate, runesOf } from "./regexp-scanner.ts";
import {
  apparentTypeOfIntersection,
  declaringClass,
  declaringClassOfSymbol,
  forEachProperty,
  isAssignable,
  isEmptyObjectType,
  isIntersection,
  minArgumentCount,
} from "./relate.ts";
import { spanOfToken } from "./related.ts";
import {
  apparentType,
  baseConstraint,
  checkerMembers,
  getPropertyOfType,
  hasBase,
  isApplicableIndexType,
  isNeverIntersection,
  membersOfSymbol,
  propRef,
  propWithSharedValueDeclaration,
  propertyNameOfType,
  reduceApparentTypeOfIntersectionInProgress,
  reduced,
  structured,
  symbolOfMember,
  typeOfProp,
  typeOfProperty,
  valueDeclaration,
  valueDeclarationOfProp,
  writtenName as shapeWrittenName,
} from "./shape.ts";
import { isPlainObjectType } from "./shortcuts.ts";
import {
  type Arg,
  ArgKind,
  MAX_SERIALIZATION_LEVEL,
  Reported,
  addDiagnostic,
  addErrorOrSuggestion,
  discardTaskUnlessFirstAt,
  errorAt,
  logReportedInFlowLoop,
  newDiagnostic,
  newDiagnosticChain,
  noteErrorIn,
  sinkHeld,
} from "./sink.ts";
import { endOfNameAt, spansWordAt, unescapedIdentifier } from "./spans.ts";
import {
  BinOp,
  Chain,
  type ClassId,
  type EnumMember,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_STATIC,
  type Flags,
  FnBodyKind,
  type MemberId,
  MemberKind,
  type PatElemId,
  type PatId,
  type PatKind,
  PatKindTag,
  type PatPropId,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  type TypeParamId,
  arenaFewMapGet,
  enumIdIsSome,
  equalsPropKey,
  exprIdIsSome,
  fileInJsdocModifiersOf,
  fileInNamePos,
  getValueOfExprKind,
  isParenthesized,
  isPrivateNameAt,
  memberIdFrom,
  stmtIdIsSome,
  typeParamIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  exprIdToNode,
  kindIsClassLike,
  kindIsFunctionLikeDeclaration,
  nodeIsSome,
  parentToNode,
  patElemIdToNode,
  patIdToNode,
  patPropIdToNode,
  stmtIdToNode,
} from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import {
  type MapperId,
  OBJECT,
  OriginKind,
  PROP_FLAGS_MAY_BE_OUT_OF_REACH,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  type Prop as SemaTypesProp,
  PropSourceKind,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_UNKNOWN,
  TypeDataKind,
  type TypeId,
  UniqueSymbolDeclarationKind,
} from "../types.ts";
import { type List, listDeref } from "../util.ts";

const TYPED_ARRAY_FEATURES: Lasting<[string, Lasting<string[]>][]> = [
  ["es2022", ["at"]],
  ["es2023", ["findLastIndex", "findLast", "toReversed", "toSorted", "toSpliced", "with"]],
];

/** `getFeatureMap`: the standard library properties introduced by each version, keyed by type. */
const LIBRARY_FEATURES: Lasting<[string, Lasting<[string, Lasting<string[]>][]>][]> = [
  [
    "Array",
    [
      ["es2015", ["find", "findIndex", "fill", "copyWithin", "entries", "keys", "values"]],
      ["es2016", ["includes"]],
      ["es2019", ["flat", "flatMap"]],
      ["es2022", ["at"]],
      ["es2023", ["findLastIndex", "findLast", "toReversed", "toSorted", "toSpliced", "with"]],
    ],
  ],
  ["ArrayBuffer", [["es2024", ["maxByteLength", "resizable", "resize", "detached", "transfer", "transferToFixedLength"]]]],
  [
    "Atomics",
    [
      ["es2017", ["add", "and", "compareExchange", "exchange", "isLockFree", "load", "or", "store", "sub", "wait", "notify", "xor"]],
      ["es2024", ["waitAsync"]],
    ],
  ],
  [
    "SharedArrayBuffer",
    [
      ["es2017", ["byteLength", "slice"]],
      ["es2024", ["growable", "maxByteLength", "grow"]],
    ],
  ],
  [
    "RegExp",
    [
      ["es2015", ["flags", "sticky", "unicode"]],
      ["es2018", ["dotAll"]],
      ["es2024", ["unicodeSets"]],
    ],
  ],
  ["RegExpConstructor", [["es2025", ["escape"]]]],
  [
    "Reflect",
    [
      [
        "es2015",
        [
          "apply",
          "construct",
          "defineProperty",
          "deleteProperty",
          "get",
          "getOwnPropertyDescriptor",
          "getPrototypeOf",
          "has",
          "isExtensible",
          "ownKeys",
          "preventExtensions",
          "set",
          "setPrototypeOf",
        ],
      ],
    ],
  ],
  [
    "ArrayConstructor",
    [
      ["es2015", ["from", "of"]],
      ["esnext", ["fromAsync"]],
    ],
  ],
  [
    "ObjectConstructor",
    [
      ["es2015", ["assign", "getOwnPropertySymbols", "keys", "is", "setPrototypeOf"]],
      ["es2017", ["values", "entries", "getOwnPropertyDescriptors"]],
      ["es2019", ["fromEntries"]],
      ["es2022", ["hasOwn"]],
      ["es2024", ["groupBy"]],
    ],
  ],
  ["NumberConstructor", [["es2015", ["isFinite", "isInteger", "isNaN", "isSafeInteger", "parseFloat", "parseInt"]]]],
  [
    "Math",
    [
      [
        "es2015",
        [
          "clz32",
          "imul",
          "sign",
          "log10",
          "log2",
          "log1p",
          "expm1",
          "cosh",
          "sinh",
          "tanh",
          "acosh",
          "asinh",
          "atanh",
          "hypot",
          "trunc",
          "fround",
          "cbrt",
        ],
      ],
      ["es2025", ["f16round"]],
    ],
  ],
  [
    "Map",
    [
      ["es2015", ["entries", "keys", "values"]],
      ["esnext", ["getOrInsert", "getOrInsertComputed"]],
    ],
  ],
  ["MapConstructor", [["es2024", ["groupBy"]]]],
  [
    "Set",
    [
      ["es2015", ["entries", "keys", "values"]],
      ["es2025", ["union", "intersection", "difference", "symmetricDifference", "isSubsetOf", "isSupersetOf", "isDisjointFrom"]],
    ],
  ],
  [
    "PromiseConstructor",
    [
      ["es2015", ["all", "race", "reject", "resolve"]],
      ["es2020", ["allSettled"]],
      ["es2021", ["any"]],
      ["es2024", ["withResolvers"]],
      ["es2025", ["try"]],
    ],
  ],
  [
    "Symbol",
    [
      ["es2015", ["for", "keyFor"]],
      ["es2019", ["description"]],
    ],
  ],
  ["WeakMap", [["esnext", ["getOrInsert", "getOrInsertComputed"]]]],
  [
    "String",
    [
      [
        "es2015",
        [
          "codePointAt",
          "includes",
          "endsWith",
          "normalize",
          "repeat",
          "startsWith",
          "anchor",
          "big",
          "blink",
          "bold",
          "fixed",
          "fontcolor",
          "fontsize",
          "italics",
          "link",
          "small",
          "strike",
          "sub",
          "sup",
        ],
      ],
      ["es2017", ["padStart", "padEnd"]],
      ["es2019", ["trimStart", "trimEnd", "trimLeft", "trimRight"]],
      ["es2020", ["matchAll"]],
      ["es2021", ["replaceAll"]],
      ["es2022", ["at"]],
      ["es2024", ["isWellFormed", "toWellFormed"]],
    ],
  ],
  ["StringConstructor", [["es2015", ["fromCodePoint", "raw"]]]],
  ["DateTimeFormat", [["es2017", ["formatToParts"]]]],
  ["Promise", [["es2018", ["finally"]]]],
  ["RegExpMatchArray", [["es2018", ["groups"]]]],
  ["RegExpExecArray", [["es2018", ["groups"]]]],
  [
    "Intl",
    [
      ["es2018", ["PluralRules"]],
      ["es2020", ["RelativeTimeFormat", "Locale", "DisplayNames"]],
      ["es2021", ["ListFormat", "DateTimeFormat"]],
      ["es2022", ["Segmenter"]],
      ["es2025", ["DurationFormat"]],
    ],
  ],
  ["NumberFormat", [["es2018", ["formatToParts"]]]],
  [
    "SymbolConstructor",
    [
      ["es2020", ["matchAll"]],
      ["esnext", ["metadata", "dispose", "asyncDispose"]],
    ],
  ],
  [
    "DataView",
    [
      ["es2020", ["setBigInt64", "setBigUint64", "getBigInt64", "getBigUint64"]],
      ["es2025", ["setFloat16", "getFloat16"]],
    ],
  ],
  ["RelativeTimeFormat", [["es2020", ["format", "formatToParts", "resolvedOptions"]]]],
  ["Int8Array", TYPED_ARRAY_FEATURES],
  ["Uint8Array", TYPED_ARRAY_FEATURES],
  ["Uint8ClampedArray", TYPED_ARRAY_FEATURES],
  ["Int16Array", TYPED_ARRAY_FEATURES],
  ["Uint16Array", TYPED_ARRAY_FEATURES],
  ["Int32Array", TYPED_ARRAY_FEATURES],
  ["Uint32Array", TYPED_ARRAY_FEATURES],
  ["Float32Array", TYPED_ARRAY_FEATURES],
  ["Float64Array", TYPED_ARRAY_FEATURES],
  ["BigInt64Array", TYPED_ARRAY_FEATURES],
  ["BigUint64Array", TYPED_ARRAY_FEATURES],
  ["Error", [["es2022", ["cause"]]]],
  ["ErrorConstructor", [["esnext", ["isError"]]]],
  ["Uint8ArrayConstructor", [["esnext", ["fromBase64", "fromHex"]]]],
  ["Date", [["esnext", ["toTemporalInstant"]]]],
];

/** `isSuper` and `writing` of `checkPropertyAccessibilityAtLocation` */
export class PropertyAccess implements Value {
  constructor(
    /** The property is accessed through `super`. */
    readonly isSuper: boolean,
    /** The access assigns to the property. */
    readonly writing: boolean,
  ) {}
}

/**
 * Reports private names that are reserved or misplaced. Errors in `a.b` and `a[k]` are reported where the access's
 * type is computed.
 */
export function checkPropertyAccesses(self: Checker, file: FileId): void {
  // FOR SPEED: every private name contains a `#`.
  if (!containsChar(cowDeref_U8s(checkerHir(self, file).text), ch("#"))) return;
  checkPrivateIdentifiers(self, file);
  checkPrivateNames(self, file);
}

/** `DeclarationNameToString` of the name at `pos`. */
export function declarationNameAt(self: Checker, file: FileId, pos: u32): Buf {
  return sourceText(self, file, pos, endOfNameAt(self, file, pos));
}

/**
 * The name of a property whose declaration can't be read: a `#x` as written in the source, or `[Symbol.iterator]`
 * for a symbol-named property.
 */
function nameOfUnreadProperty(self: Checker, name: SemaAtom): Buf {
  const bytes = check_Atoms(self).bytes(name);
  const symbol = stripPrefixBytes(bytes, SYMBOL_NAME_PREFIX);
  if (symbol === null) return Buf.of(atomWrittenName(bytes));
  const at = indexOfCharUsize(symbol, ch("@"));
  if (at !== null) return concat(letters("["), cut(symbol, 0, at), letters("]"));
  return concat(letters("[Symbol."), symbol, letters("]"));
}

/**
 * `checkPrivateIdentifier` of binder.go, 18012, for every `PrivateIdentifier` in the file. The binder visits every
 * node of the tree, whether or not the checker does. `parsePrivateIdentifier`: it's an expression, the name in
 * `a.#x`, or the name of a member, an object literal property, the property a binding element reads, or an enum
 * member.
 */
export function checkPrivateIdentifiers(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // "Report error only if there are no parse errors in file"
  if (hasParseDiagnostics(hir)) return;
  const index = exprsByKind(self, file);
  const all = index.of(ExprTag.PrivateIdentifier);
  const indexAll = index.of(ExprTag.Dot);
  const members = hir.members;
  const memberOwner = bound.memberOwner;
  const count = Math.min(members.length, memberOwner.length);
  // The name of `{ a }` is an expression, and `{ ...a }` has no name. `parseIdentifierName` makes an `Identifier`
  // out of any token that names a `JsxAttribute` or an `ImportAttribute`.
  const props = hir.props;
  const propOwner = bound.propOwner;
  const count2 = Math.min(props.length, propOwner.length);
  const patProps = hir.patProps;
  const list = hir.enumMembers;
  const enumMembers: Lasting<EnumMember[]> = list !== null ? list.all() : [];
  const enumMemberOwner = bound.enumMemberOwner;
  const all2: Lasting<u32[]> = enumMemberOwner !== null ? enumMemberOwner.all() : [];
  const count3 = Math.min(enumMembers.length, all2.length);
  const check = (pos: u32, isBound: boolean): void => {
    if (isBound && isPrivateConstructorName(cowDeref_U8s(hir.text), pos)) earlyErrorAt(self, [file, pos, 0], 18012, []);
  };
  for (const item of all) {
    const pos = fileInCheckedKind(hir, item).kind === ExprKindTag.Dot ? fileInNamePos(hir, item) : hir.exprs[item].pos;
    check(pos, bound.parentOfExpr(item).kind !== ParentKind.None);
  }
  for (const item of indexAll) {
    const pos = fileInCheckedKind(hir, item).kind === ExprKindTag.Dot ? fileInNamePos(hir, item) : hir.exprs[item].pos;
    check(pos, bound.parentOfExpr(item).kind !== ParentKind.None);
  }
  for (let i = 0; i < count; i++) {
    const member = members[i];
    const owner = memberOwner[i];
    check(member.namePos, owner.kind !== MemberOwnerKind.None);
  }
  for (let i = 0; i < count2; i++) {
    const property = props[i];
    const owner = propOwner[i];
    const kind = property.kind;
    const hasName = !(kind === PropKind.Shorthand || kind === PropKind.Spread);
    let isInObjectLiteral: boolean = exprIdIsSome(owner) && hir.exprs[owner].kind.kind === ExprKindTag.Object;
    if (isInObjectLiteral) {
      const list = hir.importAttributes;
      const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
      isInObjectLiteral = !all.some(x => x[1] === owner);
    }
    check(property.pos, hasName && isInObjectLiteral);
  }
  for (const patProp of patProps) {
    const isBound = bound.patParent[patProp.value].kind !== PatParentKind.None;
    check(patProp.keyPos, isBound);
  }
  for (let i = 0; i < count3; i++) check(enumMembers[i].pos, enumIdIsSome(all2[i]));
}

/**
 * Reports misplaced private names: 18016 1451 (`checkGrammarPrivateIdentifierExpression`), 18024
 * (`checkEnumMember`).
 */
export function checkPrivateNames(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `checkEnumMember`: a plain error.
  const list = hir.enumMembers;
  const all: Lasting<EnumMember[]> = list !== null ? list.all() : [];
  for (let i = 0; i < all.length; i++) {
    const member = all[i];
    const list = bound.enumMemberOwner;
    if (enumIdIsSome((list !== null ? list.all() : [])[i]) && isPrivateNameAt(hir, member.pos))
      errorAt(self, [file, member.pos, 0], 18024, []);
  }
  // The rest are grammar errors.
  if (hasParseDiagnostics(hir)) return;
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.PrivateIdentifier)) {
    const parent = bound.parentOfExpr(e);
    const pos = hir.exprs[e].pos;
    if (bound.isUnchecked(e)) continue;
    if (pinned(enclosingClasses(self, file, e)).length === 0) {
      earlyErrorAt(self, [file, pos, 0], 18016, []);
      continue;
    }
    // Parentheses count as a separate parent node.
    let isAllowed2: boolean = !isParenthesized(checkerHir(self, file), e);
    if (isAllowed2) {
      if (parent.kind === ParentKind.Expr && exprIdIsSome(parent.value)) {
        const owner = parent.value;
        // `IsExpressionNode`: only as the left operand of `in`.
        const kind = hir.exprs[owner].kind;
        if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In && kind.left === e) isAllowed2 = true;
        else isAllowed2 = false;
      } else if (parent.kind === ParentKind.Stmt && stmtIdIsSome(parent.value)) {
        const s = parent.value;
        // `IsForInStatement(privId.Parent)`: the statement reports 2406 itself.
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ForIn) {
          isAllowed2 = true;
        } else if (kind.kind === StmtKindTag.Expr) {
          const parentOfStmt = bound.parentOfStmt(s);
          done5: {
            if (parentOfStmt.kind === ParentKind.Stmt) {
              const outer = parentOfStmt.value;
              if (stmtIdIsSome(outer)) {
                const kind = hir.stmts[outer].kind;
                if (kind.kind === StmtKindTag.ForIn && kind.left === s) {
                  isAllowed2 = true;
                  break done5;
                }
              }
            }
            isAllowed2 = false;
          }
        } else {
          isAllowed2 = false;
        }
      } else {
        isAllowed2 = false;
      }
    }
    if (!isAllowed2) earlyErrorAt(self, [file, pos, 0], 1451, []);
  }
}

/**
 * `getPropertyTypeForIndexType`: the `noImplicitAny` errors for `a[k]` at `e` when the lookup finds nothing: 2576
 * 7015 2551 7052 7053. `keys` are `indexType` and `fullIndexType`.
 */
export function reportImplicitAnyElement(
  self: Checker,
  given: [FileId, ExprId],
  object: TypeId,
  given2: [TypeId, TypeId],
  name: SemaAtom | null,
): void {
  const [file, e] = given;
  const [key, keys] = given2;
  const kind = fileInCheckedKind(checkerHir(self, file), e);
  if (kind.kind !== ExprKindTag.Index) return;
  const { obj, index } = kind;
  const atAccess = spanOfExpr(self, file, e);
  const atIndex = spanOfParenthesizedExpr(self, file, index);
  const isTarget = isAssignmentTarget(self, file, e);
  if (name !== null && staticSideHas(self, object, name)) {
    const container = pinned(typeToString(self, object));
    const buffer = pinned(sourceText(self, file, atIndex[1], atIndex[2]));
    const member = pinned(concat(container.bytes(), letters("["), buffer.bytes(), letters("]")));
    const args: Arg = { kind: ArgKind.Atom, value: name };
    const args2: Arg = { kind: ArgKind.Bytes, value: container.bytes() };
    const args3: Arg = { kind: ArgKind.Bytes, value: member.bytes() };
    errorAt(self, atAccess, 2576, [args, args2, args3]);
    return;
  }
  if (indexTypeOfType(self, object, TYPE_ID_NUMBER) !== null) {
    errorAt(self, atIndex, 7015, []);
    return;
  }
  if (name !== null) {
    const suggestion = spellingSuggestionForProperty(self, object, name, null);
    if (suggestion !== null) {
      const suggestion2 = pinned(nameOfUnreadProperty(self, suggestion));
      const args: Arg = { kind: ArgKind.Atom, value: name };
      const args2: Arg = { kind: ArgKind.Type, value: object };
      const args3: Arg = { kind: ArgKind.Bytes, value: suggestion2.bytes() };
      const memberContainer = memberContainerOfType(self, object);
      errorAt(self, atIndex, 2551, [args, args2, args3]).subject = memberContainer;
      return;
    }
  }
  if (hasAccessorMethodFor(self, object, key, isTarget)) {
    const method = isTarget ? letters("set") : letters("get");
    const receiver = accessToString(self, file, checkerHir(self, file).child(obj));
    const call = receiver !== null ? pinned(concat(receiver.bytes(), letters("."), method)) : pinned(Buf.of(method));
    errorAt(self, atAccess, 7052, [
      { kind: ArgKind.Type, value: object },
      { kind: ArgKind.Bytes, value: call.bytes() },
    ]);
    return;
  }
  const room = pinned(linesUnderImplicitAnyElement(self, file, object, key));
  const under = room.length > 0 ? room.pop() : null;
  const under2: Pinned<Reported> | null = under !== null ? Reported.new(atAccess, under.code, under.args) : null;
  const args: Arg = { kind: ArgKind.Type, value: keys };
  const args2: Arg = { kind: ArgKind.Type, value: object };
  const diagnostic = pinned(newDiagnosticChain(self, under2, atAccess, 7053, [args, args2]));
  addDiagnostic(self, diagnostic);
}

/** The messages `getPropertyTypeForIndexType` chains under 7053. */
function linesUnderImplicitAnyElement(self: Checker, file: FileId, object: TypeId, key: TypeId): Vec<Line> {
  const it = data(self, key).it;
  let code: u32;
  let first: Pinned<Buf>;
  matched: {
    switch (it.kind) {
      case TypeDataKind.EnumLit: {
        const buffer = pinned(typeToString(self, key));
        code = 2339;
        first = concat(letters("["), buffer.bytes(), letters("]"));
        break matched;
      }
      case TypeDataKind.UniqueSymbol: {
        const { symbol, name } = it;
        // `indexType.symbol`
        let symbol2: Sym | null;
        switch (symbol.kind) {
          case UniqueSymbolDeclarationKind.Variable:
            symbol2 = symbol.value;
            break;
          case UniqueSymbolDeclarationKind.Member: {
            const { first: file, second: member } = symbol;
            symbol2 = symbolOfMember(self, file, member);
            break;
          }
          case UniqueSymbolDeclarationKind.SymbolConstructor: {
            const typeSymbol = globalTypeSymbol(self, SymbolConstructor);
            symbol2 = typeSymbol !== null ? self.files.member(typeSymbol, name) : null;
            break;
          }
        }
        const symbolName: Pinned<Buf> =
          symbol2 !== null ? fullyQualifiedName(self, symbol2, Enclosing.atScope(file, 0)) : atomText(self, name);
        code = 2339;
        first = concat(letters("["), symbolName.bytes(), letters("]"));
        break matched;
      }
      case TypeDataKind.StringLit:
      case TypeDataKind.NumberLit: {
        const name = propertyNameOfType(self, key);
        if (name !== null) {
          code = 2339;
          first = atomText(self, name);
        } else {
          return new Vec<Line>();
        }
        break matched;
      }
    }
    if (key === TYPE_ID_STRING || key === TYPE_ID_NUMBER) {
      code = 7054;
      first = typeToString(self, key);
      break matched;
    }
    return new Vec<Line>();
  }
  return vecOf<Line>([new Line(code, sinkHeld(vecOf([first, typeToString(self, object)])), 1)]);
}

/**
 * `tryGetPropertyAccessOrIdentifierToString`. `null` is the empty string. An element access's receiver is never a
 * `JsxNamespacedName`.
 */
function accessToString(self: Checker, file: FileId, expr: Node): Pinned<Buf> | null {
  const hir = checkerHir(self, file);
  const withKind = hir.withKind(expr);
  const data = hir.data(expr);
  if (withKind === Kind.PropertyAccessExpression) {
    const base = accessToString(self, file, hir.expression(expr));
    if (base === null) return null;
    // `entityNameToString`: the name as written.
    const name = pinned(declarationNameAt(self, file, hir.start(hir.withName(expr))));
    return concat(base.bytes(), letters("."), name.bytes());
  }
  if (withKind === Kind.ElementAccessExpression && data.kind === NodeDataKind.Expr) {
    const access = data.value;
    const base = accessToString(self, file, hir.expression(expr));
    if (base === null) return null;
    const kind = fileInCheckedKind(hir, access);
    if (kind.kind !== ExprKindTag.Index) return null;
    const index = kind.index;
    // `IsPropertyName`, `GetPropertyNameForPropertyNameNode`
    const withKind2 = hir.withKind(hir.child(index));
    const kind2 = hir.exprs[index].kind;
    let name: Pinned<Buf>;
    if (
      (withKind2 === Kind.Identifier && kind2.kind === ExprKindTag.Ident) ||
      (withKind2 === Kind.StringLiteral && kind2.kind === ExprKindTag.String)
    ) {
      const name2 = getValueOfExprKind(kind2);
      name = atomText(self, name2);
    } else if (withKind2 === Kind.PrivateIdentifier && kind2.kind === ExprKindTag.PrivateIdentifier) {
      const name2 = kind2.value;
      name = Buf.of(shapeWrittenName(self, name2));
    } else if (withKind2 === Kind.NumericLiteral && kind2.kind === ExprKindTag.Number) {
      const n = kind2.value;
      name = numberToString(hir.numbers[n]);
    } else {
      return null;
    }
    return concat(base.bytes(), letters("."), name.bytes());
  }
  if (withKind === Kind.Identifier && data.kind === NodeDataKind.Expr) {
    const identifier = data.value;
    const kind = hir.exprs[identifier].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (name !== empty) return atomText(self, name);
    }
    return null;
  }
  return null;
}

/** `getReducedApparentType` */
export function reducedApparentType(self: Checker, ty: TypeId): TypeId {
  "use inline";
  if (isPlainObjectType(self, ty)) return ty;
  return reducedApparentTypeOfOther(self, ty);
}

export function reducedApparentTypeOfOther(self: Checker, ty: TypeId): TypeId {
  const ty2 = reduced(self, ty);
  const apparent = apparentType(self, ty2);
  if (self.neverInProgress.length !== 0) reduceApparentTypeOfIntersectionInProgress(self, apparent);
  return reduced(self, apparent);
}

/**
 * True if `name` is a global `let`, `const`, class or enum (`SymbolFlagsBlockScoped`). Those aren't properties of
 * `globalThis`.
 */
export function isBlockScopedGlobal(self: Checker, name: SemaAtom): boolean {
  const sym = self.files.globals.get(name);
  return sym !== null && (self.files.flags(sym) & (SYM_FLAGS_BLOCK_SCOPED_VARIABLE | SYM_FLAGS_CLASS | SYM_FLAGS_ENUM)) !== 0;
}

/**
 * `getIndexInfosOfType`: the key type of each index signature of `ty`, which is an apparent type, and whether it's
 * readonly.
 */
function indexSignaturesOf(self: Checker, ty: TypeId): Vec<[TypeId, boolean]> {
  const parts = check_Parts(self, ty);
  const all = unionIndexInfos(self, parts).all();
  const vec = pinned(new Vec<[u32, boolean]>(64));
  vec.reserve(all.length);
  for (const item of all) vec.push([item.key, item.readonly]);
  return vec.moved();
}

/**
 * `getApplicableIndexInfo` among `infos`, falling back to the string index signature if none applies. Returns its
 * key type and whether it's readonly. `findApplicableIndexInfo`: the string index signature counts only if no
 * other applies, and several applicable signatures are combined into one with the key type `unknown`, readonly if
 * all of them are.
 */
function indexSignatureForKey(self: Checker, infos: Lasting<[TypeId, boolean][]>, key: TypeId): [TypeId, boolean] | null {
  let found: [TypeId, boolean] | null = null;
  for (const [to, isReadonly] of infos) {
    if (to !== TYPE_ID_STRING && isApplicableIndexType(self, key, to)) {
      const typeId: [TypeId, boolean] = found === null ? [to, isReadonly] : [TYPE_ID_UNKNOWN, found[1] && isReadonly];
      found = typeId;
    }
  }
  return found ?? infos.find(item => item[0] === TYPE_ID_STRING) ?? null;
}

/** `getApplicableIndexInfoForName(ty, name).isReadonly` */
export function isIndexInfoForNameReadonly(self: Checker, ty: TypeId, name: SemaAtom): boolean {
  "use inline";
  const infos = pinned(indexSignaturesOf(self, ty));
  const key = stringLiteral(self, name, false);
  const indexSignature = indexSignatureForKey(self, infos.all(), key);
  return indexSignature !== null && indexSignature[1];
}

/**
 * `isForInVariableForNumericPropertyNames`: `i` in `for (i in a) a[i]`, where `a` has numeric
 * property names.
 */
export function isForInVariableForNumericNames(self: Checker, file: FileId, index: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[index].kind;
  if (kind.kind !== ExprKindTag.Ident) return false;
  const name = kind.value;
  const symbol = symbolOfIdentifier(self, file, index, name);
  if (symbol === null) return false;
  if ((self.files.flags(symbol) & SYM_FLAGS_VARIABLE) === 0) return false;
  const child = hir.child(index);
  const node = hir.parent(hir.child(index));
  let child2: Node = child;
  let next: Node = node;
  while (nodeIsSome(next)) {
    const data = hir.data(next);
    if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ForIn) {
        const { expr, body } = kind;
        if (child2 === hir.node<StmtId>(body, stmtIdToNode)) {
          if (getForInVariableSymbol(self, file, s)?.equals(symbol) === true) {
            const over = self.getTypeOfExpression(file, expr);
            if (hasNumericPropertyNames(self, over)) return true;
          }
        }
      }
    }
    const nextParent = hir.parent(next);
    child2 = next;
    next = nextParent;
  }
  return false;
}

/** `getForInVariableSymbol` */
function getForInVariableSymbol(self: Checker, file: FileId, statement: StmtId): Sym | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.stmts[statement].kind;
  if (kind.kind !== StmtKindTag.ForIn) return null;
  const left = kind.left;
  const kind2 = hir.stmts[left].kind;
  if (kind2.kind === StmtKindTag.Var) {
    const declarations = kind2.value;
    const fromStart = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    if (fromStart >= end) return null;
    const name = hir.varDecls[varDeclIdFrom(fromStart)].pat;
    if (hir.pats[name].kind.kind !== PatKindTag.Ident) return null;
    // `getSymbolOfDeclaration`
    const declared = symbolIdSome(bound.patSymbol[name]);
    if (declared === null) return null;
    return self.files.sym(file, declared);
  }
  if (kind2.kind === StmtKindTag.Expr) {
    const e = kind2.value;
    if (!isParenthesized(hir, e)) {
      // `(i)` isn't an `Identifier`.
      const kind = hir.exprs[e].kind;
      if (kind.kind !== ExprKindTag.Ident) return null;
      const name = kind.value;
      return symbolOfIdentifier(self, file, e, name);
    }
  }
  return null;
}

/** `hasNumericPropertyNames` */
function hasNumericPropertyNames(self: Checker, ty: TypeId): boolean {
  const ty2 = reducedApparentType(self, ty);
  const list = pinned(indexSignaturesOf(self, ty2));
  if (list.length === 1 && list.room[0][0] === TYPE_ID_NUMBER) return true;
  return false;
}

/** `typeHasStaticProperty` */
function staticSideHas(self: Checker, instance: TypeId, name: SemaAtom): boolean {
  const instanceData = data(self, instance);
  if (instanceData.it.kind !== TypeDataKind.Ref) return false;
  const target = instanceData.it.target;
  if ((self.files.flags(target) & SYM_FLAGS_CLASS) === 0) return false;
  const statics = typeOfSymbol(self, target);
  // `IsStatic(prop.ValueDeclaration)`. `prototype`, the exports of a namespace merged with the class, and the
  // members of an interface that the class inherits from, aren't declared `static`.
  const ref = propRef(self, statics, name);
  if (ref === null) return false;
  const prop = ref[0];
  const valueDeclaration = valueDeclarationOfProp(self, prop);
  if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
    const file = valueDeclaration[0];
    const m = getValueOfDecl(valueDeclaration[1]);
    if ((checkerHir(self, file).members[m].flags & FLAGS_STATIC) !== 0) {
      return true;
    }
  }
  return false;
}

/** The suggested property: the one `GetSpellingSuggestion` selects. */
function spellingSuggestionForProperty(self: Checker, object: TypeId, name: SemaAtom, access: [FileId, ExprId] | null): SemaAtom | null {
  const text = atomWrittenName(check_Atoms(self).bytes(name));
  let access2: [FileId, ExprId, ExprId, Chain] | null;
  if (access !== null) {
    const file = access[0];
    const e = access[1];
    const kind = fileInCheckedKind(checkerHir(self, file), e);
    const fileId: [FileId, ExprId, ExprId, Chain] | null = kind.kind === ExprKindTag.Dot ? [file, e, kind.obj, kind.chain] : null;
    access2 = fileId;
  } else {
    access2 = null;
  }
  const candidates = pinned(new Vec<[[[u8, [boolean, u32, u32]], Bytes], u32]>());
  // `getPropertiesOfUnionOrIntersectionType`: for a union, the properties that all its members have, which are a
  // subset of the first member's. A member's index signatures may cover a property that only the next member
  // declares.
  for (const member of check_Parts(self, object)) {
    const member2 = apparentType(self, member);
    const members = checkerMembers(self, member2);
    if (members === null) break;
    for (const prop of members.resolved.shape.props) {
      const candidate = atomWrittenName(check_Atoms(self).bytes(prop.name));
      const isCandidate = !startsWith(candidate, SYMBOL_NAME_PREFIX) && isClose(text, candidate);
      // `isValidPropertyAccessForCompletions` comes before the names are compared. For a protected property it
      // requests the base types of the classes around the access.
      const requestsBaseTypes = access2 !== null && (prop.flags & PROP_FLAGS_PROTECTED) !== 0;
      if ((!isCandidate && !requestsBaseTypes) || (isUnion(self, object) && getPropertyOfType(self, object, prop.name) === null)) continue;
      let isWithinReach: boolean;
      if (access2 === null) {
        isWithinReach = true;
      } else {
        const file = access2[0];
        const e = access2[1];
        const obj = access2[2];
        const chain = access2[3];
        const valueDeclaration = valueDeclarationOfProp(self, prop);
        let isPrivateName: boolean;
        done2: {
          if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
            const f = valueDeclaration[0];
            const m = getValueOfDecl(valueDeclaration[1]);
            if (checkerHir(self, f).members[m].key.kind === PropKeyKind.Private) {
              isPrivateName = true;
              break done2;
            }
          }
          isPrivateName = false;
        }
        // `isPropertyAccessible`: a `#x` is accessible inside the class that declares it, but not in an
        // optional chain.
        if (isPrivateName) {
          isWithinReach = chain === Chain.No;
          if (isWithinReach) {
            const class_ = declaringClass(self, prop);
            isWithinReach =
              class_ !== null &&
              pinned(enclosingClasses(self, file, e))
                .all()
                .some(x => classSym(self, file, x).equals(class_));
          }
        } else {
          const isSuper = checkerHir(self, file).exprs[obj].kind.kind === ExprKindTag.Super;
          isWithinReach = checkPropertyAccessibilityAtLocation(
            self,
            file,
            checkerHir(self, file).node<ExprId>(e, exprIdToNode),
            { kind: ParentKind.Expr, value: e },
            new PropertyAccess(isSuper, false),
            object,
            prop.name,
            null,
          );
        }
      }
      if (!isCandidate || !isWithinReach) continue;
      // `compareSymbols` breaks ties between equally close candidates.
      candidates.push([[orderOfProperty(self, prop), candidate], prop.name]);
    }
    if (structured(self, members).indexInfos().length === 0) break;
  }
  const bytess = candidates.all();
  const nameRunes = pinned(runesOf(text));
  let bestDistance: number = Math.floor(+((nameRunes.length as number) * 0.4)) + 0.9;
  let best: [[[u8, [boolean, u32, u32]], Bytes], SemaAtom] | null = null;
  for (const candidate of bytess) {
    const distance = distanceOfCandidate([text, nameRunes.all()], candidate[0][1], bestDistance);
    if (distance === null) continue;
    if (distance < bestDistance) {
      bestDistance = distance as number;
      best = candidate;
    } else {
      const bytes: [[[u8, [boolean, u32, u32]], Bytes], SemaAtom] | null = best;
      let holds: boolean;
      if (bytes !== null) {
        const candidateBytes = candidate[0];
        const bytes2: [[u8, [boolean, u32, u32]], Bytes] = bytes[0];
        const pair = candidateBytes[0];
        const pair2 = bytes2[0];
        const x = pair[0];
        const x2 = pair2[0];
        const pair3 = pair[1];
        const pair4 = pair2[1];
        const x3 = pair3[0];
        const x4 = pair4[0];
        const x5 = pair3[1];
        const x6 = pair4[1];
        const x7 = pair3[2];
        const x8 = pair4[2];
        holds =
          (orderOf(x, x2) || bitOf(x3) - bitOf(x4) || orderOf(x5, x6) || orderOf(x7, x8) || orderOfBytes(candidateBytes[1], bytes2[1])) < 0;
      } else {
        holds = true;
      }
      if (holds) best = candidate;
    }
  }
  const bytes: [[[u8, [boolean, u32, u32]], Bytes], SemaAtom] | null = best;
  return bytes !== null ? bytes[1] : null;
}

/**
 * `GetErrorRangeForNode(suggestion.ValueDeclaration)` for the property `suggestion` of `object`.
 * `createUnionOrIntersectionProperty`: a property with different declarations in a union's members has no such
 * declaration.
 */
function spanOfSuggestedProperty(self: Checker, object: TypeId, suggestion: SemaAtom): [FileId, u32, u32] | null {
  let declared: [FileId, Decl] | null = null;
  for (const member of check_Parts(self, object)) {
    const member2 = apparentType(self, member);
    const ref = propRef(self, member2, suggestion);
    if (ref === null) continue;
    const prop = ref[0];
    const declaration = valueDeclarationOfProp(self, prop);
    if (declaration === null) continue;
    if (declared === null) declared = declaration as [u32, Decl] | null;
    const decl = declared!;
    if (!(decl[0] === declaration[0] && equalsDecl(decl[1], declaration[1]))) return null;
  }
  if (declared === null) return null;
  const [file, decl] = declared;
  const errorRange = errorRangeOfDeclaration(self, file, decl);
  if (errorRange === null) return null;
  const [start, end] = errorRange;
  return [file, start, end];
}

/** `GetErrorRangeForNode(symbol.ValueDeclaration)`, or `null` if `sym` has no value declaration. */
export function spanOfValueDeclaration(self: Checker, sym: Sym): [FileId, u32, u32] | null {
  const valueDeclaration = self.files.valueDeclaration(self.files.canonical(sym));
  if (valueDeclaration === null) return null;
  const [file, decl] = valueDeclaration;
  const errorRange = errorRangeOfDeclaration(self, file, decl);
  if (errorRange === null) return null;
  const [start, end] = errorRange;
  return [file, start, end];
}

/**
 * `getSymbolOfDeclaration(memberDecl).Declarations[0]` for the member `literalMember` of an object literal.
 * `combineSymbolTables`: the early bound symbol's declarations come first, so only a late bound member has to look
 * up the merged symbol.
 */
export function firstDeclarationOfLiteralMember(self: Checker, file: FileId, literalMember: PropId): PropId {
  if (checkerHir(self, file).props[literalMember].key.kind !== PropKeyKind.Computed)
    return checkerBound(self, file).firstDeclarationOfLiteralMember(literalMember);
  const firstDeclaration = firstDeclarationOfMember(self, file, { kind: DeclKind.Property, value: literalMember });
  if (firstDeclaration !== null && firstDeclaration[1].kind === DeclKind.Property) {
    const first = getValueOfDecl(firstDeclaration[1]);
    return first;
  }
  return literalMember;
}

/** The position of `Declarations[0]` of the symbol of `literalMember`, a member of an object literal. */
export function firstDeclarationPosOfLiteralProperty(self: Checker, file: FileId, literalMember: PropId): u32 {
  const hir = checkerHir(self, file);
  // `bindThisPropertyAssignment`: `this.name = value` in a member of the literal declares `name` among its
  // members.
  if (hir.isJs) {
    const all = listDeref<[FileId, Decl]>(declarationsOfMember(self, file, { kind: DeclKind.Property, value: literalMember }));
    const fileId = all.length > 0 ? all[0] : null;
    if (fileId !== null && fileId[1].kind === DeclKind.ThisProperty) {
      const first = getValueOfDecl(fileId[1]);
      return hir.exprs[first].pos;
    }
  }
  const first = firstDeclarationOfLiteralMember(self, file, literalMember);
  return hir.props[first].pos;
}

/**
 * `declareSymbol`: the type parameters of a class or an interface are among its `members`, so an instance member
 * with the same name as one is a later declaration of the same symbol.
 */
export function typeParameterMergedWithMember(self: Checker, file: FileId, member: MemberId, name: SemaAtom): [FileId, u32] | null {
  const { hir, bound } = treesOfAnyFile(self, file);
  const item = bound.memberOwner[member];
  let typeParams: Span<TypeParamId>;
  switch (item.kind) {
    case MemberOwnerKind.Class: {
      const c = item.value;
      typeParams = hir.classes[c].typeParams;
      break;
    }
    case MemberOwnerKind.Interface: {
      const i = item.value;
      typeParams = hir.interfaces[i].typeParams;
      break;
    }
    case MemberOwnerKind.None:
    case MemberOwnerKind.TypeLiteral:
      return null;
  }
  const from = typeParams.start;
  const end = (typeParams.start + typeParams.len) >>> 0;
  let own: u32 | null = null;
  for (let i = from; i < end; i++) {
    const item = typeParamIdFrom(i);
    if (hir.typeParams[item].name === name) {
      own = item;
      break;
    }
  }
  if (own === null) return null;
  return firstTypeParameterMergedWithMember(self, file, member, name, hir.typeParams[own].pos);
}

function firstTypeParameterMergedWithMember(
  self: Checker,
  file: FileId,
  member: MemberId,
  name: SemaAtom,
  ownPos: u32,
): [FileId, u32] | null {
  "use noinline";
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const item = bound.memberOwner[member];
  let symbol: SymbolId;
  switch (item.kind) {
    case MemberOwnerKind.Class: {
      const c = item.value;
      symbol = bound.classSymbol[c];
      break;
    }
    case MemberOwnerKind.Interface: {
      const i = item.value;
      symbol = bound.interfaceSymbol[i];
      break;
    }
    case MemberOwnerKind.None:
    case MemberOwnerKind.TypeLiteral:
      return null;
  }
  if ((hir.members[member].flags & FLAGS_STATIC) !== 0) return null;
  let first: [FileId, u32] | null | undefined;
  if (symbolIdIsSome(symbol)) {
    const declarations = files.declsOf(files.canonical(files.sym(file, symbol)));
    let found: [u32, u32] | null = null;
    for (const next of listDeref<[FileId, Decl]>(declarations)) {
      const f = ([file, declaration]: [FileId, Decl]): [FileId, u32] | null => {
        const fileHir = checkerHir(self, file);
        const typeParams = declTypeParamsOfClassOrInterface(declaration, fileHir);
        if (typeParams === null) return null;
        const from = typeParams.start;
        const end = (typeParams.start + typeParams.len) >>> 0;
        let found: u32 | null = null;
        for (let i = from; i < end; i++) {
          const item = typeParamIdFrom(i);
          if (fileHir.typeParams[item].name === name) {
            found = item;
            break;
          }
        }
        if (found === null) return null;
        return [file, fileHir.typeParams[found].pos];
      };
      const fileId = f(next);
      if (fileId !== null) {
        found = fileId;
        break;
      }
    }
    first = found;
  } else {
    first = undefined;
  }
  const fileId = first !== undefined ? first : null;
  return fileId ?? [file, ownPos];
}

/**
 * The position of `prop`'s first declaration, in `compareSymbols` order. A property without a declaration sorts
 * last.
 */
export function orderOfProperty(self: Checker, prop: Pinned<SemaTypesProp>): [u8, [boolean, u32, u32]] {
  const source = prop.source;
  let declared: [FileId, u32] | null;
  switch (source.kind) {
    case PropSourceKind.Literal: {
      const { first: file, second: literal } = source;
      declared = [file, firstDeclarationPosOfLiteralProperty(self, file, literal)];
      break;
    }
    case PropSourceKind.Symbol: {
      const symbol = source.value;
      const valueDeclaration = self.files.valueDeclaration(symbol);
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
        const file = valueDeclaration[0];
        const first = getValueOfDecl(valueDeclaration[1]);
        declared = typeParameterMergedWithMember(self, file, first, prop.name) ?? [file, checkerHir(self, file).members[first].namePos];
      } else if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ParameterProperty) {
        const file = valueDeclaration[0];
        const first = getValueOfDecl(valueDeclaration[1]);
        declared = [file, checkerHir(self, file).params[first].pos];
      } else if (
        valueDeclaration !== null &&
        (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)
      ) {
        const file = valueDeclaration[0];
        const first = getValueOfDecl(valueDeclaration[1]);
        declared = [file, checkerHir(self, file).exprs[first].pos];
      } else {
        // Not by symbol id, because the binder declares a block's functions before the rest of it.
        const all = listDeref<[FileId, Decl]>(self.files.declsOf(symbol));
        if (all.length > 0) {
          const x = all[0];
          const file = x[0];
          declared = [file, filesStartOfDeclaration(self.files, file, x[1])];
        } else {
          declared = null;
        }
      }
      break;
    }
    case PropSourceKind.Intersected: {
      const parts = source.second;
      if (parts.length !== 0) return orderOfProperty(self, parts[0]);
      declared = null;
      break;
    }
    case PropSourceKind.Copy: {
      const parts = source.second;
      if (parts.length !== 0) return orderOfProperty(self, parts[0]);
      declared = null;
      break;
    }
    case PropSourceKind.ReverseMapped: {
      const parts = source.second;
      if (parts.length !== 0) return orderOfProperty(self, parts[0]);
      declared = null;
      break;
    }
    case PropSourceKind.Mapped: {
      const all = prop.declaredByModifiersProperty();
      if (all.length > 0) {
        const first = all[0];
        return orderOfProperty(self, first);
      }
      return [1, [false, 0, 0]];
    }
    default:
      declared = null;
  }
  return declared !== null ? [0, positionInProgramOrder(self, declared[0], declared[1])] : [1, [false, 0, 0]];
}

/**
 * `getSuggestionForNonexistentIndexSignature`: true if `object` has a `get` or a `set` method that accepts the
 * key.
 */
function hasAccessorMethodFor(self: Checker, object: TypeId, key: TypeId, isWritten: boolean): boolean {
  const name = check_Atoms(self).lookup(isWritten ? letters("set") : letters("get"));
  if (name === null) return false;
  const propertyOfObjectType = getPropertyOfObjectType(self, object, name);
  if (propertyOfObjectType === null) return false;
  const [prop, mapper] = propertyOfObjectType;
  const ty = typeOfProp(self, prop, mapper);
  const sig = singleCallSignature(self, ty);
  if (sig === null) return false;
  const params = sigParams(self, sig);
  if (!(minArgumentCount(self, listDeref(params)) >= 1)) return false;
  const p = paramTypeAt(self, listDeref(params), 0);
  return p !== null && isAssignable(self, key, p);
}

/**
 * `checkVariableLikeDeclaration` for the binding element whose name is `element`, in `pattern`: "check
 * private/protected variable access".
 */
export function checkBindingElementAccessibility(self: Checker, file: FileId, pattern: PatId, element: PatId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // "Missing array binding elements have no name"
  if (hir.pats[element].kind.kind === PatKindTag.Missing) return;
  const parentType = typeForBindingElementParent(self, file, element, pattern);
  // `PropertyNameOrName`, if that isn't a pattern, and its `getLiteralTypeFromPropertyName`.
  const kind = hir.pats[element].kind as PatKind;
  const ownName: [TypeId, u32] | null =
    kind.kind === PatKindTag.Ident ? [stringLiteral(self, kind.value, false), hir.pats[element].pos] : null;
  const item = bound.patParent[element];
  let name: [TypeId, u32] | null;
  if (item.kind === PatParentKind.Prop && hir.patProps[item.second].keyPos !== hir.pats[element].pos) {
    const p = item.second;
    const literalType = literalTypeFromPropertyName(self, file, hir.patProps[p].key, hir.patProps[p].nameKind, hir.patProps[p].keyPos);
    name = literalType !== null ? [literalType, hir.patProps[p].keyPos] : null;
  } else {
    name = ownName;
  }
  if (name === null) return;
  const [exprType, atName] = name;
  const nameText = propertyNameOfType(self, exprType);
  if (nameText === null) return;
  if (getPropertyOfType(self, parentType, nameText) === null) return;
  const initializer = patParentInitializer(bound.patParent[pattern], hir);
  const isSuper = exprIdIsSome(initializer) && hir.exprs[initializer].kind.kind === ExprKindTag.Super;
  // `GetRootDeclaration`: the location the access is checked from.
  const boundItem = bound.patParent[rootPattern(bound, pattern)];
  let at: Parent;
  if (boundItem.kind === PatParentKind.Var) {
    at = { kind: ParentKind.VarInit, value: boundItem.value };
  } else if (boundItem.kind === PatParentKind.Param) {
    const param = boundItem.value;
    at = { kind: ParentKind.ParamDefault, value: param };
  } else {
    return;
  }
  const errorNode = (c: Checker): [FileId, u32, u32] => [file, atName, endOfNameAt(c, file, atName)];
  const x = bound.patParent[element];
  const bindingElement =
    x.kind === PatParentKind.Prop
      ? hir.node<PatPropId>(x.second, patPropIdToNode)
      : x.kind === PatParentKind.Elem
        ? hir.node<PatElemId>(x.second, patElemIdToNode)
        : hir.parent(hir.node<PatId>(element, patIdToNode));
  checkPropertyAccessibilityAtLocation(self, file, bindingElement, at, new PropertyAccess(isSuper, false), parentType, nameText, errorNode);
}

/** `reportNonexistentProperty`. `e` is the `a.b` whose name is at `start`, or the `#b` at `start`. */
export function reportNonexistentProperty(
  self: Checker,
  file: FileId,
  e: ExprId,
  name: SemaAtom,
  start: u32,
  containing: TypeId,
  isUncheckedJs: boolean,
): void {
  // `NodeCheckFlagsTypeChecked`: the error is already being built.
  const result = self.reportingNonexistent.all().find(item => item[0] === file && item[1] === e) ?? null;
  if (result !== null) {
    const depth = result[2];
    discardTaskUnlessFirstAt(self, depth);
    return;
  }
  // `typeToStringEx` returns "?" and `addDiagnostic` discards the diagnostic. TypeScript 7.0 never reports it
  // after that, so what it prints depends on which file or statement gets here first. 7.1 always reports it. So
  // nothing that was evaluated for the type being printed is cached: not the access, and not the call, array or
  // object around it. The walk of its file evaluates them again and reports.
  if (self.serializationLevel >= MAX_SERIALIZATION_LEVEL) {
    noteErrorIn(self, file);
    const innermost = Math.max(self.frames.length - 1, 0);
    const floor = self.printingFloors.length > 0 ? self.printingFloors.room[self.printingFloors.length - 1] : innermost;
    markTaintedFrom(self, Math.min(floor, innermost));
    return;
  }
  const created = self.nonExistentProperties.insert([file, e], false);
  if (created === true) {
    self.nonExistentProperties.insert([file, e], true);
    return;
  }
  const at = spanOfToken(self, file, start);
  // The first message stays as it is, unless a query in progress drops it.
  if (created !== null && !self.isInFlowLoop()) {
    const reporteds = self.reported.all();
    let reported: Pinned<Reported> | null = null;
    for (const reported2 of reporteds) {
      let holds: boolean = reported2.file === at[0] && reported2.start === at[1];
      if (holds) {
        switch (reported2.code as u32) {
          case 2339:
          case 2550:
          case 2551:
          case 2568:
          case 2576:
          case 2812:
            holds = true;
            break;
          default:
            holds = false;
        }
      }
      if (holds) {
        reported = reported2;
        break;
      }
    }
    const reported2: Pinned<Reported> | null = reported;
    if (reported2 !== null) {
      const first = pinned(reported2.clone());
      addDiagnostic(self, first);
      return;
    }
    // A query that has stored its result has reported it.
    const querys = self.task.diagnostics.all();
    if (self.task.file === file) {
      let holds: boolean = false;
      for (const [, it] of querys) {
        let holds2: boolean = it.file === at[0] && it.start === at[1];
        if (holds2) {
          switch (it.code as u32) {
            case 2339:
            case 2550:
            case 2551:
            case 2568:
            case 2576:
            case 2812:
              holds2 = true;
              break;
            default:
              holds2 = false;
          }
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
      if (holds) {
        self.nonExistentProperties.insert([file, e], true);
        return;
      }
    }
  }
  self.reportingNonexistent.push([file, e, self.stack.length]);
  const dropped = pinned(saveDropsReported(self));
  // In tsgo printing a type can close a cycle, so the first time this message is built `withPrinter` isn't a
  // barrier for cycle detection. If the message was dropped along with a result that wasn't cached, it's built
  // again here, which tsgo never has to do. That second time (`reprinting`) its types are printed behind the
  // barrier and don't count as a serialization level.
  const reprinting = self.reprinting;
  self.reprinting = created !== null;
  const missing = pinned(declarationNameAt(self, file, start));
  // The static side and the promised type are queried for a `#x` by its source text, which isn't any property's
  // name.
  const isPrivate = check_Atoms(self).isPrivateName(name);
  // `TypeFlagsPrimitive`: `boolean`, and an enum, which is the union of its members.
  const containingParts = check_Parts(self, containing);
  const held = containingParts.length > 0 ? data(self, containingParts[0]) : null;
  let isEnum: boolean;
  if (held !== null && (held.it.kind === TypeDataKind.EnumLit || held.it.kind === TypeDataKind.Enum)) {
    const member =
      held.it.kind === TypeDataKind.EnumLit ? held.it.member : held.it.kind === TypeDataKind.Enum ? held.it.symbol : unreachable();
    isEnum = enumTypeOfMember(self, member) === containing;
  } else {
    isEnum = false;
  }
  let chain: Pinned<Reported> | null = null;
  let memberContainer = memberContainerOfType(self, containing);
  if (!isPrivate && !checkerIsBoolean(self, containing) && !isEnum && isUnion(self, containing)) {
    for (const subtype of check_Parts(self, containing)) {
      const apparent = apparentType(self, subtype);
      if (typeOfProperty(self, apparent, name) === null) {
        const args: Arg = { kind: ArgKind.Bytes, value: missing.bytes() };
        const args2: Arg = { kind: ArgKind.Type, value: subtype };
        chain = newDiagnosticChain(self, null, at, 2339, [args, args2]);
        memberContainer = memberContainerOfType(self, subtype);
        break;
      }
    }
  }
  const container = reduced(self, containing);
  const container2 = pinned(typeToString(self, container));
  const args: Arg = { kind: ArgKind.Bytes, value: missing.bytes() };
  const args2: Arg = { kind: ArgKind.Bytes, value: container2.bytes() };
  const apparent = apparentType(self, containing);
  let diagnostic: Pinned<Reported>;
  if (!isPrivate && staticSideHas(self, containing, name)) {
    const member = pinned(concat(container2.bytes(), letters("."), missing.bytes()));
    const args3: Arg = { kind: ArgKind.Bytes, value: member.bytes() };
    diagnostic = newDiagnosticChain(self, chain, at, 2576, [args, args2, args3]);
  } else if (isPropertyOfPromisedType(self, containing, name)) {
    const diagnostic2 = pinned(newDiagnosticChain(self, chain, at, 2339, [args, args2]));
    diagnostic2.addRelatedInfo(newDiagnostic(self, at, 2773, []));
    diagnostic = diagnostic2;
  } else {
    const lib = libraryWithProperty(self, apparent, name);
    if (lib !== null) {
      const args3: Arg = { kind: ArgKind.Text, value: lib };
      diagnostic = newDiagnosticChain(self, chain, at, 2550, [args, args2, args3]);
    } else {
      const suggestedSymbol = suggestedSymbolForNonexistentProperty(self, file, e, name, apparent);
      if (suggestedSymbol !== null) {
        const [suggestion, declaredAt] = suggestedSymbol;
        const suggested = pinned(nameOfUnreadProperty(self, suggestion));
        const args3: Arg = { kind: ArgKind.Bytes, value: suggested.bytes() };
        const code = isUncheckedJs ? 2568 : 2551;
        const diagnostic2 = pinned(newDiagnosticChain(self, chain, at, code, [args, args2, args3]));
        if (declaredAt !== null) {
          const declared = pinned(newDiagnostic(self, declaredAt, 2728, [{ kind: ArgKind.Bytes, value: suggested.bytes() }]));
          diagnostic2.addRelatedInfo(declared);
        }
        diagnostic = diagnostic2;
      } else {
        const chain2 = elaborateNeverIntersection(self, chain, at, containing);
        const code = containerSeemsToBeEmptyDomElement(self, containing) ? 2812 : 2339;
        diagnostic = newDiagnosticChain(self, chain2, at, code, [args, args2]);
      }
    }
  }
  diagnostic.subject = memberContainer as DiagnosticSubject;
  if (self.reportingNonexistent.length > 0) self.reportingNonexistent.pop();
  self.reprinting = reprinting;
  // A query re-entered while building the message is no reason to roll back the message.
  restoreDropsReported(self, dropped);
  const reported = self.reported.length;
  addErrorOrSuggestion(self, !isUncheckedJs || diagnostic.code !== 2568, diagnostic);
  // `NodeCheckFlagsTypeChecked`: tsgo reports once per node. If it reports while analyzing a loop, with the types
  // collected so far, that report stands, and the walk doesn't report again with the final type.
  if (self.isInFlowLoop()) {
    logReportedInFlowLoop(self, reported, file, e);
    self.nonExistentProperties.insert([file, e], true);
  }
}

/**
 * `getSuggestedSymbolForNonexistentProperty` for the name in `e` and the apparent type that lacks it. Returns the
 * suggested property and `GetErrorRangeForNode` of its `ValueDeclaration`. Inaccessible properties are skipped
 * only for a property access expression, which the `a.b` of `typeof a.b` in a type isn't.
 */
function suggestedSymbolForNonexistentProperty(
  self: Checker,
  file: FileId,
  e: ExprId,
  name: SemaAtom,
  apparent: TypeId,
): [SemaAtom, [FileId, u32, u32] | null] | null {
  const isAccess = fileInCheckedKind(checkerHir(self, file), e).kind === ExprKindTag.Dot && !checkerBound(self, file).isInTypeQuery(e);
  const inspected = reduced(self, apparent);
  const suggestion = spellingSuggestionForProperty(self, inspected, name, isAccess ? [file, e] : null);
  if (suggestion === null) return null;
  return [suggestion, spanOfSuggestedProperty(self, inspected, suggestion)];
}

/** `containerSeemsToBeEmptyDomElement` */
function containerSeemsToBeEmptyDomElement(self: Checker, containing: TypeId): boolean {
  // `everyContainedType`: the members of a union or an intersection.
  const containingData = data(self, containing);
  const typeIds: Lasting<TypeId[]> =
    containingData.it.kind === TypeDataKind.Union || containingData.it.kind === TypeDataKind.Intersection
      ? containingData.it.value
      : [containing];
  let hasDomLib: boolean = !self.p.files.options.hasDomLib();
  if (hasDomLib) {
    const found = typeIds.every(item => {
      const it = data(self, item).it;
      if (!(it.kind === TypeDataKind.Ref && atomIsSome(self.files.symbol(it.target).name))) return false;
      const target = it.target;
      // A class expression may be unnamed.
      const name = check_Atoms(self).bytes(self.files.symbol(target).name);
      return (
        isText(name, "EventTarget") ||
        isText(name, "Node") ||
        isText(name, "Element") ||
        (startsWithText(name, "HTML") && endsWithText(name, "Element"))
      );
    });
    hasDomLib = found;
  }
  return hasDomLib && isEmptyObjectType(self, containing);
}

/** `GetPromisedTypeOfPromise`: true if the promised type of `containing` has `name`, so an `await` is missing. */
function isPropertyOfPromisedType(self: Checker, containing: TypeId, name: SemaAtom): boolean {
  // It's queried for a `#x` by its source text, which isn't any property's name.
  if (check_Atoms(self).isPrivateName(name)) return false;
  const globalRef = isGlobalRef(self, containing, KNOWN_Promise, 1);
  const promised = globalRef !== null && globalRef.length === 1 ? globalRef[0] : thenableValue(self, containing);
  if (promised !== null) {
    const promised3 = apparentType(self, promised);
    return getPropertyOfType(self, promised3, name) !== null;
  }
  return false;
}

/**
 * `getSuggestedLibForNonExistentProperty`: the library version that added `name` to `apparent`. It's keyed by the
 * type's symbol, whatever kind of type that is.
 */
function libraryWithProperty(self: Checker, apparent: TypeId, name: SemaAtom): string | null {
  const apparentData = data(self, apparent);
  let container: Sym;
  if (apparentData.it.kind === TypeDataKind.Ref) {
    container = apparentData.it.target;
  } else if (
    apparentData.it.kind === TypeDataKind.Anon &&
    (apparentData.it.origin.kind === OriginKind.Module ||
      apparentData.it.origin.kind === OriginKind.Namespace ||
      apparentData.it.origin.kind === OriginKind.ClassStatic ||
      apparentData.it.origin.kind === OriginKind.Function ||
      apparentData.it.origin.kind === OriginKind.EnumObject)
  ) {
    const s =
      apparentData.it.origin.kind === OriginKind.Module
        ? apparentData.it.origin.value
        : apparentData.it.origin.kind === OriginKind.Namespace
          ? apparentData.it.origin.module
          : apparentData.it.origin.kind === OriginKind.ClassStatic
            ? apparentData.it.origin.value
            : apparentData.it.origin.kind === OriginKind.Function
              ? apparentData.it.origin.value
              : apparentData.it.origin.kind === OriginKind.EnumObject
                ? apparentData.it.origin.value
                : unreachable();
    container = s;
  } else {
    return null;
  }
  const container2 = self.files.symbol(container).name;
  if (atomIsNone(container2)) return null;
  const container3 = check_Atoms(self).bytes(container2);
  const missing = check_Atoms(self).bytes(name);
  let found: [string, Lasting<[string, Lasting<string[]>][]>] | null = null;
  for (const item of LIBRARY_FEATURES) {
    const ty = item[0];
    if (isText(container3, ty)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const features = found[1];
  const featuresFound =
    features.find(([, props]) => {
      return props.some(x => isText(missing, x));
    }) ?? null;
  return featuresFound !== null ? featuresFound[0] : null;
}

/** `elaborateNeverIntersection` */
export function elaborateNeverIntersection(
  self: Checker,
  chain: Pinned<Reported> | null,
  at: [FileId, u32, u32],
  ty: TypeId,
): Pinned<Reported> | null {
  if (!isIntersection(self, ty) || !isNeverIntersection(self, ty)) return chain;
  const neverIntersection = whyNeverIntersection(self, ty);
  if (neverIntersection === null) return chain;
  const [code, prop] = neverIntersection;
  const typeText = pinned(typeToStringWithoutReduction(self, ty));
  const args: Arg = { kind: ArgKind.Bytes, value: typeText.bytes() };
  const args2: Arg = { kind: ArgKind.Prop, value: prop };
  return newDiagnosticChain(self, chain, at, code, [args, args2]);
}

/** The classes enclosing `e`, innermost first. */
export function enclosingClasses(self: Checker, file: FileId, e: ExprId): Vec<ClassId> {
  const hir = checkerHir(self, file);
  return classesFrom(hir, hir.getContainingClass(hir.node<ExprId>(e, exprIdToNode)));
}

/** `class`, then `GetContainingClass` applied repeatedly. */
function classesFrom(hir: Pinned<FileInInArena>, class_: Node): Vec<ClassId> {
  "use inline";
  const classes = pinned(new Vec<u32>(64));
  while (nodeIsSome(class_)) {
    classes.push(hir.classOf(class_));
    class_ = hir.getContainingClass(class_);
  }
  return classes.moved();
}

function innermostClassAround(hir: Pinned<FileInInArena>, parent: Parent): Node {
  return parent.kind === ParentKind.Expr
    ? hir.getContainingClass(hir.node<ExprId>(parent.value, exprIdToNode))
    : hir.findAncestor(hir.node<Parent>(parent, parentToNode), n => kindIsClassLike(hir.withKind(n)));
}

const FEW_MEMBERS: u32 = 32;

/** The member of `class_` that `this.#name` refers to. */
function privateMember(self: Checker, file: FileId, class_: ClassId, name: SemaAtom): MemberId | null {
  const known = self.privateMembers;
  const of = self.classOfPrivateMembers;
  if (of[0] !== file || of[1] !== class_) {
    const hir = checkerHir(self, file);
    const { start, len } = hir.classes[class_].members;
    self.classOfPrivateMembers = [file, class_];
    known.clear();
    for (const isStatic of [true, false] as const) {
      for (let i = len; i > 0; i--) {
        const m = memberIdFrom((start + i - 1) >>> 0);
        const { key, flags } = hir.members[m];
        if (key.kind === PropKeyKind.Private && ((flags & FLAGS_STATIC) !== 0) === isStatic) known.insert(key.value, m);
      }
    }
  }
  return known.get(name);
}

/**
 * `lookupSymbolForPrivateIdentifierDeclaration`: the class enclosing the `a.#b` at `e` that declares `#b`, and the
 * declaration. Instance members take precedence.
 */
export function lookupSymbolForPrivateIdentifierDeclaration(
  checker: Checker,
  file: FileId,
  e: ExprId,
  name: SemaAtom,
): [ClassId, MemberId] | null {
  const hir = checkerHir(checker, file);
  const class_ = arenaFewMapGet(checkerBound(checker, file).privateClass, e, u32Cmp);
  if (class_ === null) return null;
  const self = hir.classes[class_].members;
  if (self.len > FEW_MEMBERS) {
    const member = privateMember(checker, file, class_, name);
    return member !== null ? [class_, member] : null;
  }
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let found: u32 | null = null;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    if (
      equalsPropKey(hir.members[m].key, { kind: PropKeyKind.Private, value: name }) &&
      ((hir.members[m].flags & FLAGS_STATIC) !== 0) === false
    ) {
      found = m;
      break;
    }
  }
  const result = found;
  let memberId: MemberId | null;
  if (result !== null) {
    memberId = result;
  } else {
    const self2 = hir.classes[class_].members;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    let found: u32 | null = null;
    for (let i = fromStart; i < end; i++) {
      const m = memberIdFrom(i);
      if (
        equalsPropKey(hir.members[m].key, { kind: PropKeyKind.Private, value: name }) &&
        ((hir.members[m].flags & FLAGS_STATIC) !== 0) === true
      ) {
        found = m;
        break;
      }
    }
    memberId = found;
  }
  if (memberId === null) return null;
  return [class_, memberId];
}

/** The class that declares the first property of `ty` whose private name has the same source text as `name`. */
function classOfPrivateProperty(self: Checker, ty: TypeId, name: SemaAtom): [FileId, ClassId] | null {
  const ty2 = apparentType(self, ty);
  const data2 = data(self, ty2);
  if (data2.it.kind === TypeDataKind.Union) {
    const parts = data2.it.value;
    // A property common to all members is declared by a single class.
    const all = parts;
    if (all.length === 0) return null;
    const first = classOfPrivateProperty(self, all[0], name);
    if (first === null) return null;
    const all2 = parts;
    return allFrom(1, all2.length, i => {
      const p = all2[i];
      const fileId = classOfPrivateProperty(self, p, name);
      return fileId !== null && fileId[0] === first[0] && fileId[1] === first[1];
    })
      ? first
      : null;
  }
  const atoms = check_Atoms(self);
  const sourceName = atomWrittenName(atoms.bytes(name));
  const members2 = checkerMembers(self, ty2);
  if (members2 === null) return null;
  for (const prop of members2.resolved.shape.props) {
    if (!isSame(atomWrittenName(atoms.bytes(prop.name)), sourceName)) continue;
    const valueDeclaration = valueDeclarationOfProp(self, prop);
    if (!(valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member)) continue;
    const file = valueDeclaration[0];
    const m = getValueOfDecl(valueDeclaration[1]);
    const x = checkerBound(self, file).memberOwner[m];
    if (x.kind !== MemberOwnerKind.Class) continue;
    const c = x.value;
    const member = checkerHir(self, file).members[m];
    // Static private members aren't inherited.
    let isInheritedStatic: boolean = (member.flags & FLAGS_STATIC) !== 0;
    if (isInheritedStatic) {
      const it = data(self, ty2).it;
      const holds =
        it.kind === TypeDataKind.Anon && it.origin.kind === OriginKind.ClassStatic && it.origin.value.equals(classSym(self, file, c));
      isInheritedStatic = !holds;
    }
    if (member.key.kind === PropKeyKind.Private && !isInheritedStatic) return [file, c];
  }
  return null;
}

/**
 * `checkPrivateIdentifierPropertyAccess` for the `a.#b` at `e`, whose name is at `start`. `lexical` is the result
 * of `lookupSymbolForPrivateIdentifierDeclaration`.
 */
export function checkPrivateIdentifierPropertyAccess(
  checker: Checker,
  file: FileId,
  e: ExprId,
  left: TypeId,
  name: SemaAtom,
  start: u32,
  lexical: [ClassId, MemberId] | null,
): boolean {
  const fileId = classOfPrivateProperty(checker, left, name);
  if (fileId === null) return false;
  const [declaredIn, typeClass] = fileId;
  const hir = checkerHir(checker, file);
  const at = spanOfToken(checker, file, start);
  const diagName = pinned(declarationNameAt(checker, file, start));
  // `FindAncestor(lexicalClass, n == typeClass)`
  if (lexical !== null) {
    const [lexicalClass, shadowing] = lexical;
    if (declaredIn === file) {
      const all = classesEnclosingPrivateName(checker, file, e).all();
      let found: boolean = false;
      let skips = true;
      for (const item of all) {
        if (skips && item !== lexicalClass) continue;
        skips = false;
        if (item === typeClass) {
          found = true;
          break;
        }
      }
      if (found) {
        // Private names with the same source text get a distinct name per class.
        const atoms = check_Atoms(checker);
        const sourceName = atomWrittenName(atoms.bytes(name));
        const self = hir.classes[typeClass].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        let suggestion2: u32 | null = null;
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          const key = hir.members[m].key;
          if (key.kind === PropKeyKind.Private && isSame(atomWrittenName(atoms.bytes(key.value)), sourceName)) {
            suggestion2 = m;
            break;
          }
        }
        const args: Arg = { kind: ArgKind.Bytes, value: diagName.bytes() };
        const shadowing2 = spanOfToken(checker, file, hir.members[shadowing].namePos);
        const shadowing3 = pinned(newDiagnostic(checker, shadowing2, 18017, [args]));
        const suggestion = suggestion2 !== null ? spanOfToken(checker, file, hir.members[suggestion2].namePos) : null;
        const suggestion3: Pinned<Reported> | null = suggestion !== null ? newDiagnostic(checker, suggestion, 18018, [args]) : null;
        const diagnostic = errorAt(checker, at, 18014, [args, { kind: ArgKind.Type, value: left }]);
        diagnostic.addRelatedInfo(shadowing3);
        if (suggestion3 !== null) diagnostic.addRelatedInfo(suggestion3);
        return true;
      }
    }
  }
  const class_ = classSym(checker, declaredIn, typeClass);
  const args: Arg = { kind: ArgKind.Bytes, value: diagName.bytes() };
  const args2: Arg = { kind: ArgKind.Sym, value: class_ };
  if (lexical === null) earlyErrorAt(checker, at, 18013, [args, args2]);
  else errorAt(checker, at, 18013, [args, args2]);
  return true;
}

/**
 * `getContainingClassExcludingClassDecorators`, then `GetContainingClass` applied repeatedly: the classes in which
 * the private name of `e`, an `a.#b`, is resolved.
 */
export function classesEnclosingPrivateName(self: Checker, file: FileId, e: ExprId): Vec<ClassId> {
  const hir = checkerHir(self, file);
  return classesFrom(hir, hir.getContainingClassExcludingClassDecorators(hir.node<ExprId>(e, exprIdToNode)));
}

/** `IsWriteAccess` */
function isWriteAccess(self: Checker, file: FileId, e: ExprId): boolean {
  return checkerBound(self, file).isWriteAccess(checkerHir(self, file), e);
}

/**
 * `getDeclarationModifierFlagsFromSymbolEx`: the setter's modifiers for a write access, otherwise the getter's,
 * otherwise the value declaration's.
 */
export function getDeclarationModifierFlagsFromSymbolEx(self: Checker, prop: Pinned<SemaTypesProp>, writing: boolean): Flags {
  const declaration = valueDeclaration(prop);
  const source = prop.source;
  if (declaration !== null && declaration.kind === PropSourceKind.Symbol) {
    const sym = declaration.value;
    const files = self.files;
    let symbolFlags: u32;
    let valueDeclaration: [u32, Decl] | null;
    if (files.symbol(sym).name === computed) {
      const mergedSymbol: [SymFlags, [FileId, Decl] | null, List<[FileId, Decl]>] = mergedSymbolOfProperty(self, sym);
      const flags = mergedSymbol[0];
      const declaration: [FileId, Decl] | null = mergedSymbol[1];
      symbolFlags = flags;
      valueDeclaration = declaration;
    } else {
      symbolFlags = files.flags(sym);
      valueDeclaration = files.valueDeclaration(sym);
    }
    let flags: Flags;
    done2: {
      if (
        valueDeclaration !== null &&
        (valueDeclaration[1].kind === DeclKind.Member || valueDeclaration[1].kind === DeclKind.ParameterProperty)
      ) {
        const f = valueDeclaration[0];
        const declaration = valueDeclaration[1];
        if ((symbolFlags & SYM_FLAGS_ACCESSOR) !== 0) {
          // Only accessors need the declaration list, because the accessor in use determines the flags.
          const declared = pinned(membersOfSymbol(self, sym));
          const result = declared.all().find(item => checkerHir(self, item[0]).members[item[1]].kind === MemberKind.Setter) ?? null;
          const setter = result !== null && writing ? result : null;
          const accessor =
            setter !== null
              ? setter
              : (declared.all().find(item => checkerHir(self, item[0]).members[item[1]].kind === MemberKind.Getter) ?? null);
          if (accessor !== null) {
            const f2 = accessor[0];
            const m = accessor[1];
            flags = checkerHir(self, f2).members[m].flags;
          } else if (accessor === null && declaration.kind === DeclKind.ParameterProperty) {
            const p = declaration.value;
            flags = checkerHir(self, f).params[p].flags;
          } else if (accessor === null && declaration.kind === DeclKind.Member) {
            const m = declaration.value;
            flags = checkerHir(self, f).members[m].flags;
          } else {
            flags = 0;
          }
          break done2;
        }
      }
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ParameterProperty) {
        const f = valueDeclaration[0];
        const p = getValueOfDecl(valueDeclaration[1]);
        flags = checkerHir(self, f).params[p].flags;
      } else if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
        const f = valueDeclaration[0];
        const m = getValueOfDecl(valueDeclaration[1]);
        flags = checkerHir(self, f).members[m].flags;
      } else if (
        valueDeclaration !== null &&
        (valueDeclaration[1].kind === DeclKind.ThisProperty || valueDeclaration[1].kind === DeclKind.Expando)
      ) {
        const f = valueDeclaration[0];
        const first = getValueOfDecl(valueDeclaration[1]);
        // JSDoc modifiers of the first assignment.
        flags = fileInJsdocModifiersOf(checkerHir(self, f), first);
      } else {
        return 0;
      }
    }
    // Accessibility modifiers only apply to class members.
    const accessibility = FLAGS_PRIVATE | FLAGS_PROTECTED | FLAGS_PUBLIC;
    if ((flags & accessibility) !== 0 && declaringClassOfSymbol(self, sym) === null) return (flags & ~accessibility) >>> 0;
    return flags;
  }
  if (declaration === null && source.kind === PropSourceKind.Intersected) {
    const parts = source.second;
    const parts2 = pinned(vecOf(parts.slice()));
    return modifierFlagsOfSyntheticProperty(self, parts2.all());
  }
  return 0;
}

/**
 * `getDeclarationModifierFlagsFromSymbolEx` under `CheckFlagsSynthetic`: private if one of `parts` is, else public
 * if one is, else protected. Static if one is.
 */
function modifierFlagsOfSyntheticProperty(self: Checker, parts: Lasting<Pinned<SemaTypesProp>[]>): Flags {
  let some: Flags = 0;
  let isPublic: boolean = false;
  for (const part of parts) {
    const modifiers = getDeclarationModifierFlagsFromSymbolEx(self, part, false);
    some = (some | modifiers) >>> 0;
    isPublic ||= (modifiers & (FLAGS_PRIVATE | FLAGS_PROTECTED)) === 0;
  }
  const access = (some & FLAGS_PRIVATE) !== 0 ? FLAGS_PRIVATE : isPublic ? 0 : FLAGS_PROTECTED;
  return (access | (some & FLAGS_STATIC)) >>> 0;
}

/** `getPropertyOfObjectType` */
export function getPropertyOfObjectType(self: Checker, ty: TypeId, name: SemaAtom): [Pinned<SemaTypesProp>, MapperId] | null {
  "use inline";
  if ((checkerFlags(self, ty) & OBJECT) === 0) return null;
  return propRef(self, ty, name);
}

/** `checkPropertyAccessibility` for the `a.b` at `e`, whose name is at `namePos`. */
export function checkPropertyAccessibility(
  self: Checker,
  file: FileId,
  e: ExprId,
  isSuper: boolean,
  containing: TypeId,
  name: SemaAtom,
  namePos: u32,
): void {
  const at: Parent = { kind: ParentKind.Expr, value: e };
  const writing = isWriteAccess(self, file, e);
  const errorNode = (c: Checker): [FileId, u32, u32] => spanOfRight(c, file, name, namePos);
  checkPropertyAccessibilityAtLocation(
    self,
    file,
    checkerHir(self, file).node<ExprId>(e, exprIdToNode),
    at,
    new PropertyAccess(isSuper, writing),
    containing,
    name,
    errorNode,
  );
}

/**
 * True if the property `name` of the union `containing` has been made of a property of each member, none of which
 * `MAY_BE_OUT_OF_REACH`. Each `x.m()` behind n assignments of n classes to `x` would look `m` up in all of them again.
 */
function hasUnionPropertyWithinReach(self: Checker, containing: TypeId, name: SemaAtom): boolean {
  const holder = self.p.unionProperties.lookUp(self.task, [containing, name]);
  if (!(holder !== undefined && holder !== null)) return false;
  const holderData = data(self, holder);
  if (holderData.it.kind !== TypeDataKind.Synth) return false;
  const shape = holderData.it.value;
  const propSource = shape.props.length > 0 ? shape.props.room[0].source : null;
  if (!(propSource !== null && propSource.kind === PropSourceKind.Intersected)) return false;
  const whole = propSource.first;
  const parts = propSource.second;
  return (
    whole === containing &&
    parts.length === check_Parts(self, containing).length &&
    parts.every(x => {
      return x.source.kind !== PropSourceKind.Intersected && (x.flags & PROP_FLAGS_MAY_BE_OUT_OF_REACH) === 0;
    })
  );
}

/**
 * `checkPropertyAccessibilityAtLocation` for the property `name` of `containing`, accessed at `location`, inside
 * the node that `at` represents (`Parent.Expr(e)` means by `e` itself). `errorNode` returns the error position
 * and is only called if there's an error.
 */
export function checkPropertyAccessibilityAtLocation(
  self: Checker,
  file: FileId,
  location: Node,
  at: Parent,
  access: PropertyAccess,
  containing: TypeId,
  name: SemaAtom,
  errorNode: ((a: Checker) => [FileId, u32, u32]) | null,
): boolean {
  const { isSuper, writing } = access;
  if (!isSuper && hasUnionPropertyWithinReach(self, containing, name)) return true;
  // `forEachProperty`: a property of a union or an intersection is composed of the members' properties.
  const parts = pinned(new Vec<Pinned<SemaTypesProp>>(64));
  // The properties of the members themselves. An intersection inside a union contributes a single property.
  const constituents = pinned(new Vec<Pinned<SemaTypesProp>>(64));
  for (const member of check_Parts(self, containing)) {
    const member2 = apparentType(self, member);
    const ref = propRef(self, member2, name);
    if (ref === null) return true;
    const prop = ref[0];
    constituents.push(prop);
    forEachProperty(prop, p => {
      parts.push(p);
    });
  }
  if (parts.length === 0) return true;
  const first = parts.room[0];
  // Every `a.b` reaches this point. `PropFlags` has the modifiers of the declaration that represents a property.
  if (!isSuper && !parts.all().some(x => (x.flags & PROP_FLAGS_MAY_BE_OUT_OF_REACH) !== 0)) return true;
  // `markPropertyAsReferenced` comes before every `checkPropertyAccessibility`. Only an `a.b`
  // can be a write-only access.
  if (
    errorNode !== null &&
    (first.flags & PROP_FLAGS_PRIVATE) !== 0 &&
    first.source.kind === PropSourceKind.Symbol &&
    first.source.value.file !== file
  ) {
    const data2 = checkerHir(self, file).data(location);
    const nodeForCheckWriteOnly = data2.kind === NodeDataKind.Expr ? data2.value : null;
    markPropertyAsReferenced(self, file, containing, name, nodeForCheckWriteOnly);
  }
  const hidden = FLAGS_PRIVATE | FLAGS_PROTECTED;
  // If they all share one declaration, its modifiers and its parent are used.
  const declared = propWithSharedValueDeclaration(constituents.all());
  const isDeclaredOnce = parts.length === 1 || declared !== null;
  const first2 = declared ?? first;
  const flags = isDeclaredOnce
    ? getDeclarationModifierFlagsFromSymbolEx(self, first2, writing)
    : modifierFlagsOfSyntheticProperty(self, constituents.all());
  const isStatic = (flags & FLAGS_STATIC) !== 0;
  if (isSuper) {
    if ((flags & FLAGS_ABSTRACT) !== 0) {
      const class_2 = declaringClass(self, first2);
      const class_: TypeId | null = class_2 !== null ? declDeclaredType(self, class_2) : null;
      return reportInaccessible(self, errorNode, 2513, first2, class_ !== null ? [class_] : []);
    }
    // In JavaScript, so is a property declared by `this.name = value`.
    if (!isStatic) {
      const props = parts.all();
      let found: boolean = false;
      for (const prop of props) {
        const source = prop.source;
        if (source.kind === PropSourceKind.Symbol) {
          const sym = source.value;
          const found2 = listDeref<[FileId, Decl]>(self.files.declsOf(sym)).some(([f, decl]) => {
            const decl2 = decl;
            if (decl2.kind === DeclKind.Member) {
              const m = decl2.value;
              // `isClassInstanceProperty`: a field is set on the instance and doesn't exist on the parent's prototype. An
              // `accessor` does.
              const member = checkerHir(self, f).members[m];
              return (
                member.kind === MemberKind.Property &&
                (member.flags & FLAGS_ACCESSOR) === 0 &&
                checkerBound(self, f).memberOwner[m].kind === MemberOwnerKind.Class
              );
            }
            if (decl2.kind === DeclKind.Expando || decl2.kind === DeclKind.ThisProperty) {
              const e = decl2.value;
              return assignmentDeclarationKind(checkerHir(self, f), e).kind === JsDeclarationKindTag.ThisProperty;
            }
            return false;
          });
          if (found2) {
            found = true;
            break;
          }
        }
      }
      if (found) return reportInaccessible(self, errorNode, 2855, first2, []);
    }
  }
  const hir = checkerHir(self, file);
  // "Referencing abstract properties within their own constructors is not allowed"
  if (
    (flags & FLAGS_ABSTRACT) !== 0 &&
    (first2.flags & PROP_FLAGS_METHOD) === 0 &&
    (hir.isThisProperty(location) ||
      isThisInitializedObjectBindingExpression(hir, location) ||
      (hir.withKind(hir.parent(location)) === Kind.ObjectBindingPattern &&
        isThisInitializedDeclaration(hir, hir.parent(hir.parent(location)))))
  ) {
    const class_ = declaringClass(self, first2);
    if (class_ !== null && isNodeUsedDuringClassInitialization(hir, location)) {
      // `symbolHasNonMethodDeclaration`
      if (errorNode !== null) {
        errorAt(self, errorNode(self), 2715, [
          { kind: ArgKind.Prop, value: first2 },
          { kind: ArgKind.Sym, value: class_ },
        ]);
      }
      return false;
    }
  }
  if ((flags & hidden) === 0) return true;
  const enclosing = pinned(new Vec<Sym>(64));
  for (let class_ = innermostClassAround(hir, at); nodeIsSome(class_); class_ = hir.getContainingClass(class_)) {
    enclosing.push(classSym(self, file, hir.classOf(class_)));
  }
  if ((flags & FLAGS_PRIVATE) !== 0) {
    // With several declarations, it reduces an intersection to `never` and isn't a property of a union.
    const class_2 = declaringClass(self, first2);
    const declaring: Sym | null = class_2 !== null && isDeclaredOnce ? class_2 : null;
    if (!(declaring !== null && !enclosing.all().some(other => other.equals(declaring)))) return true;
    const class_ = declDeclaredType(self, declaring);
    return reportInaccessible(self, errorNode, 2341, first2, [class_]);
  }
  if (isSuper) return true;
  // `isClassDerivedFromDeclaringClasses`: the classes that declare the protected ones among `parts`.
  const declaring = pinned(new Vec<Sym>());
  for (const part of parts.all()) {
    if ((getDeclarationModifierFlagsFromSymbolEx(self, part, writing) & FLAGS_PROTECTED) !== 0) {
      const class_ = declaringClass(self, part);
      if (class_ === null) return true;
      declaring.push(class_);
    }
  }
  // The innermost enclosing class that is, or derives from, each of `declaring`.
  let enclosingClass: Sym | null = null as Sym | null;
  for (const class_ of enclosing.all()) {
    const declaredType = declDeclaredType(self, class_);
    if (declaring.all().every(x => hasBase(self, declaredType, x))) {
      enclosingClass = class_ as Sym | null;
      break;
    }
  }
  // `getEnclosingClassFromThisParameter`: it's also enough if the function's `this` type, declared or contextual,
  // is an instance of such a class.
  if (enclosingClass === null && !isStatic) {
    const func = thisContainerFrom(self, file, at);
    if (func !== null && !(func instanceof ThrownClassIdAndBool)) {
      const sig = sigOfFn(self, file, func);
      const declaredThis = sigThisType(self, sig);
      let this_: TypeId | null;
      if (declaredThis !== null && data(self, declaredThis).it.kind === TypeDataKind.TypeParam) {
        // The constraint, if the declared type is a type parameter.
        this_ = constraintOfTypeParam(self, declaredThis);
      } else if (declaredThis !== null) {
        this_ = declaredThis;
      } else {
        // `getContextualThisParameterType`
        const owner = checkerBound(self, file).fns[func].owner;
        if (owner.kind === FnOwnerKind.Expr) {
          const owner2 = owner.value;
          this_ = contextualThisParameterType(self, file, func, owner2);
        } else {
          this_ = null;
        }
      }
      if (this_ !== null) {
        const this2 = this_;
        const data2 = data(self, this2);
        if (data2.it.kind === TypeDataKind.Ref) {
          const target = data2.it.target;
          if (declaring.all().every(x => hasBase(self, this2, x))) enclosingClass = target;
        }
      }
    }
  }
  const isApparentType = at.kind === ParentKind.Expr && exprIdIsSome(at.value) && hir.node<ExprId>(at.value, exprIdToNode) === location;
  // For `a.b` the caller passes `getApparentType`. For a pattern it passes the destructured
  // type. If an intersection has members with a `this` type, its apparent type is a new
  // intersection without an alias, but `apparentType` returns the original intersection.
  if (enclosingClass === null) {
    // `getDeclaringClass`: a property synthesized from several declarations has no parent.
    const sym = declaringClass(self, first2);
    const class_: Sym | null = sym !== null && isDeclaredOnce ? sym : null;
    const class2 =
      class_ !== null
        ? declDeclaredType(self, class_)
        : class_ === null && isApparentType
          ? apparentTypeOfIntersection(self, containing)
          : containing;
    return reportInaccessible(self, errorNode, 2445, first2, [class2]);
  }
  if (isStatic) return true;
  // Access is also allowed only through an instance of that class, and a union isn't one
  // (`hasBaseType`). `this is X` narrows `this` to `this & X`, whose apparent type is the
  // intersection of the class and `X`.
  const through = isDeferred(self, containing)
    ? baseConstraint(self, containing)
    : isApparentType
      ? apparentTypeOfIntersection(self, containing)
      : containing;
  if (hasBase(self, through, enclosingClass)) return true;
  const class_ = declDeclaredType(self, enclosingClass);
  return reportInaccessible(self, errorNode, 2446, first2, [class_, through]);
}

/** `if errorNode != nil { c.error_at(errorNode, .., c.symbolToString(prop), ..) }; return false` */
function reportInaccessible(
  self: Checker,
  errorNode: ((a: Checker) => [FileId, u32, u32]) | null,
  code: u32,
  prop: Pinned<SemaTypesProp>,
  types: Lasting<TypeId[]>,
): boolean {
  if (errorNode !== null) {
    const args = pinned(new Vec<Arg>(64));
    args.push({ kind: ArgKind.Prop, value: prop });
    for (const type2 of types) args.push({ kind: ArgKind.Type, value: type2 });
    errorAt(self, errorNode(self), code, args.all());
  }
  return false;
}

/** `isThisInitializedObjectBindingExpression` */
function isThisInitializedObjectBindingExpression(hir: Pinned<FileInInArena>, node: Node): boolean {
  const withKind = hir.withKind(node);
  if (!(withKind === Kind.ShorthandPropertyAssignment || withKind === Kind.PropertyAssignment)) return false;
  const data = hir.data(hir.parent(hir.parent(node)));
  if (data.kind === NodeDataKind.Expr) {
    const e = data.value;
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255 && hir.withKind(hir.child(kind.value)) === Kind.ThisKeyword) return true;
  }
  return false;
}

/** `isThisInitializedDeclaration` */
function isThisInitializedDeclaration(hir: Pinned<FileInInArena>, node: Node): boolean {
  return hir.withKind(node) === Kind.VariableDeclaration && hir.withKind(hir.initializer(node)) === Kind.ThisKeyword;
}

/** `isNodeUsedDuringClassInitialization` */
function isNodeUsedDuringClassInitialization(hir: Pinned<FileInInArena>, node: Node): boolean {
  const semaNodeNode = hir.findAncestorOrQuit(node, element => {
    const kind = hir.withKind(element);
    const holds = kind === Kind.Constructor && holdsFor(hir.functionOf(element), id => hir.fns[id].body.kind !== FnBodyKind.None);
    if (holds || kind === Kind.PropertyDeclaration) return { kind: ControlFlowKind.Break, value: true };
    if (kindIsClassLike(kind) || kindIsFunctionLikeDeclaration(kind)) return { kind: ControlFlowKind.Break, value: false };
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return nodeIsSome(semaNodeNode);
}

/** True if a `PrivateIdentifier` starts at `pos` and its `node.Text()` is `#constructor`. */
function isPrivateConstructorName(text: Bytes, pos: u32): boolean {
  return pos < text.length && text[pos] === ch("#") && isText(cowDeref_U8s(unescapedIdentifier(spansWordAt(text, pos + 1))), "constructor");
}
