"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { nextPowerOfTwo } from "../../../rust/integers.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { type Aim, type One, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, reversePart, searchBy, sortPart, vecCopied } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray, u64, wrapU64 } from "dough";
import { Places } from "../../ahead.ts";
import { contains, split } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfClassIdAndAtomAtom, OfUsizeAndFlowId } from "../../common/manuals.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse, withAtMost } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { LocalKey } from "../../model/std/thread/local.ts";
import {
  ATOM_NONE,
  type Intern,
  KNOWN_arguments,
  KNOWN_default,
  KNOWN_this,
  OfU32,
  type SemaAtom,
  anonymous_function,
  assignment_declaration,
  atomIsNone,
  atomIsSome,
  call_signature,
  computed,
  construct_signature,
  constructor_declaration,
  empty,
  export_equals,
  exports,
  global,
  global_augmentation,
  index_signature,
  missing,
  module,
  numberToString,
  object_literal,
  prototype as atomPrototype,
  push,
  type_literal,
  unshift,
} from "../atom.ts";
import { State } from "./binder/runtime-hooks.ts";
import { isFieldMovedByLegacyDecorators } from "./decorator-metadata.ts";
import {
  type BindOptions,
  BoundInGrowable,
  type ClassOwner,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FLOW_ID_NONE,
  FLOW_NO_CLAUSE,
  type Flow,
  type FlowId,
  FlowKind,
  type FlowTarget,
  FlowTargetKind,
  FnInfo,
  type FnOwner,
  FnOwnerKind,
  type GrowingDecls,
  GrowingDeclsKind,
  GrowingSymbol,
  type InferPosition,
  InferPositionKind,
  JsDeclarationKindTag,
  type MemberOwner,
  MemberOwnerKind,
  ModuleInstanceState,
  type PackedParent,
  type Parent,
  ParentKind,
  type PatParent,
  PatParentKind,
  Redeclaration,
  SCOPE_ID_NONE,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_ALIAS_EXCLUDES,
  SYM_FLAGS_ASSIGNED,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE_EXCLUDES,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CLASS_EXCLUDES,
  SYM_FLAGS_CONST,
  SYM_FLAGS_CONST_ENUM,
  SYM_FLAGS_CONST_ENUM_EXCLUDES,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_ENUM_MEMBER_EXCLUDES,
  SYM_FLAGS_EXPORT_ONLY,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_EXCLUDES,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE_EXCLUDES,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_INTERFACE_EXCLUDES,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_MODULE_MEMBER,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_NAMESPACE_MODULE,
  SYM_FLAGS_OBJECT_LITERAL,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_PARAMETER_EXCLUDES,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_PROPERTY_EXCLUDES,
  SYM_FLAGS_REGULAR_ENUM,
  SYM_FLAGS_REGULAR_ENUM_EXCLUDES,
  SYM_FLAGS_REPLACEABLE_BY_METHOD,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_TYPE_ALIAS_EXCLUDES,
  SYM_FLAGS_TYPE_LITERAL,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_TYPE_PARAMETER_EXCLUDES,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  SYM_FLAGS_VALUE_MODULE_EXCLUDES,
  SYM_FLAGS_VARIABLE,
  Scope,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  TABLE_ID_NONE,
  type TableId,
  UNREACHABLE,
  assignmentDeclarationKind,
  bitOfNestedName,
  definePropertyCall,
  findCommonjsIndicator,
  flagsOfMember,
  flagsOfProperty,
  flowIdIsNone,
  flowIdIsSome,
  growingDeclsPush,
  measureFlow,
  moduleInstanceStateCmp,
  packedParentFrom,
  parentFrom,
  patParentInitializer,
  replacesValueDeclaration,
  scopeIdIsNone,
  scopeIdIsSome,
  stringLiteralText,
  symbolIdCmp,
  symbolIdIsNone,
  symbolIdIsSome,
  tableIdIsNone,
  tableIdIsSome,
  withLenOfFlow,
  withStartOfFlow,
} from "./index.ts";
import { NO_FUNCTION } from "./parents.ts";
import { PrivateReference, RuntimeInput, compute, hasImplicitBlock } from "./runtime.ts";
import { Spans, skipTriviaBack } from "../check/spans.ts";
import { DefineRootKind, type PathInPlace } from "../fold/inputs.ts";
import {
  BinOp,
  CLASS_ID_NONE,
  type CaseId,
  Chain,
  type ClassId,
  type DecoratorOwner,
  DecoratorOwnerKind,
  type Diagnostic,
  ENUM_ID_NONE,
  EXPR_ID_NONE,
  type Enum,
  type ExportSpecId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CLASS_ELEMENT,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STATIC,
  FN_ID_NONE,
  FileKind,
  type Flags,
  type FnBody,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  IdList,
  ImportEqualsTargetKind,
  type JsDocTypeOwner,
  JsDocTypeOwnerKind,
  type Jsx,
  Keyword,
  MEMBER_ID_NONE,
  type MemberId,
  MemberKind,
  type ModifierId,
  ModifierKindTag,
  type ModuleId,
  ModuleNameKind,
  OfExprId,
  PAT_ID_NONE,
  PROP_ID_NONE,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  Span,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  ThrownExprId,
  TupleMemberType,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  type VarDeclId,
  VarKind,
  caseIdFrom,
  classIdIsNone,
  classIdIsSome,
  enumMemberIdFrom,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  expressionIsAlias,
  fileInAttributesOfImportType,
  fileInBranches,
  fileInFindModifier,
  fileInIdAt,
  fileInJsdocType,
  fileInListAt,
  fileInModifierList,
  fileInNamePos,
  fileInParamModifiers,
  fileInSplitThisParameter_InArena,
  fileInStmtModifiers,
  fileInTemplateOf,
  fileInTypeArgsOfImportCall,
  fnIdIsNone,
  fnIdIsSome,
  hasExportDeclarations,
  importSpecIdFrom,
  isBigintLiteralAt,
  isDottedName,
  isEntityNameExpression,
  isIntrinsicJsxName,
  isNestedNamespace,
  isParenthesized,
  isPrivateNameAt,
  isSignedNumericLiteral,
  isStringOrNumericLiteralLike,
  listAtIsEmpty,
  memberIdFrom,
  memberIdIsNone,
  memberIdIsSome,
  modifierIdFrom,
  narrowableReferenceStep,
  paramIdFrom,
  paramIdIsNone,
  paramIdIsSome,
  patElemIdFrom,
  patIdIsSome,
  patPropIdFrom,
  propIdCmp,
  propIdFrom,
  propIdIsNone,
  propIdIsSome,
  specifierKindIsDynamic,
  stmtIdFrom,
  stmtIdIsSome,
  tupleElemIdFrom,
  typeNodeIdCmp,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
  varDeclIdFrom,
  varDeclIdIsSome,
} from "../hir.ts";
import { EXPR_FLAGS_PRIVATE_NAME, fileInCheckedKind, fileInExprFlags } from "../hir/expr-flags.ts";
import { fileInHasTypescriptSemantics, fileInIsModuleFor } from "../hir/runtime-syntax.ts";
import { type FileInInArena, Kind, type Node, NodeDataKind, Part, fnIdToNode, nodeIsNone, nodePart_205, propIdToNode } from "../node.ts";
import { numberRepeated, sharedSortUnstableByKey } from "../util.ts";
import { DEFAULT_THREAD_STACK_SIZE } from "../../threading/thread-pool.ts";
import type { Shelf } from "../../../rust/shelves.ts";
import type { Shelves } from "../../model/sema/hir.ts";
import { holdScraps, releaseScraps } from "../../../rust/scraps.ts";

let BUFFERS_HERE: PerThread<Pinned<LocalKey<Pinned<Buffers> | null>> | null> = null;

function BUFFERS(): Pinned<LocalKey<Pinned<Buffers> | null>> {
  return (BUFFERS_HERE ??= pinned(new LocalKey<Pinned<Buffers> | null>(__RUST_STD_INTERNAL_INIT())));
}

class RecentlyResolved implements Value {
  readonly all: Inline<Lasting<[ScopeId, SemaAtom, SymbolId | null][]>, 256> = new Array<[u32, u32, u32 | null]>(256).fill([0, 0, null]);
}

let recentlyResolvedHere: PerThread<Pinned<RecentlyResolved> | null> = null;

/** A label while the file is being bound. */
class Label implements Value {
  constructor(
    /** Its antecedents. */
    readonly edges: Inline<Pinned<Vec<FlowId>>>,
    /** No antecedent has a higher id. */
    public highestEdge: FlowId,
    /** How many of `edges`, from the first on, are in `Binder.edgesOfLongLabels`. */
    public indexedEdges: u32,
    /** Its flow node, created once something follows it. */
    public node: FlowId,
    public isLoop: boolean,
  ) {}

  moved(): Label {
    return new Label(this.edges.moved(), this.highestEdge, this.indexedEdges, this.node, this.isLoop);
  }

  become(this: Pinned<Label>, other: Label): void {
    this.edges.become(other.edges);
    this.highestEdge = other.highestEdge;
    this.indexedEdges = other.indexedEdges;
    this.node = other.node;
    this.isLoop = other.isLoop;
  }
}

/**
 * A scope's names, or a symbol's exports or members, while the file is being bound. Most tables
 * have only a few names, which are stored inline and searched linearly.
 */
class Table implements Value {
  constructor(
    readonly few: Inline<Pinned<Vec<[SemaAtom, SymbolId]>>>,
    /** Replaces `few` once there are more than `Table.FEW` names. */
    public many: Pinned<Names> | null,
  ) {}

  moved(): Table {
    return new Table(this.few.moved(), this.many);
  }

  become(this: Pinned<Table>, other: Table): void {
    this.few.become(other.few);
    this.many = other.many;
  }

  static default(): Table {
    return new Table(new Vec<[u32, u32]>(), null);
  }

  get(this: Pinned<Table>, name: SemaAtom): SymbolId | null {
    "use inline";
    const many = this.many;
    if (many === null) {
      const result = this.few.all().find(item => item[0] === name) ?? null;
      return result !== null ? result[1] : null;
    }
    return many.get(name);
  }

  containsKey(this: Pinned<Table>, name: SemaAtom): boolean {
    "use inline";
    return this.get(name) !== null;
  }

  /**
   * Returns the symbol that the name mapped to before. `spare` has empty maps that kept their
   * capacity.
   */
  insert(this: Pinned<Table>, name: SemaAtom, symbol: SymbolId, spare: Pinned<Records<Names>>): SymbolId | null {
    const many = this.many;
    if (many !== null) return many.insert(name, symbol);
    const all = this.few.all();
    let found: Aim<[u32, u32]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i][0] === name) {
        found = oneOf(all, i);
        break;
      }
    }
    const entry = found;
    if (entry !== null) {
      const old = aimed<[u32, u32]>(entry)[1];
      aim<[u32, u32]>(entry, [aimed<[u32, u32]>(entry)[0], symbol]);
      return old;
    }
    if (this.few.length < TABLE_FEW) {
      this.few.push([name, symbol]);
      return null;
    }
    const names: Pinned<Names> | null = spare.length > 0 ? spare.pop() : null;
    const many2 = names ?? pinned(Names.default());
    for (const entry of all) many2.insert(entry[0], entry[1]);
    this.few.length = 0;
    many2.insert(name, symbol);
    this.many = many2;
    return null;
  }

  insertAbsent(this: Pinned<Table>, name: SemaAtom, symbol: SymbolId, spare: Pinned<Records<Names>>): void {
    "use inline";
    if (this.many === null && this.few.length < TABLE_FEW) {
      this.few.push([name, symbol]);
      return;
    }
    this.insert(name, symbol, spare);
  }

  extend(this: Pinned<Table>, entries: Pinned<Vec<[SemaAtom, SymbolId]>>, spare: Pinned<Records<Names>>): void {
    "use inline";
    const all = entries.all();
    for (const [name, symbol] of all) this.insert(name, symbol, spare);
  }

  len(this: Pinned<Table>): usize {
    "use inline";
    return this.entries().length;
  }

  entries(this: Pinned<Table>): Lasting<[SemaAtom, SymbolId][]> {
    "use inline";
    const many = this.many;
    if (many === null) return this.few.all();
    return many.entries.all();
  }
}

class Names implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<[SemaAtom, SymbolId]>>>,
    readonly slots: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Names {
    return new Names(this.entries.moved(), this.slots.moved());
  }

  become(this: Pinned<Names>, other: Names): void {
    this.entries.become(other.entries);
    this.slots.become(other.slots);
  }

  static default(): Names {
    "use inline";
    return new Names(new Vec<[u32, u32]>(), new Vec<u32>());
  }

  firstSlot(this: Pinned<Names>, name: SemaAtom): usize {
    "use inline";
    const hash: u64 = wrapU64(u64(name) * 0x9e3779b97f4a7c15n) >> 32n;
    return (int(hash) & wrappingSub(this.slots.length, 1)) >>> 0;
  }

  get(this: Pinned<Names>, name: SemaAtom): SymbolId | null {
    let at: usize = this.firstSlot(name);
    for (;;) {
      if (at >= this.slots.length) return null;
      const at3 = this.slots.room[at];
      if (at3 >= this.entries.length) return null;
      const entry = this.entries.room[at3];
      if (entry[0] === name) return entry[1];
      at = (at + 1) & (this.slots.length - 1);
    }
  }

  insert(this: Pinned<Names>, name: SemaAtom, symbol: SymbolId): SymbolId | null {
    if ((this.entries.length + 1) * 2 > this.slots.length) this.grow();
    let at: usize = this.firstSlot(name);
    for (;;) {
      const at2 = this.slots.room[at];
      if (at2 >= this.entries.length) {
        this.slots.room[at] = this.entries.length;
        this.entries.push([name, symbol]);
        return null;
      }
      if (this.entries.room[at2][0] === name) {
        const old = this.entries.room[at2][1];
        this.entries.room[at2] = [this.entries.room[at2][0], symbol];
        return old;
      }
      at = (at + 1) & (this.slots.length - 1);
    }
  }

  grow(this: Pinned<Names>): void {
    "use cold";
    const slotCount = Math.max(this.slots.length * 2, NAMES_FEWEST_SLOTS);
    this.slots.length = 0;
    this.slots.resize(slotCount, NAMES_NO_ENTRY);
    const end = this.entries.length;
    for (let index = 0; index < end; index++) {
      let at: usize = this.firstSlot(this.entries.room[index][0]);
      while (this.slots.room[at] !== NAMES_NO_ENTRY) at = ((at + 1) & (slotCount - 1)) >>> 0;
      this.slots.room[at] = index;
    }
  }

  clear(this: Pinned<Names>): void {
    "use inline";
    this.entries.length = 0;
    this.slots.length = 0;
  }
}

const NAMES_FEWEST_SLOTS: usize = 32;

const NAMES_NO_ENTRY: u32 = 0xffffffff;

function __RUST_STD_INTERNAL_INIT(): Pinned<Buffers> | null {
  return null;
}

const TABLE_FEW: usize = 8;

/**
 * Set in the placeholder id of a label while the file is being bound. The remaining bits are its
 * index in `Binder.labelEdges`.
 */
const PENDING: u32 = (1 << 31) >>> 0;

/** `isReplaceableByMethod` of `declareSymbolEx` */
const enum IsReplaceableByMethod {
  No,
  Yes,
}

/** `isComputedName` of `declareSymbolEx` */
const enum IsComputedName {
  No,
  Yes,
}

/**
 * Lists that one binder run leaves for the next run on the thread. They're empty but keep their
 * capacity.
 */
export class Buffers implements Value {
  constructor(
    public b: BoundInGrowable,
    readonly tables: Inline<Pinned<Records<Table>>>,
    readonly spareNames: Inline<Pinned<Records<Names>>>,
    readonly statementLists: Inline<Pinned<Vec<IdList<StmtId>>>>,
    readonly idents: Inline<Pinned<Vec<[ExprId, ScopeId]>>>,
    readonly assigned: Inline<Pinned<Vec<ExprId>>>,
    readonly expandoAssignments: Inline<Pinned<Vec<[ExprId, ScopeId]>>>,
    readonly containingClasses: Inline<Pinned<Vec<ClassId>>>,
    readonly returns: Inline<Pinned<Vec<u32>>>,
    readonly yields: Inline<Pinned<Vec<u32>>>,
    readonly labelEdges: Inline<Pinned<Records<Label>>>,
  ) {}

  static default(): Buffers {
    "use inline";
    return new Buffers(
      BoundInGrowable.default(),
      /* tables */ new Records<Table>(),
      /* spareNames */ new Records<Names>(),
      /* statementLists */ new Vec<IdList<StmtId>>(),
      /* idents */ new Vec<[u32, u32]>(),
      /* assigned */ new Vec<u32>(),
      /* expandoAssignments */ new Vec<[u32, u32]>(),
      /* containingClasses */ new Vec<u32>(),
      /* returns */ new Vec<u32>(),
      /* yields */ new Vec<u32>(),
      /* labelEdges */ new Records<Label>(),
    );
  }
}

export function takeBuffers(): Pinned<Buffers> {
  const localkey = BUFFERS();
  const old = localkey.value;
  localkey.value = null;
  return old ?? pinned(Buffers.default());
}

export function returnBuffers(buffers: Pinned<Buffers>): void {
  "use inline";
  const localkey = BUFFERS();
  localkey.value = buffers;
}

export function replaceBuffers(buffers: Pinned<Buffers> | null): Pinned<Buffers> | null {
  "use inline";
  const localkey = BUFFERS();
  const old = localkey.value;
  localkey.value = buffers;
  return old;
}

function fill<T_>(list: Pinned<Vec<T_>>, len: usize, value: T_): void {
  "use inline";
  list.length = 0;
  if (len !== 0) {
    makeRoom(list, len, len);
    list.resize(len, value);
  }
}

function fillOn<T_>(shelf: Pinned<Shelf<T_>> | null, list: Pinned<Vec<T_>>, len: usize, value: T_): void {
  "use inline";
  if (shelf !== null) {
    list.length = 0;
    list.moveTo(shelf.take(len));
  }
  fill(list, len, value);
}

/** For an empty list, which is about to get `likely` items and hardly more than `most`. */
function makeRoom<T_>(list: Pinned<Vec<T_>>, likely: usize, most: usize): void {
  "use inline";
  if (list.capacity() < most) {
    // To grow it would copy the whole block, which makes all of it resident.
    list.become(new Vec<T_>());
    list.reserve(most);
  }
}

/** For an empty list, which is about to get `likely` items and hardly more than `most`. */
function makeRoom_BinderTable(list: Pinned<Records<Table>>, likely: usize, most: usize): void {
  "use inline";
  if (list.capacity() < most) {
    // To grow it would copy the whole block, which makes all of it resident.
    list.become(new Records<Table>());
    list.reserve(most);
  }
}

function hasDecoratedStatements(f: Pinned<FileInInArena>): boolean {
  return f.modifiersOfStmts.some(x => {
    return fileInModifierList(f, x[1]).some(x2 => {
      return x2.kind.kind === ModifierKindTag.Decorator;
    });
  });
}

function hasRepeatedName(names: Lasting<SemaAtom[]>): boolean {
  "use inline";
  for (let index = 0; index < names.length; index++) {
    const name = names[index];
    for (let i = 0; i < index; i++) {
      const earlier = names[i];
      if (earlier === name) return true;
    }
  }
  return false;
}

export class Binder implements Value {
  constructor(
    readonly f: Pinned<FileInInArena>,
    readonly options: BindOptions,
    readonly atoms: Intern,
    /** `bindBelowDefines` */
    readonly namesInPlace: Lasting<PathInPlace[]>,
    public b: BoundInGrowable,
    readonly tables: Inline<Pinned<Records<Table>>>,
    /** For `Table.insert`. */
    readonly spareNames: Inline<Pinned<Records<Names>>>,
    public scope: ScopeId,
    /** The enclosing statement lists (file, namespaces, blocks), innermost last. */
    readonly statementLists: Inline<Pinned<Vec<IdList<StmtId>>>>,
    /** Identifiers to resolve once everything is declared. */
    readonly idents: Inline<Pinned<Vec<[ExprId, ScopeId]>>>,
    /** Identifiers that are assigned to. */
    readonly assigned: Inline<Pinned<Vec<ExprId>>>,
    /**
     * `bindExpandoPropertyAssignment`: `a.b = c`, `a[b] = c` and, in JavaScript,
     * `Object.defineProperty(a, "b", c)`, each with its enclosing scope.
     */
    readonly expandoAssignments: Inline<Pinned<Vec<[ExprId, ScopeId]>>>,
    public flow: FlowId,
    /**
     * `bindChildren`: the start of the statement, declaration or expression being bound is
     * reachable. Its control flow effects are then recorded even if control becomes unreachable
     * inside it, as in `x = (() => { throw e })()`.
     */
    public isReached: boolean,
    /** The nodes being bound are added to `uncheckedExprs` and `uncheckedTypes`. */
    public isUnchecked: boolean,
    /** Until the file is finished, `start` of a label's flow node identifies its entry here. */
    readonly labelEdges: Inline<Pinned<Records<Label>>>,
    /** An index in `labelEdges` and an antecedent of that label. See `Label.indexedEdges`. */
    readonly edgesOfLongLabels: Inline<Pinned<HashSet<[usize, FlowId], typeof OfUsizeAndFlowId>>>,
    readonly privateNamesOfClasses: Inline<Pinned<HashSet<[ClassId, SemaAtom], typeof OfClassIdAndAtomAtom>>>,
    /** `FlowFlagsReferenced`, one bit per flow node. */
    readonly referenced: Inline<Pinned<Vec<u64>>>,
    /** The start flow node for functions without a body, where no outer narrowing applies. */
    public startOfSignatures: FlowId,
    public breakTarget: FlowId,
    public continueTarget: FlowId,
    public returnTarget: FlowId,
    /** The scope that declares the `infer` type parameters of the `extends` type being visited. */
    public inferScope: ScopeId,
    public exceptionTarget: FlowId,
    /**
     * `hasFlowEffects`: an assignment or a transfer of control has occurred since this was last
     * reset.
     */
    public hasFlowEffects: boolean,
    /**
     * `inAssignmentPattern`: the node about to be bound is part of the left side of a
     * destructuring assignment.
     */
    public inAssignmentPattern: boolean,
    public trueTarget: FlowId,
    public falseTarget: FlowId,
    public preSwitch: FlowId,
    /**
     * The name, the targets of `break` and `continue` with that label, and whether either has been
     * seen.
     */
    readonly labels: Inline<Pinned<Vec<[SemaAtom, FlowId, FlowId, boolean]>>>,
    public curFn: FnId,
    /**
     * The class member whose type or initializer is being visited, with no function and no type
     * literal in between.
     */
    public curMember: MemberId,
    /** `thisContainer`, if it's a class member. */
    public thisMember: MemberId,
    /** `thisContainer`, if it's an object literal's method or accessor. */
    public thisProperty: PropId,
    /** `GetContainingClass`, applied repeatedly to the node being bound. The innermost is the last. */
    readonly containingClasses: Inline<Pinned<Vec<ClassId>>>,
    /** The node being bound is in a decorator of the last of `containingClasses` itself. */
    public isInClassDecorator: boolean,
    readonly runtimeHooks: Inline<Pinned<State>>,
    readonly returns: Inline<Pinned<Vec<u32>>>,
    readonly yields: Inline<Pinned<Vec<u32>>>,
    /** `seenThisKeyword` */
    public seenThis: boolean,
    /** There is a `this` in the decorators or the computed name of the function about to be bound. */
    public thisInName: boolean,
    /**
     * The flow node after the decorators and the computed name of the function about to be bound,
     * or `NONE` if it has neither.
     */
    public flowAfterName: FlowId,
    /** `isResolvedByTypeAlias` for the type node about to be bound. */
    public byAlias: boolean,
    /** Type literal nesting depth of the type being bound. */
    public typeLiteralDepth: u32,
    /** Same for conditional types. */
    public conditionalTypeDepth: u32,
    /**
     * The function whose parameters are being visited, with no node in between that
     * `requiresScopeChangeWorker` doesn't descend into.
     */
    public scopeChangeOf: FnId,
    /**
     * `associatedDeclarationForContainingInitializerOrBindingName`, tracked during the descent, as
     * its name. `NONE` if there's no such declaration, or under `withinDeferredContext`.
     */
    public associatedDeclaration: PatId,
    /** Indexed by `ModuleId`. See `Binder.moduleInstanceState`. */
    readonly instanceStates: Inline<Pinned<Vec<InstanceState>>>,
    /** See `Binder.answerAlongChain`. */
    readonly chainAnswers: Inline<Pinned<Buf>>,
    public hasChainAnswers: boolean,
    readonly hasDecoratedStatements: boolean,
    readonly stackCheck: StackCheck,
  ) {}

  declarationScope(this: Pinned<Binder>): ScopeId {
    return this.declarationScopeAt(this.scope);
  }

  declarationScopeAt(this: Pinned<Binder>, scope: ScopeId): ScopeId {
    if (this.options.runtime === null) return scope;
    for (;;) {
      const s = this.b.scopes.room[scope];
      const kind = s.kind;
      if (
        kind.kind === ScopeKindTag.With ||
        kind.kind === ScopeKindTag.FieldInitializer ||
        kind.kind === ScopeKindTag.ClassDecorators ||
        kind.kind === ScopeKindTag.ImplicitBlock
      ) {
        scope = s.parent;
      } else {
        return scope;
      }
    }
  }

  pushRuntimeScope(this: Pinned<Binder>, kind: ScopeKind): boolean {
    "use inline";
    const isPushed = this.options.runtime !== null;
    if (isPushed) this.pushScope(kind, SYMBOL_ID_NONE);
    return isPushed;
  }

  pushScopeOfCodeBehindClass(this: Pinned<Binder>, class_: ClassId): boolean {
    const holds =
      fileInHasTypescriptSemantics(this.f) && this.f.legacyDecorators && this.b.classOwner.room[class_].kind === ClassOwnerKind.Stmt;
    return holds && this.pushRuntimeScope({ kind: ScopeKindTag.ClassDecorators, value: class_ });
  }

  pushImplicitBlockScope(this: Pinned<Binder>, statement: StmtId, function_: FnId): boolean {
    return (
      this.options.runtime !== null &&
      hasImplicitBlock(this.f, this.b, statement, function_) &&
      this.pushRuntimeScope({ kind: ScopeKindTag.ImplicitBlock, value: function_ })
    );
  }

  popRuntimeScope(this: Pinned<Binder>, isPushed: boolean): void {
    "use inline";
    if (isPushed) this.popScope();
  }

  enterPrivateEnvironment(this: Pinned<Binder>, class_: ClassId): void {
    "use inline";
    if (this.options.runtime !== null) this.runtimeHooks.privateEnvironments.push(class_);
  }

  leavePrivateEnvironment(this: Pinned<Binder>): void {
    "use inline";
    if (this.runtimeHooks.privateEnvironments.length > 0) this.runtimeHooks.privateEnvironments.pop();
  }

  notePrivateReference(this: Pinned<Binder>, reference: ExprId): void {
    "use inline";
    if ((fileInExprFlags(this.f, reference) & EXPR_FLAGS_PRIVATE_NAME) === EXPR_FLAGS_PRIVATE_NAME && this.options.runtime !== null) {
      this.notePrivateReferenceForRuntime(reference);
    }
  }

  notePrivateReferenceForRuntime(this: Pinned<Binder>, reference: ExprId): void {
    "use cold";
    const kind = fileInCheckedKind(this.f, reference);
    if (!(kind.kind === ExprKindTag.PrivateIdentifier || kind.kind === ExprKindTag.Dot)) return;
    const name = kind.kind === ExprKindTag.PrivateIdentifier ? kind.value : kind.kind === ExprKindTag.Dot ? kind.name : unreachable();
    const all = this.runtimeHooks.privateEnvironments.all();
    let found: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const classId = all[i];
      if (this.privateNamesOfClasses.has([classId, name])) {
        found = classId;
        break;
      }
    }
    const class_ = found;
    this.runtimeHooks.privateReferences.push(new PrivateReference(reference, name, class_));
  }

  finishRuntimeBindings(this: Pinned<Binder>): void {
    const options = this.options.runtime;
    if (options === null) return;
    const idents = pinned(this.idents.taken());
    const privateReferences = pinned(this.runtimeHooks.privateReferences.taken());
    const input = pinned(new RuntimeInput(/* hir */ this.f, /* bound */ this.b, idents.all(), options, this.atoms, this.namesInPlace));
    compute(input, privateReferences);
    this.idents.become(idents);
  }

  static run(f: Pinned<FileInInArena>, options: BindOptions, atoms: Intern): BoundInGrowable {
    const room = pinned(Buffers.default());
    return Binder.runIn(f, options, [], atoms, room, null);
  }

  static runIn(
    f: Pinned<FileInInArena>,
    options: BindOptions,
    namesInPlace: Lasting<PathInPlace[]>,
    atoms: Intern,
    buffers: Pinned<Buffers>,
    /** Where the lists of a known length are to stay, if `moveToArena` follows */
    on: Shelves | null,
  ): BoundInGrowable {
    buffers.b.clear();
    // Same limit as the parser. The checker walks whatever gets bound, and its time can be
    // quadratic or cubic in the depth.
    const x = pinned(buffers.tables.taken());
    const buffersX = pinned(buffers.spareNames.taken());
    const x2 = pinned(buffers.statementLists.taken());
    const x3 = pinned(buffers.idents.taken());
    const x4 = pinned(buffers.assigned.taken());
    const x5 = pinned(buffers.expandoAssignments.taken());
    const x6 = pinned(buffers.labelEdges.taken());
    const x7 = pinned(buffers.containingClasses.taken());
    const x8 = pinned(buffers.returns.taken());
    const x9 = pinned(buffers.yields.taken());
    const this_ = pinned(
      new Binder(
        f,
        options,
        atoms,
        namesInPlace,
        buffers.b,
        /* tables */ x.moved(),
        /* spareNames */ buffersX.moved(),
        SCOPE_ID_NONE,
        /* statementLists */ x2.moved(),
        /* idents */ x3.moved(),
        /* assigned */ x4.moved(),
        /* expandoAssignments */ x5.moved(),
        /* flow */ UNREACHABLE,
        /* isReached */ false,
        /* isUnchecked */ false,
        /* labelEdges */ x6.moved(),
        /* edgesOfLongLabels */ HashSet.default2(OfUsizeAndFlowId),
        /* privateNamesOfClasses */ HashSet.default2(OfClassIdAndAtomAtom),
        /* referenced */ new Vec<u64>(),
        /* startOfSignatures */ FLOW_ID_NONE,
        /* breakTarget */ FLOW_ID_NONE,
        /* continueTarget */ FLOW_ID_NONE,
        /* returnTarget */ FLOW_ID_NONE,
        /* inferScope */ SCOPE_ID_NONE,
        /* exceptionTarget */ FLOW_ID_NONE,
        /* hasFlowEffects */ false,
        /* inAssignmentPattern */ false,
        /* trueTarget */ FLOW_ID_NONE,
        /* falseTarget */ FLOW_ID_NONE,
        /* preSwitch */ UNREACHABLE,
        /* labels */ new Vec<[u32, u32, u32, boolean]>(),
        /* curFn */ FN_ID_NONE,
        /* curMember */ MEMBER_ID_NONE,
        /* thisMember */ MEMBER_ID_NONE,
        /* thisProperty */ PROP_ID_NONE,
        /* containingClasses */ x7.moved(),
        /* isInClassDecorator */ false,
        State.default(),
        /* returns */ x8.moved(),
        /* yields */ x9.moved(),
        /* seenThis */ false,
        /* thisInName */ false,
        /* flowAfterName */ FLOW_ID_NONE,
        /* byAlias */ false,
        /* typeLiteralDepth */ 0,
        /* conditionalTypeDepth */ 0,
        /* scopeChangeOf */ FN_ID_NONE,
        /* associatedDeclaration */ PAT_ID_NONE,
        new Vec<InstanceState>(),
        /* chainAnswers */ new Buf(),
        /* hasChainAnswers */ false,
        hasDecoratedStatements(f),
        withAtMost(init(), DEFAULT_THREAD_STACK_SIZE),
      ),
    );
    const b = this_.b;
    fill(b.exprSymbol, f.exprs.length, SYMBOL_ID_NONE);
    fillOn(on?.words ?? null, b.exprParent, f.exprs.length, 0);
    fill(b.exprFlow, f.exprs.length, UNREACHABLE);
    fillOn(on?.words ?? null, b.stmtParent, f.stmts.length, 0);
    fill(b.stmtScope, f.stmts.length, SCOPE_ID_NONE);
    fill(b.stmtFlow, f.stmts.length, UNREACHABLE);
    fillOn(on?.words ?? null, b.caseFallthrough, f.cases.length, FLOW_ID_NONE);
    fillOn(on?.words ?? null, b.typeScope, f.types.length, SCOPE_ID_NONE);
    fillOn(on?.booleans ?? null, b.typeByAlias, f.types.length, false);
    fillOn(on?.patParents ?? null, b.patParent, f.pats.length, { kind: PatParentKind.None });
    fillOn(on?.words ?? null, b.patSymbol, f.pats.length, SYMBOL_ID_NONE);
    fillOn(on?.words ?? null, b.propOwner, f.props.length, EXPR_ID_NONE);
    fillOn(on?.memberOwners ?? null, b.memberOwner, f.members.length, { kind: MemberOwnerKind.None });
    fillOn(on?.words ?? null, b.memberSymbol, f.members.length, SYMBOL_ID_NONE);
    fillOn(on?.words ?? null, b.memberScope, f.members.length, SCOPE_ID_NONE);
    fillOn(on?.words ?? null, b.paramFn, f.params.length, FN_ID_NONE);
    fillOn(on?.words ?? null, b.typeParamSymbol, f.typeParams.length, SYMBOL_ID_NONE);
    fillOn(on?.words ?? null, b.typeParamScope, f.typeParams.length, SCOPE_ID_NONE);
    fillOn(on?.fnInfos ?? null, b.fns, f.fns.length, NO_FUNCTION);
    fillOn(on?.booleans ?? null, b.requiresScopeChange, f.fns.length, false);
    fillOn(on?.words ?? null, b.fnSymbol, f.fns.length, SYMBOL_ID_NONE);
    fillOn(on?.words ?? null, b.classSymbol, f.classes.length, SYMBOL_ID_NONE);
    fillOn(on?.classOwners ?? null, b.classOwner, f.classes.length, { kind: ClassOwnerKind.Stmt, value: STMT_ID_NONE });
    fillOn(on?.words ?? null, b.classScope, f.classes.length, SCOPE_ID_NONE);
    fillOn(on?.words ?? null, b.interfaceSymbol, f.interfaces.length, SYMBOL_ID_NONE);
    fillOn(on?.words ?? null, b.interfaceScope, f.interfaces.length, SCOPE_ID_NONE);
    fillOn(on?.booleans ?? null, b.interfaceContainsThis, f.interfaces.length, false);
    const list = f.enums;
    fill(b.enumScope, (list !== null ? list.all() : []).length, SCOPE_ID_NONE);
    const modules = f.modules;
    fill(b.moduleScope, (modules !== null ? modules.all() : []).length, SCOPE_ID_NONE);
    fillOn(on?.words ?? null, b.aliasSymbol, f.aliases.length, SYMBOL_ID_NONE);
    fillOn(on?.words ?? null, b.aliasScope, f.aliases.length, SCOPE_ID_NONE);
    const enums = f.enums;
    fill(b.enumSymbol, (enums !== null ? enums.all() : []).length, SYMBOL_ID_NONE);
    const enumMembers = f.enumMembers;
    fill(b.enumMemberSymbol, (enumMembers !== null ? enumMembers.all() : []).length, SYMBOL_ID_NONE);
    const list2 = f.enumMembers;
    fill(b.enumMemberOwner, (list2 !== null ? list2.all() : []).length, ENUM_ID_NONE);
    const list3 = f.modules;
    fill(b.moduleSymbol, (list3 !== null ? list3.all() : []).length, SYMBOL_ID_NONE);
    const list4 = f.modules;
    fill(b.moduleInstanceState, (list4 !== null ? list4.all() : []).length, ModuleInstanceState.NonInstantiated);
    fillOn(on?.words ?? null, b.varStmt, f.varDecls.length, STMT_ID_NONE);
    fillOn(on?.words ?? null, b.caseStmt, f.cases.length, STMT_ID_NONE);
    fillOn(on?.words ?? null, b.importScope, f.imports.length, SCOPE_ID_NONE);
    const importEquals = f.importEquals;
    fill(b.importEqualsScope, (importEquals !== null ? importEquals.all() : []).length, SCOPE_ID_NONE);
    fillOn(on?.words ?? null, b.exportScope, f.exports.length, SCOPE_ID_NONE);
    const list5 = f.enumMembers;
    const named: usize = f.members.length + f.pats.length + f.typeParams.length + (list5 !== null ? list5.all() : []).length;
    const more = f.fns.length + f.stmts.length + f.props.length;
    makeRoom(b.symbols, named, named + more);
    if (on !== null) on.lendToBinder(b, named + more + f.exprs.length, f.kind === FileKind.Declaration);
    else makeRoom(b.scopes, f.fns.length, more);
    makeRoom_BinderTable(this_.tables, f.fns.length, more);
    // The rest are empty and keep their capacity.
    b.flow.push({ kind: FlowKind.Unreachable });
    this_.file();
    if (this_.b.ranOutOfStack) {
      const base = BoundInGrowable.default();
      return new BoundInGrowable(
        base.block,
        /* ranOutOfStack */ true,
        base.isUnbound,
        base.isBoundInPart,
        base.symbols.moved(),
        base.scopes.moved(),
        base.tables.moved(),
        base.entries.moved(),
        base.largeTables.moved(),
        base.nestedNames.moved(),
        base.ids.moved(),
        base.fileSymbol,
        base.exportStars.moved(),
        base.ambientModules.moved(),
        base.patternAmbientModules.moved(),
        base.globalAugmentations.moved(),
        base.redeclarations.moved(),
        base.umdGlobals.moved(),
        base.specifiers.moved(),
        base.moduleAugmentations.moved(),
        base.ambientSpecifiers.moved(),
        base.commonjsIndicator,
        base.moduleExportsProperty,
        base.exprSymbol.moved(),
        base.exprParent.moved(),
        base.exprFlow.moved(),
        base.stmtParent.moved(),
        base.stmtScope.moved(),
        base.typeScope.moved(),
        base.typeByAlias.moved(),
        base.thisInTypeLiteral.moved(),
        base.patParent.moved(),
        base.patSymbol.moved(),
        base.propOwner.moved(),
        base.memberSymbol.moved(),
        base.propertySymbol.moved(),
        base.memberOwner.moved(),
        base.memberScope.moved(),
        base.paramFn.moved(),
        base.typeParamSymbol.moved(),
        base.typeParamScope.moved(),
        base.fns.moved(),
        base.requiresScopeChange.moved(),
        base.fnSymbol.moved(),
        base.classSymbol.moved(),
        base.classOwner.moved(),
        base.classScope.moved(),
        base.interfaceSymbol.moved(),
        base.interfaceScope.moved(),
        base.interfaceContainsThis.moved(),
        base.enumScope.moved(),
        base.moduleScope.moved(),
        base.aliasSymbol.moved(),
        base.aliasScope.moved(),
        base.enumSymbol.moved(),
        base.enumMemberSymbol.moved(),
        base.enumMemberOwner.moved(),
        base.moduleSymbol.moved(),
        base.moduleInstanceState.moved(),
        base.varStmt.moved(),
        base.assignments.moved(),
        base.typeQueryOperands.moved(),
        base.assignmentPatterns.moved(),
        base.listsAssignmentPatterns,
        base.uncheckedExprs.moved(),
        base.uncheckedTypes.moved(),
        base.inferPositions.moved(),
        base.expandoDeclarations.moved(),
        base.computedSymbols.moved(),
        base.caseStmt.moved(),
        base.stmtFlow.moved(),
        base.caseFallthrough.moved(),
        base.hoistedVars.moved(),
        base.rejectedDecorators.moved(),
        base.unusedLabels.moved(),
        base.importScope.moved(),
        base.importEqualsScope.moved(),
        base.exportScope.moved(),
        base.exprScope.moved(),
        base.privateClass.moved(),
        base.privateNamesOutsideClassBodies.moved(),
        base.classesOfPrivateNames.moved(),
        base.freeIdents.moved(),
        base.aliasIdents.moved(),
        base.argumentsObjects.moved(),
        base.identifiersInParameters.moved(),
        base.jsdocParamErrors.moved(),
        base.namesResolvedForArguments.moved(),
        base.flow.moved(),
        base.flowEdges.moved(),
        base.flowShared.moved(),
        base.flowDepth,
        base.hasLoopTypesThatDependOnOrder,
        base.exprKinds.moved(),
        base.exprKindCounts.moved(),
        base.kindCounts.moved(),
        base.runtime.moved(),
      );
    }
    this_.finish();
    for (const table of this_.tables.all()) {
      const names = table.many;
      table.many = null;
      if (names !== null) {
        names.clear();
        this_.spareNames.push(names);
      }
    }
    this_.tables.length = 0;
    this_.statementLists.length = 0;
    this_.idents.length = 0;
    this_.assigned.length = 0;
    this_.expandoAssignments.length = 0;
    this_.containingClasses.length = 0;
    this_.returns.length = 0;
    this_.yields.length = 0;
    this_.labelEdges.length = 0;
    buffers.tables.become(this_.tables.moved());
    buffers.spareNames.become(this_.spareNames.moved());
    buffers.statementLists.become(this_.statementLists.moved());
    buffers.idents.become(this_.idents.moved());
    buffers.assigned.become(this_.assigned.moved());
    buffers.expandoAssignments.become(this_.expandoAssignments.moved());
    buffers.containingClasses.become(this_.containingClasses.moved());
    buffers.returns.become(this_.returns.moved());
    buffers.yields.become(this_.yields.moved());
    buffers.labelEdges.become(this_.labelEdges.moved());
    return this_.b;
  }

  /**
   * True if the HIR is too deep to bind on this thread's stack. Every recursive path of the
   * binder passes through `stmt`, `pat`, `ty` or `expr`.
   */
  isOutOfStack(this: Pinned<Binder>): boolean {
    "use inline";
    if (isSafeToRecurse(this.stackCheck)) return false;
    this.b.ranOutOfStack = true;
    return true;
  }

  newTable(this: Pinned<Binder>): TableId {
    "use inline";
    this.tables.pushAgain(Table.default, table => (table.few.length = 0));
    return (this.tables.length - 1) >>> 0;
  }

  /** `GetExports` */
  getExports(this: Pinned<Binder>, symbol: SymbolId): TableId {
    if (tableIdIsNone(this.b.symbols.room[symbol].exports)) {
      const next = this.newTable();
      this.b.symbols.room[symbol] = this.b.symbols.room[symbol].withExports(next);
    }
    return this.b.symbols.room[symbol].exports;
  }

  /** `GetMembers` */
  getMembers(this: Pinned<Binder>, symbol: SymbolId): TableId {
    if (tableIdIsNone(this.b.symbols.room[symbol].members)) {
      const next = this.newTable();
      this.b.symbols.room[symbol] = this.b.symbols.room[symbol].withMembers(next);
    }
    return this.b.symbols.room[symbol].members;
  }

  /** `newSymbol` */
  newSymbol(this: Pinned<Binder>, flags: SymFlags, name: SemaAtom): SymbolId {
    this.b.symbols.push(
      new GrowingSymbol(
        name,
        flags,
        { kind: GrowingDeclsKind.None },
        /* valueDeclaration */ 0xffffffff,
        /* parent */ SYMBOL_ID_NONE,
        /* exports */ TABLE_ID_NONE,
        /* members */ TABLE_ID_NONE,
        /* exportSymbol */ SYMBOL_ID_NONE,
      ),
    );
    return (this.b.symbols.length - 1) >>> 0;
  }

  /** `addDeclarationToSymbol` */
  addDeclarationToSymbol(this: Pinned<Binder>, symbol: SymbolId, decl: Decl, includes: SymFlags): void {
    const b = this.b;
    b.symbols.room[symbol] = b.symbols.room[symbol].withFlags((b.symbols.room[symbol].flags | includes) >>> 0);
    if (b.symbols.room[symbol].decls.kind === GrowingDeclsKind.None) {
      b.symbols.room[symbol] = b.symbols.room[symbol].withDecls({ kind: GrowingDeclsKind.One, value: decl });
    } else {
      const ref = new Ref<GrowingDecls>(b.symbols.room[symbol].decls);
      growingDeclsPush(ref, decl);
      b.symbols.room[symbol] = b.symbols.room[symbol].withDecls(ref.value);
    }
    if ((includes & SYM_FLAGS_VALUE) !== 0) {
      const ref = new Ref<GrowingSymbol>(b.symbols.room[symbol]);
      Binder.setValueDeclaration(ref);
      b.symbols.room[symbol] = ref.value;
    }
    let it: PatId;
    let it2: ExprId;
    arm2: {
      switch (decl.kind) {
        case DeclKind.Var:
          it = decl.value;
          break;
        case DeclKind.Param:
          it = decl.value;
          break;
        case DeclKind.Require:
          it = decl.value;
          break;
        case DeclKind.Fn: {
          const it = decl.value;
          b.fnSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.Class: {
          const it = decl.value;
          b.classSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.Interface: {
          const it = decl.value;
          b.interfaceSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.Alias: {
          const it = decl.value;
          b.aliasSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.Enum: {
          const it = decl.value;
          b.enumSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.EnumMember: {
          const it = decl.value;
          b.enumMemberSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.Module: {
          const it = decl.value;
          b.moduleSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.TypeParam: {
          const it = decl.value;
          b.typeParamSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.Expando:
          it2 = decl.value;
          break arm2;
        case DeclKind.ObjectLiteral:
          it2 = decl.value;
          break arm2;
        case DeclKind.ThisProperty:
          it2 = decl.value;
          break arm2;
        case DeclKind.Member: {
          const it = decl.value;
          b.memberSymbol.room[it] = symbol;
          return;
        }
        case DeclKind.ParameterProperty:
        case DeclKind.Property:
          b.propertySymbol.insert(decl, symbol);
          return;
        default:
          return;
      }
      b.patSymbol.room[it] = symbol;
      return;
    }
    b.exprSymbol.room[it2] = symbol;
  }

  /** `SetValueDeclaration(symbol, node)` for the declaration that was just added. */
  static setValueDeclaration(symbol: Ref<GrowingSymbol>): void {
    "use inline";
    const decls = symbol.value.decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    const last = decls2.length - 1;
    const symbolDecls = symbol.value.decls;
    let decls3: Lasting<Decl[]>;
    switch (symbolDecls.kind) {
      case GrowingDeclsKind.None:
        decls3 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = symbolDecls.value;
        decls3 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls3 = symbolDecls.value.all();
        break;
    }
    const node = decls3[last];
    const decls4 = symbol.value.decls;
    let decls5: Lasting<Decl[]>;
    switch (decls4.kind) {
      case GrowingDeclsKind.None:
        decls5 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls4.value;
        decls5 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls5 = decls4.value.all();
        break;
    }
    const at = symbol.value.valueDeclaration;
    const valueDeclaration = at < decls5.length ? decls5[at] : null;
    if (valueDeclaration === null || replacesValueDeclaration(valueDeclaration, node)) {
      symbol.value = symbol.value.withValueDeclaration(last);
    }
  }

  /** `bindAnonymousDeclaration` */
  bindAnonymousDeclaration(this: Pinned<Binder>, decl: Decl, flags: SymFlags, name: SemaAtom): SymbolId {
    "use inline";
    const symbol = this.newSymbol(flags, name);
    this.addDeclarationToSymbol(symbol, decl, flags);
    return symbol;
  }

  /** `getDeclarationName`. Returns `NONE` for `HasDynamicName`. */
  getDeclarationName(this: Pinned<Binder>, decl: Decl): SemaAtom {
    const f = this.f;
    let name: SemaAtom;
    matched: {
      let it: PatId;
      let it2: StmtId;
      let e: ExprId;
      arm3: {
        arm2: {
          switch (decl.kind) {
            case DeclKind.Var:
              it = decl.value;
              break;
            case DeclKind.Param:
              it = decl.value;
              break;
            case DeclKind.Require:
              it = decl.value;
              break;
            case DeclKind.ParameterProperty: {
              const it = decl.value;
              const kind = f.pats[f.params[it].pat].kind;
              if (kind.kind === PatKindTag.Ident) name = kind.value;
              else name = ATOM_NONE;
              break matched;
            }
            case DeclKind.Member: {
              const it = decl.value;
              switch (f.members[it].kind) {
                case MemberKind.Constructor:
                  name = constructor_declaration;
                  break;
                case MemberKind.CallSignature:
                  name = call_signature;
                  break;
                case MemberKind.ConstructSignature:
                  name = construct_signature;
                  break;
                case MemberKind.IndexSignature:
                  name = index_signature;
                  break;
                default:
                  name = this.nameOfPropertyName(f.members[it].key);
              }
              break matched;
            }
            case DeclKind.Property: {
              const it = decl.value;
              name = this.nameOfPropertyName(f.props[it].key);
              break matched;
            }
            case DeclKind.Fn: {
              const it = decl.value;
              if (atomIsNone(f.fns[it].name) && (f.fns[it].flags & FLAGS_DEFAULT) === 0) {
                // `parseFunctionDeclaration`: a missing name is an identifier with empty text, unless
                // the name may be omitted.
                name = empty;
                break matched;
              }
              const declIt = decl.value;
              name = f.fns[declIt].name;
              break matched;
            }
            case DeclKind.Class: {
              const it = decl.value;
              name = f.classes[it].name;
              break matched;
            }
            case DeclKind.Interface: {
              const it = decl.value;
              name = f.interfaces[it].name;
              break matched;
            }
            case DeclKind.Alias: {
              const it = decl.value;
              name = f.aliases[it].name;
              break matched;
            }
            case DeclKind.Enum: {
              const it = decl.value;
              const list = f.enums;
              name = (list !== null ? list.all() : [])[it].name;
              break matched;
            }
            case DeclKind.EnumMember: {
              const it = decl.value;
              const list = f.enumMembers;
              if (isPrivateNameAt(f, (list !== null ? list.all() : [])[it].pos) && classIdIsSome(this.containingClass())) {
                const enumMembers = f.enumMembers;
                name = this.nameOfPropertyName({
                  kind: PropKeyKind.Private,
                  value: (enumMembers !== null ? enumMembers.all() : [])[it].name,
                });
                break matched;
              }
              const declIt = decl.value;
              const enumMembers = f.enumMembers;
              if (
                isPrivateNameAt(f, (enumMembers !== null ? enumMembers.all() : [])[declIt].pos) ||
                isBigintLiteralAt(f, (f.enumMembers !== null ? f.enumMembers.all() : [])[declIt].pos)
              ) {
                // Neither `#a` outside a class nor `1n` is a name.
                name = missing;
                break matched;
              }
              const it2 = decl.value;
              const list2 = f.enumMembers;
              return (list2 !== null ? list2.all() : [])[it2].name;
            }
            case DeclKind.Module: {
              const it = decl.value;
              const list = f.modules;
              const moduleName = (list !== null ? list.all() : [])[it].name;
              switch (moduleName.kind) {
                case ModuleNameKind.String: {
                  const moduleNameName = moduleName.value;
                  if (atomIsSome(moduleNameName)) {
                    name = this.atoms.intern(concat(letters('"'), this.atoms.bytes(moduleNameName), letters('"')).bytes());
                    break;
                  }
                  name = moduleName.value;
                  break;
                }
                case ModuleNameKind.Ident:
                  name = moduleName.value;
                  break;
                case ModuleNameKind.Global:
                  name = global_augmentation;
                  break;
              }
              break matched;
            }
            case DeclKind.TypeParam: {
              const it = decl.value;
              name = f.typeParams[it].name;
              break matched;
            }
            case DeclKind.ImportDefault: {
              const it = decl.value;
              name = f.imports[it].default_;
              break matched;
            }
            case DeclKind.ImportNamespace: {
              const it = decl.value;
              name = f.imports[it].namespace;
              break matched;
            }
            case DeclKind.ImportSpec: {
              const it = decl.value;
              name = f.importSpecs[it].local;
              break matched;
            }
            case DeclKind.ImportEquals: {
              const it = decl.value;
              const list = f.importEquals;
              name = (list !== null ? list.all() : [])[it].name;
              break matched;
            }
            case DeclKind.ExportSpec: {
              const it = decl.value;
              name = f.exportSpecs[it].exported;
              break matched;
            }
            case DeclKind.ExportStarAs:
              it2 = decl.value;
              break arm2;
            case DeclKind.ExportExpr:
              it2 = decl.value;
              break arm2;
            case DeclKind.UmdGlobal:
              it2 = decl.value;
              break arm2;
            case DeclKind.ModuleExports:
              name = export_equals;
              break matched;
            case DeclKind.ExportsProperty:
              e = decl.value;
              break arm3;
            case DeclKind.Expando:
              e = decl.value;
              break arm3;
            case DeclKind.ThisProperty:
              e = decl.value;
              break arm3;
            case DeclKind.File:
            case DeclKind.ObjectLiteral:
            case DeclKind.CommonJsVariable:
            case DeclKind.TypeLiteral:
              name = ATOM_NONE;
              break matched;
          }
          const kind = f.pats[it].kind;
          if (kind.kind === PatKindTag.Ident) name = kind.value;
          else name = ATOM_NONE;
          break matched;
        }
        const kind = f.stmts[it2].kind;
        switch (kind.kind) {
          case StmtKindTag.ExportStar:
            name = kind.alias;
            break;
          case StmtKindTag.ExportAsNamespace:
            name = kind.value;
            break;
          case StmtKindTag.ExportDefault:
            name = KNOWN_default;
            break;
          default:
            name = export_equals;
        }
        break matched;
      }
      // `GetElementOrPropertyAccessName`
      const kind = f.exprs[e].kind;
      const propertyCall = definePropertyCall(f, e);
      if (kind.kind === ExprKindTag.Assign) {
        const exprKind = fileInCheckedKind(f, kind.target);
        if (exprKind.kind === ExprKindTag.Dot) return exprKind.name;
        if (exprKind.kind === ExprKindTag.Index) return this.literalName(exprKind.index);
        return ATOM_NONE;
      }
      if (propertyCall !== null) {
        const key = propertyCall[1];
        return this.literalName(key);
      }
      return ATOM_NONE;
    }
    if (atomIsSome(name)) return name;
    return missing;
  }

  /** `GetContainingClass` for the declaration being bound. */
  containingClass(this: Pinned<Binder>): ClassId {
    "use inline";
    return this.containingClasses.length > 0 ? this.containingClasses.room[this.containingClasses.length - 1] : CLASS_ID_NONE;
  }

  /** Records `decl`, which isn't declared by a class, if its name `key` is an `#x`. */
  notePrivateName(this: Pinned<Binder>, decl: Decl, key: PropKey): void {
    if (key.kind === PropKeyKind.Private) {
      const class_ = this.containingClass();
      this.noteSymbolIdOfClass(class_);
      if (classIdIsSome(class_)) this.b.privateNamesOutsideClassBodies.push([decl, class_]);
    }
  }

  /**
   * `getDeclarationName` calls `GetSymbolId(containingClass.Symbol())` if `decl`'s name is an
   * `#x`, and a symbol gets its id on the first call. This records that call. An object literal
   * member is recorded by `notePrivateName` instead, in its turn among the literal's children.
   */
  noteClassOfPrivateName(this: Pinned<Binder>, decl: Decl): void {
    const f = this.f;
    let isPrivate: boolean;
    if (decl.kind === DeclKind.Member) {
      const it = decl.value;
      if (f.members[it].key.kind === PropKeyKind.Private) isPrivate = true;
      else isPrivate = false;
    } else if (decl.kind === DeclKind.EnumMember) {
      const it = decl.value;
      const list = f.enumMembers;
      isPrivate = isPrivateNameAt(f, (list !== null ? list.all() : [])[it].pos);
    } else {
      isPrivate = false;
    }
    if (isPrivate) {
      const class_ = this.containingClass();
      this.noteSymbolIdOfClass(class_);
    }
  }

  /** `GetSymbolId` for `class`'s symbol. Only the first call assigns an id. */
  noteSymbolIdOfClass(this: Pinned<Binder>, class_: ClassId): void {
    "use inline";
    if (classIdIsSome(class_) && !this.b.classesOfPrivateNames.all().includes(class_)) this.b.classesOfPrivateNames.push(class_);
  }

  /** `getDeclarationName` for a member's name. Returns `known::computed` for `HasDynamicName`. */
  nameOfPropertyName(this: Pinned<Binder>, key: PropKey): SemaAtom {
    switch (key.kind) {
      case PropKeyKind.Name:
        return key.value;
      case PropKeyKind.Private: {
        const name = key.value;
        // `GetSymbolNameForPrivateIdentifier`: `#a` isn't `"#a"`.
        const text = pinned(concat(letters("\xfe"), this.atoms.bytes(name)));
        return this.atoms.intern(text.bytes());
      }
      case PropKeyKind.Computed: {
        const e = key.value;
        // `IsSignedNumericLiteral`: `TokenToString(operator) + operand.Text()`
        const kind = this.f.exprs[e].kind;
        if (kind.kind === ExprKindTag.Unary) {
          const { op, operand } = kind;
          if (isSignedNumericLiteral(this.f, e)) {
            const sign = op === UnOp.Plus ? letters("+") : letters("-");
            const text = pinned(concat(sign, this.atoms.bytes(this.literalName(operand))));
            return this.atoms.intern(text.bytes());
          }
        }
        return computed;
      }
      case PropKeyKind.None:
        return ATOM_NONE;
    }
  }

  /** `declareSymbol` */
  declareSymbol(this: Pinned<Binder>, table: TableId, parent: SymbolId, decl: Decl, includes: SymFlags, excludes: SymFlags): SymbolId {
    "use inline";
    return this.declareSymbolEx(table, parent, decl, includes, excludes, IsReplaceableByMethod.No, IsComputedName.No);
  }

  /**
   * `declareSymbolEx`: the declarations of one name in one table merge into one symbol if
   * they're compatible. A conflicting declaration gets its own symbol, which can't be reached by
   * name. So does a declaration with a dynamic name (`bindPropertyOrMethodOrAccessor`,
   * `HasDynamicName`). With `isComputedName`, TypeScript has one `__computed` symbol in the
   * table for all of them. Here each gets its own symbol outside any table, because
   * `Checker.declarationsOfProperty` identifies a late-bound symbol by its first
   * declaration's symbol. `Bound.computedSymbols` lists them by table.
   */
  declareSymbolEx(
    this: Pinned<Binder>,
    table: TableId,
    parent: SymbolId,
    decl: Decl,
    includes: SymFlags,
    excludes: SymFlags,
    isReplaceableByMethod: IsReplaceableByMethod,
    isComputedName: IsComputedName,
  ): SymbolId {
    const isReplaceableByMethod2 = isReplaceableByMethod === IsReplaceableByMethod.Yes;
    // "The exported symbol for an export default function/class node is always named "default""
    let name: SemaAtom;
    if (isComputedName === IsComputedName.Yes) {
      name = computed;
    } else if (symbolIdIsSome(parent) && (this.b.modifierFlags(this.f, decl) & FLAGS_DEFAULT) !== 0) {
      name = KNOWN_default;
    } else {
      done3: {
        if (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param || decl.kind === DeclKind.Require) {
          const it = decl.value;
          const kind = this.f.pats[it].kind;
          if (kind.kind === PatKindTag.Ident) {
            const name2 = kind.value;
            if (atomIsSome(name2)) {
              name = name2;
              break done3;
            }
          }
        }
        this.noteClassOfPrivateName(decl);
        name = this.getDeclarationName(decl);
      }
    }
    // `InternalSymbolNameMissing`, `HasDynamicName`
    const isInNoTable = atomIsNone(name) || name === missing || name === computed;
    const existing = this.tables.room[table].get(name);
    const existing2 = existing !== null && !isInNoTable ? existing : null;
    const replaceable = SYM_FLAGS_REPLACEABLE_BY_METHOD;
    let symbol: SymbolId;
    if (existing2 === null) {
      const symbol2 = this.newSymbol(0, name);
      if (!isInNoTable) this.tables.room[table].insertAbsent(name, symbol2, this.spareNames);
      if (isReplaceableByMethod2)
        this.b.symbols.room[symbol2] = this.b.symbols.room[symbol2].withFlags((this.b.symbols.room[symbol2].flags | replaceable) >>> 0);
      symbol = symbol2;
    } else {
      const there = this.b.symbols.room[existing2].flags;
      // "A symbol already exists, so don't add this as a declaration."
      if (isReplaceableByMethod2 && (there & replaceable) >>> 0 !== replaceable) return existing2;
      const variable = SYM_FLAGS_VARIABLE;
      const assignment = SYM_FLAGS_ASSIGNMENT as u32;
      if ((there & excludes) === 0) {
        symbol = existing2;
      } else if ((there & replaceable) >>> 0 === replaceable) {
        // "Javascript constructor-declared symbols can be discarded in favor of prototype symbols like methods."
        const symbol2 = this.newSymbol(0, name);
        this.tables.room[table].insert(name, symbol2, this.spareNames);
        symbol = symbol2;
      } else if (
        ((includes & variable) !== 0 && (there & assignment) >>> 0 === assignment) ||
        ((includes & assignment) >>> 0 === assignment && (there & variable) !== 0)
      ) {
        // "Assignment declarations are allowed to merge with variables, no matter what other flags they have."
        symbol = existing2;
      } else {
        this.reportRedeclaration(existing2, includes, decl);
        // "we mark the symbol as a full accessor such that all subsequent declarations are considered conflicting"
        const accessor = SYM_FLAGS_ACCESSOR;
        if ((there & accessor) !== 0 && (there & accessor) >>> 0 !== (includes & accessor) >>> 0)
          this.b.symbols.room[existing2] = this.b.symbols.room[existing2].withFlags(
            (this.b.symbols.room[existing2].flags | accessor) >>> 0,
          );
        symbol = this.newSymbol(0, name);
      }
    }
    if (isComputedName === IsComputedName.Yes) this.b.computedSymbols.push([table, symbol]);
    this.addDeclarationToSymbol(symbol, decl, includes);
    // A symbol with any declaration other than `export { a as b }` is in scope.
    if (existing2 === symbol)
      this.b.symbols.room[symbol] = this.b.symbols.room[symbol].withFlags(
        (this.b.symbols.room[symbol].flags & ~SYM_FLAGS_EXPORT_ONLY) >>> 0,
      );
    if (symbolIdIsNone(this.b.symbols.room[symbol].parent)) this.b.symbols.room[symbol] = this.b.symbols.room[symbol].withParent(parent);
    return symbol;
  }

  /**
   * `declareSymbolEx`, where `symbol.Flags&excludes != 0`: "Report errors every position with duplicate declaration. Report errors
   * on previous encountered declarations".
   */
  reportRedeclaration(this: Pinned<Binder>, symbol: SymbolId, includes: SymFlags, decl: Decl): void {
    const there = this.b.symbols.room[symbol];
    const f = this.f;
    // `isDefaultExport`, or an `ExportAssignment` that isn't `export =`
    let isDefaultExport: boolean = (this.b.modifierFlags(this.f, decl) & FLAGS_DEFAULT) !== 0;
    if (!isDefaultExport) {
      switch (decl.kind) {
        case DeclKind.ExportSpec: {
          const it = decl.value;
          isDefaultExport = f.exportSpecs[it].exported === KNOWN_default;
          break;
        }
        case DeclKind.ExportExpr: {
          const it = decl.value;
          if (f.stmts[it].kind.kind === StmtKindTag.ExportDefault) isDefaultExport = true;
          else isDefaultExport = false;
          break;
        }
        case DeclKind.Member: {
          const it = decl.value;
          isDefaultExport = fileInFindModifier(f, f.members[it].modifiers, FLAGS_DEFAULT) !== null;
          break;
        }
        default:
          isDefaultExport = false;
      }
    }
    const code = isDefaultExport
      ? 2528
      : ((there.flags | includes) & SYM_FLAGS_ENUM) !== 0
        ? 2567
        : (there.flags & SYM_FLAGS_BLOCK_SCOPED_VARIABLE) !== 0
          ? 2451
          : 2300;
    const decls = there.decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    const count = decls2.length;
    this.b.redeclarations.push(new Redeclaration(symbol, count, decl, code));
  }

  pushScope(this: Pinned<Binder>, kind: ScopeKind, symbol: SymbolId): ScopeId {
    const locals = this.newTable();
    this.b.scopes.push(new Scope(/* parent */ this.scope, kind, locals, symbol, /* isExportContext */ false));
    this.scope = (this.b.scopes.length - 1) >>> 0;
    return this.scope;
  }

  popScope(this: Pinned<Binder>): void {
    this.scope = this.b.scopes.room[this.scope].parent;
  }

  /**
   * `declareModuleMember`: "Exported module members are given 2 symbols: A local symbol that is
   * classified with an ExportValue flag, and an associated export symbol with all the correct
   * flags set on it." Returns `node.Symbol`, which is the export symbol.
   */
  declareModuleMember(this: Pinned<Binder>, container: ScopeId, decl: Decl, includes: SymFlags, excludes: SymFlags): SymbolId {
    const s = this.b.scopes.room[container];
    const { locals, symbol } = s;
    const flags = this.b.modifierFlags(this.f, decl);
    // `IsImplicitlyExportedJSDocDeclaration`
    const hasExportModifier =
      (flags & FLAGS_EXPORT) !== 0 ||
      ((flags & FLAGS_REPARSED) !== 0 &&
        s.kind.kind === ScopeKindTag.File &&
        (decl.kind === DeclKind.Alias || decl.kind === DeclKind.Module));
    const isAlias = (includes & SYM_FLAGS_ALIAS) !== 0;
    let isExported: boolean;
    matched: {
      switch (decl.kind) {
        case DeclKind.ExportSpec:
          isExported = true;
          break matched;
        case DeclKind.ImportEquals:
          isExported = hasExportModifier;
          break matched;
        case DeclKind.Module: {
          const m = decl.value;
          const list = this.f.modules;
          const moduleName = (list !== null ? list.all() : [])[m].name;
          if (moduleName.kind !== ModuleNameKind.Ident) {
            // `IsAmbientModule`
            isExported = false;
            break matched;
          }
          break;
        }
      }
      isExported = !isAlias && (hasExportModifier || s.isExportContext);
    }
    if (!isExported) return this.declareSymbol(locals, SYMBOL_ID_NONE, decl, includes, excludes);
    const exports = this.b.symbols.room[symbol].exports;
    // "No local symbol for an unnamed default!"
    const isUnnamedDefault = (flags & FLAGS_DEFAULT) !== 0 && this.getDeclarationName(decl) === missing;
    if (isAlias || isUnnamedDefault) return this.declareSymbol(exports, symbol, decl, includes, excludes);
    const exportKind = (includes & SYM_FLAGS_VALUE) !== 0 ? SYM_FLAGS_EXPORT_VALUE : 0;
    const local = this.declareSymbol(locals, SYMBOL_ID_NONE, decl, exportKind, excludes);
    const exported = this.declareSymbol(exports, symbol, decl, includes, excludes);
    this.b.symbols.room[local] = this.b.symbols.room[local].withExportSymbol(exported);
    return exported;
  }

  /** `declareSymbolAndAddToSymbolTable` */
  declareSymbolAndAddToSymbolTable(this: Pinned<Binder>, decl: Decl, includes: SymFlags, excludes: SymFlags): SymbolId {
    const container = this.b.containerScope(this.scope);
    const s = this.b.scopes.room[container];
    // `declareSourceFileMember` tests `IsExternalModule`, which is false for a CommonJS module.
    const kind = s.kind;
    const isModule = kind.kind === ScopeKindTag.Module || (kind.kind === ScopeKindTag.File && this.f.hasModuleSyntax);
    if (isModule) return this.declareModuleMember(container, decl, includes, excludes);
    return this.declareSymbol(s.locals, SYMBOL_ID_NONE, decl, includes, excludes);
  }

  /** `bindBlockScopedDeclaration` */
  bindBlockScopedDeclaration(this: Pinned<Binder>, decl: Decl, includes: SymFlags, excludes: SymFlags): SymbolId {
    const scope = this.declarationScope();
    const s = this.b.scopes.room[scope];
    if (symbolIdIsSome(s.symbol) && (s.kind.kind === ScopeKindTag.File || s.kind.kind === ScopeKindTag.Module))
      return this.declareModuleMember(scope, decl, includes, excludes);
    return this.declareSymbol(s.locals, SYMBOL_ID_NONE, decl, includes, excludes);
  }

  specifier(this: Pinned<Binder>, spec: SemaAtom): void {
    "use inline";
    if (atomIsSome(spec)) this.b.specifiers.push(spec);
  }

  /**
   * Returns the `module "m" { }` or `global { }` at the top level of a script, if `scope` is its
   * body.
   */
  enclosingAmbientModule(this: Pinned<Binder>, scope: ScopeId): ModuleId | null {
    const s = this.b.scopes.room[scope];
    const kind = s.kind;
    if (kind.kind === ScopeKindTag.Module) {
      const m = kind.value;
      const list = this.f.modules;
      if (!fileInIsModuleFor(this.f, (list !== null ? list.all() : [])[m].name)) {
        const modules = this.f.modules;
        const moduleName = (modules !== null ? modules.all() : [])[m].name;
        if (
          moduleName.kind !== ModuleNameKind.Ident &&
          this.b.scopes.room[this.declarationScopeAt(s.parent)].kind.kind === ScopeKindTag.File
        )
          return m;
      }
    }
    return null;
  }

  /**
   * `collectModuleReferences`: records the module specifier of an import or export statement if
   * it gets resolved. That's the case at the top level of the file and inside an ambient module
   * declared by a script. Module augmentations and namespaces aren't visited.
   */
  statementSpecifier(this: Pinned<Binder>, spec: SemaAtom): void {
    const scope = this.declarationScope();
    if (this.b.scopes.room[scope].kind.kind === ScopeKindTag.File) {
      this.specifier(spec);
      return;
    }
    if (atomIsSome(spec)) {
      const m = this.enclosingAmbientModule(scope);
      if (m !== null) {
        const list = this.f.modules;
        if (((list !== null ? list.all() : [])[m].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT || this.f.kind === FileKind.Declaration) {
          this.b.ambientSpecifiers.push(spec);
        }
      }
    }
  }

  newFlow(this: Pinned<Binder>, node: Flow): FlowId {
    "use inline";
    this.b.flow.push(node);
    return (this.b.flow.length - 1) >>> 0;
  }

  newLabel(this: Pinned<Binder>, isLoop: boolean): FlowId {
    "use inline";
    this.labelEdges.pushAgain(
      () => new Label(/* edges */ new Vec<u32>(), /* highestEdge */ 0, /* indexedEdges */ 0, /* node */ FLOW_ID_NONE, isLoop),
      label => {
        label.edges.length = label.highestEdge = label.indexedEdges = 0;
        label.node = FLOW_ID_NONE;
        label.isLoop = isLoop;
      },
    );
    return (PENDING | (this.labelEdges.length - 1)) >>> 0;
  }

  branchLabel(this: Pinned<Binder>): FlowId {
    return this.newLabel(false);
  }

  loopLabel(this: Pinned<Binder>): FlowId {
    return this.newLabel(true);
  }

  /** Index of `label` in `labelEdges`. */
  edgesOf(this: Pinned<Binder>, label: FlowId): usize {
    return label & ~PENDING;
  }

  /** `label`'s flow node, created on first use. */
  nodeOf(this: Pinned<Binder>, label: FlowId): FlowId {
    const at = this.edgesOf(label);
    if (flowIdIsNone(this.labelEdges.room[at].node)) {
      const start = at >>> 0;
      const len = 0 as u32;
      const next = this.newFlow(
        this.labelEdges.room[at].isLoop ? { kind: FlowKind.Loop, start, len } : { kind: FlowKind.Label, start, len },
      );
      this.labelEdges.room[at].node = next;
    }
    return this.labelEdges.room[at].node;
  }

  /**
   * The start flow node of a function without a body where no outer narrowing applies. All such
   * functions share one node.
   */
  startOfSignature(this: Pinned<Binder>): FlowId {
    if (flowIdIsNone(this.startOfSignatures)) {
      this.startOfSignatures = this.newFlow({ kind: FlowKind.Start, outer: FLOW_ID_NONE, arrow: false });
    }
    return this.startOfSignatures;
  }

  /**
   * Unreachable code stays unreachable. A loop label there would have no antecedent other than
   * its own back edge.
   */
  enterLoop(this: Pinned<Binder>, pre: FlowId): void {
    "use inline";
    if (this.flow !== UNREACHABLE) {
      this.addEdge(pre, this.flow);
      this.flow = this.nodeOf(pre);
    }
  }

  /** `setFlowNodeReferenced` */
  setFlowNodeReferenced(this: Pinned<Binder>, flow: FlowId): void {
    "use inline";
    const word = Math.trunc(flow / 64);
    const bit = wrapU64(1n << u64(flow % 64));
    if (word >= this.referenced.length) {
      this.referenced.resize(word + 1, 0n);
      this.b.flowShared.resize(word + 1, 0n);
    }
    this.b.flowShared.room[word] |= this.referenced.room[word] & bit;
    this.referenced.room[word] |= bit;
  }

  addEdge(this: Pinned<Binder>, label: FlowId, from: FlowId): void {
    if (from === UNREACHABLE || flowIdIsNone(label)) return;
    const at = this.edgesOf(label);
    const labelEdge = this.labelEdges.room[at];
    const edges = labelEdge.edges;
    // Most antecedents are newer than all the others. In `a && 1 && b && 2 && ..` every second one isn't.
    const isHighest = from > labelEdge.highestEdge;
    let isKnown2 = !isHighest;
    if (isKnown2) {
      let holds: boolean;
      if (edges.length <= MAX_EDGES_SEARCHED) {
        holds = edges.all().includes(from);
      } else {
        const known = this.edgesOfLongLabels;
        const fromIndexedEdges = labelEdge.indexedEdges;
        for (let i = fromIndexedEdges; i < edges.length; i++) known.insert([at, edges.room[i]]);
        labelEdge.indexedEdges = edges.length;
        holds = known.has([at, from]);
      }
      isKnown2 = holds;
    }
    if (!isKnown2) {
      if (isHighest) labelEdge.highestEdge = from;
      edges.push(from);
      this.setFlowNodeReferenced(from);
    }
  }

  finishLabel(this: Pinned<Binder>, label: FlowId): FlowId {
    const edges = this.labelEdges.room[this.edgesOf(label)].edges.all();
    if (edges.length === 0) return UNREACHABLE;
    if (edges.length === 1) {
      const only = edges[0];
      return only;
    }
    return this.nodeOf(label);
  }

  hasEdges(this: Pinned<Binder>, label: FlowId): boolean {
    "use inline";
    return this.labelEdges.room[this.edgesOf(label)].edges.length !== 0;
  }

  /**
   * Answers a yes/no question that `step` either answers for an expression or forwards to the
   * next expression down a chain such as `a.b.c`. The binder asks at every link. To keep a chain
   * of n links from taking n * n steps, an answer found many links down is cached at each link
   * on the way, in a table indexed by `ExprId` that's only allocated for a file with such a
   * chain.
   * `question` is 0 or 1 and selects two bits of an entry: "the answer is known" and "the answer
   * is yes".
   * `isLasting` is called after the walk and returns true if `step`'s answers can't change
   * anymore.
   */
  answerAlongChain(
    this: Pinned<Binder>,
    question: u8,
    e: ExprId,
    step: (a: Pinned<Binder>, b: ExprId) => boolean | ThrownExprId,
    isLasting: () => boolean,
  ): boolean {
    "use cold";
    const isKnown = (1 << ((2 * question) & 255)) & 255;
    const isYes = (2 << ((2 * question) & 255)) & 255;
    let at: ExprId = e;
    let links: usize = 0;
    let answer: boolean;
    for (;;) {
      const cachedEntry = at < this.chainAnswers.length ? this.chainAnswers.room[at] : null;
      if (cachedEntry !== null && (cachedEntry & isKnown) !== 0) {
        answer = (cachedEntry & isYes) !== 0;
        break;
      }
      const answer2 = step(this, at);
      if (!(answer2 instanceof ThrownExprId)) {
        answer = answer2;
        break;
      }
      at = answer2.error;
      links++;
    }
    if (links > BINDER_LINKS_NOT_CACHED && isLasting()) {
      const entry = isKnown | (answer ? isYes : 0);
      this.hasChainAnswers = true;
      this.chainAnswers.resize(this.f.exprs.length, 0);
      const last = at;
      at = e;
      while (at !== last) {
        this.chainAnswers.room[at] |= entry;
        const result = step(this, at);
        if (!(result instanceof ThrownExprId)) break;
        at = result.error;
      }
    }
    return answer;
  }

  /** `isNarrowableReference` */
  isNarrowableReference(this: Pinned<Binder>, e: ExprId): boolean {
    if (!this.hasChainAnswers) {
      let at: ExprId = e;
      const end = BINDER_LINKS_NOT_CACHED + 1;
      for (let i = 0; i < end; i++) {
        const answer = narrowableReferenceStep(this.f, at);
        if (!(answer instanceof ThrownExprId)) return answer;
        at = answer.error;
      }
    }
    const step = (binder: Pinned<Binder>, e: ExprId): boolean | ThrownExprId => {
      const referenceStep = narrowableReferenceStep(binder.f, e);
      if (referenceStep instanceof ThrownExprId) return referenceStep;
      return referenceStep;
    };
    return this.answerAlongChain(0, e, step, () => true);
  }

  /** `containsNarrowableReference` */
  containsNarrowableReference(this: Pinned<Binder>, e: ExprId): boolean {
    if (!this.hasChainAnswers) {
      let at: ExprId = e;
      const end = BINDER_LINKS_NOT_CACHED + 1;
      for (let i = 0; i < end; i++) {
        if (this.isNarrowableReference(at)) return true;
        const chainOf = this.chainOf(at);
        if (chainOf !== null) {
          const inner = chainOf[0];
          at = inner;
        } else {
          return false;
        }
      }
    }
    // `chainOf` looks at the parent of `x!`, which is only known after the binder has visited
    // it.
    let hasNonNull: boolean = false;
    const step = (binder: Pinned<Binder>, e: ExprId): boolean | ThrownExprId => {
      if (binder.isNarrowableReference(e)) return true;
      if (binder.f.exprs[e].kind.kind === ExprKindTag.NonNull) hasNonNull = true;
      const chainOf = binder.chainOf(e);
      if (chainOf !== null) return new ThrownExprId(chainOf[0]);
      return false;
    };
    return this.answerAlongChain(1, e, step, () => !hasNonNull);
  }

  /** `isNarrowingExpression`: `x as T` and `x satisfies T` aren't narrowing expressions. */
  isNarrowingExpression(this: Pinned<Binder>, e: ExprId): boolean {
    // In `x == true == true == ..` only the innermost comparison can narrow. The loop keeps a long chain from recursing.
    for (;;) {
      const kind2 = this.f.exprs[e].kind;
      if (kind2.kind !== ExprKindTag.Binary) break;
      const { left, right } = kind2;
      const kind = this.f.exprs[e].kind;
      if (!(
        kind.kind === ExprKindTag.Binary &&
        (kind.op === BinOp.EqEq || kind.op === BinOp.NotEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq)
      ))
        break;
      const kind3 = this.f.exprs[left].kind;
      if (!(
        kind3.kind === ExprKindTag.Binary &&
        (kind3.op === BinOp.EqEq || kind3.op === BinOp.NotEq || kind3.op === BinOp.EqEqEq || kind3.op === BinOp.NotEqEq)
      ))
        break;
      const kind4 = this.f.exprs[right].kind;
      if (!(kind4.kind === ExprKindTag.True || kind4.kind === ExprKindTag.False)) break;
      e = left;
    }
    const kind = fileInCheckedKind(this.f, e);
    switch (kind.kind) {
      case ExprKindTag.Ident:
      case ExprKindTag.This:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        return this.containsNarrowableReference(e);
      case ExprKindTag.Call: {
        const c = kind.value;
        const call = this.f.calls[c];
        const range = call.args.range();
        const all = this.f.ids;
        const [from, to] = range;
        if (anyFrom(from, to, i => this.containsNarrowableReference(exprIdFrom(all[i])))) return true;
        const exprKind = fileInCheckedKind(this.f, call.callee);
        if (exprKind.kind === ExprKindTag.Dot) {
          if (this.containsNarrowableReference(exprKind.obj)) return true;
        }
        return false;
      }
      case ExprKindTag.NonNull:
        return this.isNarrowingExpression(kind.value);
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Typeof || kind.op === UnOp.Not) return this.isNarrowingExpression(kind.operand);
        return false;
      case ExprKindTag.Assign:
        if (
          kind.op === 255 ||
          (kind.op !== 255 && ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish))
        ) {
          // `isNarrowingBinaryExpression`: among the assignment operators, only `=`, `&&=`, `||=`
          // and `??=`.
          return this.containsNarrowableReference(kind.target);
        }
        return false;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        switch (op) {
          case BinOp.EqEq:
          case BinOp.NotEq:
          case BinOp.EqEqEq:
          case BinOp.NotEqEq: {
            if (
              this.isNarrowableOperand(left) ||
              this.isNarrowableOperand(right) ||
              this.isNarrowingTypeof(right, left) ||
              this.isNarrowingTypeof(left, right)
            )
              return true;
            const kind = this.f.exprs[right].kind;
            if ((kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) && this.isNarrowingExpression(left)) return true;
            const kind2 = this.f.exprs[left].kind;
            return (kind2.kind === ExprKindTag.True || kind2.kind === ExprKindTag.False) && this.isNarrowingExpression(right);
          }
          case BinOp.Instanceof:
            return this.isNarrowableOperand(left);
          case BinOp.In:
            return this.isNarrowingExpression(right);
          case BinOp.Comma:
            return this.isNarrowingExpression(right);
          default:
            // Also `&&`, `||` and `??`, whose operands are separate conditions.
            return false;
        }
        break;
      }
      default:
        return false;
    }
  }

  /** `isNarrowingTypeOfOperands`: `typeof x` on one side and a string on the other. */
  isNarrowingTypeof(this: Pinned<Binder>, e: ExprId, other: ExprId): boolean {
    const kind = this.f.exprs[e].kind;
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof && this.isNarrowableOperand(kind.operand))) return false;
    const kind2 = this.f.exprs[other].kind;
    return kind2.kind === ExprKindTag.String ? true : kind2.kind === ExprKindTag.Template ? kind2.exprs.isEmpty() : false;
  }

  /** `isNarrowableOperand` */
  isNarrowableOperand(this: Pinned<Binder>, e: ExprId): boolean {
    const kind = this.f.exprs[e].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) return this.isNarrowableOperand(kind.target);
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) return this.isNarrowableOperand(kind.right);
    return this.containsNarrowableReference(e);
  }

  flowConditions(this: Pinned<Binder>, expr: ExprId, onTrue: FlowId, onFalse: FlowId): void {
    let isNarrowing: boolean | null = null;
    const ref = new Ref<boolean | null>(isNarrowing);
    const t = this.flowCondition(true, this.flow, expr, ref);
    isNarrowing = ref.value;
    this.addEdge(onTrue, t);
    const ref2 = new Ref<boolean | null>(isNarrowing);
    const f = this.flowCondition(false, this.flow, expr, ref2);
    isNarrowing = ref2.value;
    this.addEdge(onFalse, f);
  }

  flowCondition(this: Pinned<Binder>, sense: boolean, before: FlowId, expr: ExprId, isNarrowing: Ref<boolean | null>): FlowId {
    if (before === UNREACHABLE) return before;
    if (exprIdIsNone(expr)) {
      if (sense) return before;
      return UNREACHABLE;
    }
    // `createFlowCondition`: the keyword determines the branch taken, unless it is
    // parenthesized, an operand of `??`, or the expression before a `?.`.
    const kind = this.f.exprs[expr].kind;
    if (((kind.kind === ExprKindTag.True && !sense) || (kind.kind === ExprKindTag.False && sense)) && !isParenthesized(this.f, expr)) {
      const parentOfExpr = this.b.parentOfExpr(expr);
      done2: {
        if (parentOfExpr.kind === ParentKind.Expr) {
          const p = parentOfExpr.value;
          const kind = this.f.exprs[p].kind;
          if (
            (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Nullish) ||
            isSomeAnd(this.chainOf(p), chainOf => chainOf[1] && chainOf[0] === expr)
          ) {
            break done2;
          }
        }
        return UNREACHABLE;
      }
    }
    if (isNarrowing.value === null) isNarrowing.value = this.isNarrowingExpression(expr);
    if (!isNarrowing.value) return before;
    this.setFlowNodeReferenced(before);
    return this.newFlow({ kind: FlowKind.Cond, before, expr, sense });
  }

  flowMutation(this: Pinned<Binder>, node: Flow): void {
    // `bindChildren`: unreachable code is ignored.
    if (!this.isReached) return;
    this.setFlowNodeReferenced(this.flow);
    this.hasFlowEffects = true;
    this.flow = this.newFlow(node);
    if (flowIdIsSome(this.exceptionTarget)) this.addEdge(this.exceptionTarget, this.flow);
  }

  /** `createFlowCall`: unlike an assignment, it isn't an antecedent of a `catch` or `finally`. */
  flowCall(this: Pinned<Binder>, call: ExprId): void {
    if (!this.isReached) return;
    this.setFlowNodeReferenced(this.flow);
    this.hasFlowEffects = true;
    this.flow = this.newFlow({ kind: FlowKind.Call, before: this.flow, call });
  }

  /**
   * `isLogicalAssignmentExpression`, or `IsLogicalExpression`; only the latter looks through
   * `!`.
   */
  isLogical(this: Pinned<Binder>, e: ExprId): boolean {
    const kind = this.f.exprs[e].kind;
    if (
      kind.kind === ExprKindTag.Assign &&
      kind.op !== 255 &&
      ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish)
    )
      return true;
    for (;;) {
      const kind = this.f.exprs[e].kind;
      if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) {
        e = kind.operand;
      } else {
        if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) return true;
        return false;
      }
    }
  }

  condition(this: Pinned<Binder>, e: ExprId, parent: Parent, onTrue: FlowId, onFalse: FlowId): void {
    const { trueTarget: saved, falseTarget: saved2 } = this;
    this.trueTarget = onTrue;
    this.falseTarget = onFalse;
    if (exprIdIsSome(e)) this.expr(e, parent);
    this.trueTarget = saved;
    this.falseTarget = saved2;
    // An optional chain handles its own conditions.
    if (exprIdIsNone(e) || (!this.isLogical(e) && this.chainOf(e) === null)) this.flowConditions(e, onTrue, onFalse);
  }

  /** `bindAssignmentTargetFlow` */
  assignmentTarget(this: Pinned<Binder>, e: ExprId): void {
    this.assignmentTargetIn(e, true);
  }

  /**
   * `isBound` means that `bindAssignmentTargetFlow` reaches `e`. It doesn't enter a
   * parenthesized pattern, `x!` or an assignment. `GetAssignmentTarget` climbs out of all three,
   * so `markNodeAssignmentsWorker` still treats the names inside them as assigned.
   */
  assignmentTargetIn(this: Pinned<Binder>, e: ExprId, isBound: boolean): void {
    const enters = isBound && !isParenthesized(this.f, e);
    // `(x as T) = v` isn't an assignment to `x` as far as `GetAssignmentTarget` and
    // `isNarrowableReference` are concerned.
    const kind = this.f.exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Array: {
        const items = kind.value;
        this.b.assignmentPatterns.push(e);
        const range = items.range();
        const all = this.f.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const item = exprIdFrom(all[i]);
          const kind = this.f.exprs[item].kind;
          const target = kind.kind === ExprKindTag.Spread ? kind.value : this.destructuringTarget(item);
          this.assignmentTargetIn(target, enters);
        }
        return;
      }
      case ExprKindTag.Object: {
        const props = kind.value;
        this.b.assignmentPatterns.push(e);
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = propIdFrom(i);
          const kind = this.f.props[p].kind;
          const exprId = this.f.props[p].value;
          if (exprIdIsNone(exprId)) continue;
          const target = kind === PropKind.Spread ? exprId : this.destructuringTarget(exprId);
          this.assignmentTargetIn(target, enters);
        }
        return;
      }
      case ExprKindTag.NonNull:
        this.assignmentTargetIn(kind.value, false);
        break;
      case ExprKindTag.Assign:
        this.assignmentTargetIn(kind.target, false);
        break;
      case ExprKindTag.Ident:
        this.assigned.push(e);
        break;
    }
    if (isBound && this.isNarrowableReference(e)) {
      this.flowMutation({ kind: FlowKind.Assign, before: this.flow, target: { kind: FlowTargetKind.Expr, value: e } });
    }
  }

  /** `bindDestructuringTargetFlow`: the target in `target = default`. */
  destructuringTarget(this: Pinned<Binder>, e: ExprId): ExprId {
    const kind = this.f.exprs[e].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const target = kind.target;
      if (!isParenthesized(this.f, e)) return target;
    }
    return e;
  }

  /**
   * Records that `requiresScopeChangeWorker` returns `yes` for a node in the parameters being
   * visited.
   */
  noteScopeChange(this: Pinned<Binder>, yes: boolean): void {
    "use inline";
    if (yes && fnIdIsSome(this.scopeChangeOf)) this.b.requiresScopeChange.room[this.scopeChangeOf] = true;
  }

  file(this: Pinned<Binder>): void {
    // `setCommonJSModuleIndicator`: not in a file that imports or exports.
    if (this.f.isJs && (!this.f.hasModuleSyntax || this.f.isForcedModule)) this.b.commonjsIndicator = findCommonjsIndicator(this.f);
    const isModule = this.f.hasModuleSyntax || this.b.commonjsIndicator !== null;
    // `bindSourceFileAsExternalModule`
    const symbol = this.bindAnonymousDeclaration({ kind: DeclKind.File }, SYM_FLAGS_VALUE_MODULE, ATOM_NONE);
    this.b.fileSymbol = symbol;
    this.getExports(symbol);
    this.pushScope({ kind: ScopeKindTag.File }, isModule ? symbol : SYMBOL_ID_NONE);
    this.flow = this.newFlow({ kind: FlowKind.Start, outer: FLOW_ID_NONE, arrow: false });
    // `setExportContextFlag`: in a declaration file that exports nothing explicitly, everything is exported.
    const next = this.f.kind === FileKind.Declaration && !hasExportDeclarations(this.f, this.f.body);
    const at = this.scope;
    this.b.scopes.room[at] = this.b.scopes.room[at].withIsExportContext(next);
    this.stmts(this.f.body, { kind: ParentKind.File });
    // `bindContainer`: the aliases that JSDoc tags declare at the top level of the file are
    // declared after all its statements are bound.
    if (this.f.isJs) {
      const range = this.f.body.range();
      const all = this.f.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(all[i]);
        const kind = this.f.stmts[s].kind;
        if (kind.kind === StmtKindTag.TypeAlias) {
          const alias = kind.value;
          if ((this.f.aliases[alias].flags & FLAGS_REPARSED) !== 0) {
            this.bindBlockScopedDeclaration({ kind: DeclKind.Alias, value: alias }, SYM_FLAGS_TYPE_ALIAS, SYM_FLAGS_TYPE_ALIAS_EXCLUDES);
          }
        }
      }
    }
    // The attributes of `import .. with { .. }` and `export .. with { .. }` are stored
    // separately from the statements. Those of an import type are bound with the type.
    const list = this.f.importAttributes;
    if ((list !== null ? list.all() : []).length !== 0) {
      this.flow = this.newFlow({ kind: FlowKind.Start, outer: FLOW_ID_NONE, arrow: false });
      const importAttributes = this.f.importAttributes;
      const end = (importAttributes !== null ? importAttributes.all() : []).length;
      for (let i = 0; i < end; i++) {
        const list = this.f.importAttributes;
        const [, attributes]: [u32, u32] = (list !== null ? list.all() : [])[i];
        if (this.b.parentOfExpr(attributes).kind === ParentKind.None) this.expr(attributes, { kind: ParentKind.File });
      }
    }
    // So are the module specifiers that aren't string literals.
    const specifierExpressions = this.f.specifierExpressions;
    if ((specifierExpressions !== null ? specifierExpressions.all() : []).length !== 0) {
      this.flow = this.newFlow({ kind: FlowKind.Start, outer: FLOW_ID_NONE, arrow: false });
      const list = this.f.specifierExpressions;
      const end = (list !== null ? list.all() : []).length;
      for (let i = 0; i < end; i++) {
        const list = this.f.specifierExpressions;
        const specifier = (list !== null ? list.all() : [])[i];
        this.expr(specifier, { kind: ParentKind.File });
      }
    }
    // `declareCommonJSVariable`
    if (this.b.commonjsIndicator !== null) {
      const locals = this.b.scopes.room[this.scope].locals;
      const all: Lasting<u32[]> = [module, exports];
      for (const name of all) {
        if (!this.tables.room[locals].containsKey(name)) {
          const decl: Decl = { kind: DeclKind.CommonJsVariable };
          const flags = SYM_FLAGS_MODULE_EXPORTS;
          const variable = (flags | SYM_FLAGS_FUNCTION_SCOPED_VARIABLE) >>> 0;
          const symbol2 = this.bindAnonymousDeclaration(decl, variable, name);
          this.tables.room[locals].insert(name, symbol2, this.spareNames);
          // Its parent is `module`, which `getSymbolChain` never prints, because its
          // declaration is the file.
          if (name === module) {
            const property = (flags | SYM_FLAGS_PROPERTY) >>> 0;
            this.b.moduleExportsProperty = this.bindAnonymousDeclaration(decl, property, exports);
          }
        }
      }
    }
    if (isModule) this.bindCommonjsTypeExports(symbol);
    this.popScope();
  }

  /**
   * `bindCommonJSTypeExports`: the types and namespaces that `module` exports alongside
   * `export =` are also exports of the `export =` symbol, which then becomes a namespace.
   */
  bindCommonjsTypeExports(this: Pinned<Binder>, module: SymbolId): void {
    const exports = this.tables.room[this.b.symbols.room[module].exports];
    const equals = exports.get(export_equals);
    if (equals === null) return;
    const all = exports.entries();
    const promoted = pinned(new Vec<[u32, u32]>());
    for (const [item, item2] of all) {
      if (!(item !== export_equals && (this.b.symbols.room[item2].flags & (SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE)) !== 0)) continue;
      promoted.push([item, item2]);
    }
    if (promoted.length === 0) return;
    const table = this.getExports(equals);
    this.tables.room[table].extend(promoted, this.spareNames);
    this.b.symbols.room[equals] = this.b.symbols.room[equals].withFlags(
      (this.b.symbols.room[equals].flags | SYM_FLAGS_NAMESPACE_MODULE) >>> 0,
    );
  }

  /**
   * `lookupName`: the symbol named `name` in `scope` itself, or among the exports of the
   * declaration whose body is `scope`.
   */
  lookupName(this: Pinned<Binder>, name: SemaAtom, scope: ScopeId): SymbolId | null {
    const s = this.b.scopes.room[scope];
    const local = this.tables.room[s.locals].get(name);
    if (local !== null) {
      const exportSymbol = this.b.symbols.room[local].exportSymbol;
      return symbolIdIsSome(exportSymbol) ? exportSymbol : local;
    }
    const container = this.symbolOfContainer(scope);
    if (symbolIdIsNone(container)) return null;
    return this.exportOf(container, name);
  }

  /**
   * `container.Symbol()` of the container whose scope is `scope`. Also `NONE` where `fnSymbol`
   * is `NONE` or the object literal has no symbols, since such a symbol has no exports yet.
   */
  symbolOfContainer(this: Pinned<Binder>, scope: ScopeId): SymbolId {
    const s = this.b.scopes.room[scope];
    const kind = s.kind;
    switch (kind.kind) {
      case ScopeKindTag.Fn: {
        const f = kind.value;
        const data = this.f.data(this.f.node<FnId>(f, fnIdToNode));
        if (data.kind === NodeDataKind.Member) {
          const m = data.value;
          return this.b.memberSymbol.room[m];
        }
        if (data.kind === NodeDataKind.Prop) {
          const p = data.value;
          const symbol = this.b.propertySymbol.get({ kind: DeclKind.Property, value: p });
          return symbol ?? SYMBOL_ID_NONE;
        }
        return this.b.fnSymbol.room[f];
      }
      case ScopeKindTag.Class: {
        const c = kind.value;
        return this.b.classSymbol.room[c];
      }
      case ScopeKindTag.Interface: {
        const i = kind.value;
        return this.b.interfaceSymbol.room[i];
      }
      default:
        return s.symbol;
    }
  }

  /** `b.container.Symbol()` */
  containerSymbol(this: Pinned<Binder>): SymbolId {
    const container = this.b.containerScope(this.scope);
    const kind = this.b.scopes.room[container].kind;
    if (kind.kind === ScopeKindTag.Fn) {
      const f = kind.value;
      const data = this.f.data(this.f.node<FnId>(f, fnIdToNode));
      if (data.kind === NodeDataKind.Prop) {
        const method = data.value;
        this.symbolOfEnclosingLiteral(method);
      } else {
        const kind = this.f.fns[f].kind;
        if ((kind === FnKind.Expr || kind === FnKind.Arrow) && symbolIdIsNone(this.b.fnSymbol.room[f])) {
          const name = anonymous_function;
          this.bindAnonymousDeclaration({ kind: DeclKind.Fn, value: f }, SYM_FLAGS_FUNCTION, name);
        }
      }
    }
    return this.symbolOfContainer(container);
  }

  /**
   * `lookupEntity`. `IsEntityNameExpressionEx`: `a["b"]` and `a[0]` are entity names only in
   * JavaScript, and a parenthesized expression isn't one.
   */
  lookupEntity(this: Pinned<Binder>, e: ExprId, scope: ScopeId): SymbolId | null {
    // The names after the first, from the last to the second. This is a loop because `a.b.c`
    // nests as deep as it is long.
    const names = pinned(new Vec<u32>(64));
    let symbolId: SymbolId;
    outer: for (;;) {
      if (isParenthesized(this.f, e)) return null;
      const kind = fileInCheckedKind(this.f, e);
      let obj: u32;
      let name: u32;
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Ident: {
            const name = kind.value;
            const name2 = this.lookupName(name, scope);
            if (name2 === null) return null;
            symbolId = name2;
            break outer;
          }
          case ExprKindTag.Dot: {
            const { obj: obj2, name: name2 } = kind;
            if (!isPrivateNameAt(this.f, fileInNamePos(this.f, e))) {
              obj = obj2;
              name = name2;
              break matched;
            }
            break;
          }
          case ExprKindTag.Index: {
            const { obj: obj2, index } = kind;
            if (this.f.isJs && isStringOrNumericLiteralLike(this.f, index)) {
              obj = obj2;
              name = this.literalName(index);
              break matched;
            }
            break;
          }
        }
        return null;
      }
      names.push(name);
      e = obj;
    }
    let symbol: SymbolId = symbolId;
    const all = names.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const name = all[i];
      const owner = this.initializerSymbol(symbol);
      if (owner === null) return null;
      const exportOf = this.exportOf(owner, name);
      if (exportOf === null) return null;
      symbol = exportOf;
    }
    return symbol;
  }

  /** `getInitializerSymbol` */
  initializerSymbol(this: Pinned<Binder>, symbol: SymbolId): SymbolId | null {
    const symbolData = this.b.symbols.room[symbol];
    const decls = symbolData.decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    const at = symbolData.valueDeclaration;
    if (at >= decls2.length) return null;
    const declaration = decls2[at];
    // `IsFunctionDeclaration`, `IsClassDeclaration`
    switch (declaration.kind) {
      case DeclKind.Fn: {
        const f = declaration.value;
        if (this.b.fns.room[f].owner.kind === FnOwnerKind.Stmt) return symbol;
        break;
      }
      case DeclKind.Class: {
        const c = declaration.value;
        if (this.f.isJs && this.b.classOwner.room[c].kind === ClassOwnerKind.Stmt) return symbol;
        break;
      }
      case DeclKind.Var: {
        const pat = declaration.value;
        // `IsVariableDeclaration`: not a binding element.
        const item = this.b.patParent.room[pat];
        if (item.kind !== PatParentKind.Var) return null;
        const d = item.value;
        const decl = this.f.varDecls[d];
        // `NodeFlagsConst`, a bit that `NodeFlagsAwaitUsing` has too.
        const kind = decl.kind;
        if (!(kind === VarKind.Const || kind === VarKind.AwaitUsing) && !this.f.isJs) return null;
        return this.symbolOfExpandoInitializer(decl.init, typeNodeIdIsSome(decl.ty));
      }
      case DeclKind.ModuleExports: {
        const e = declaration.value;
        if (this.f.isJs) {
          const kind = this.f.exprs[e].kind;
          if (kind.kind !== ExprKindTag.Assign) return null;
          const value = kind.value;
          const annotation = fileInJsdocType(this.f, { kind: JsDocTypeOwnerKind.Assign, value: e });
          return this.symbolOfExpandoInitializer(value, typeNodeIdIsSome(annotation));
        }
        break;
      }
      case DeclKind.ExportsProperty: {
        const e = declaration.value;
        if (this.f.isJs) {
          // `IsBinaryExpression`: there's no case for the call `Object.defineProperty(..)`.
          const kind = this.f.exprs[e].kind;
          if (kind.kind !== ExprKindTag.Assign) return null;
          const value = kind.value;
          const annotation = fileInJsdocType(this.f, { kind: JsDocTypeOwnerKind.Assign, value: e });
          return this.symbolOfExpandoInitializer(value, typeNodeIdIsSome(annotation));
        }
        break;
      }
      case DeclKind.Expando: {
        const e = declaration.value;
        if (this.f.isJs) {
          const kind = this.f.exprs[e].kind;
          if (kind.kind !== ExprKindTag.Assign) return null;
          const value = kind.value;
          const annotation = fileInJsdocType(this.f, { kind: JsDocTypeOwnerKind.Assign, value: e });
          return this.symbolOfExpandoInitializer(value, typeNodeIdIsSome(annotation));
        }
        break;
      }
      case DeclKind.ThisProperty: {
        const e = declaration.value;
        if (this.f.isJs) {
          const kind = this.f.exprs[e].kind;
          if (kind.kind !== ExprKindTag.Assign) return null;
          const value = kind.value;
          const annotation = fileInJsdocType(this.f, { kind: JsDocTypeOwnerKind.Assign, value: e });
          return this.symbolOfExpandoInitializer(value, typeNodeIdIsSome(annotation));
        }
        break;
      }
    }
    return null;
  }

  /**
   * `IsExpandoInitializer`, `initializer.Symbol()`. `bindAnonymousDeclaration` gives every
   * function expression, arrow function and object literal a symbol. Here an unnamed one gets
   * its symbol lazily, on first request.
   */
  symbolOfExpandoInitializer(this: Pinned<Binder>, init: ExprId, isAnnotated: boolean): SymbolId | null {
    // Parentheses aren't skipped, so `({})` isn't an expando initializer.
    if (exprIdIsNone(init) || isParenthesized(this.f, init)) return null;
    const kind = this.f.exprs[init].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const func = kind.value;
        if (symbolIdIsNone(this.b.fnSymbol.room[func])) {
          const name = anonymous_function;
          this.bindAnonymousDeclaration({ kind: DeclKind.Fn, value: func }, SYM_FLAGS_FUNCTION, name);
        }
        return this.b.fnSymbol.room[func];
      }
      case ExprKindTag.Class: {
        const c = kind.value;
        if (this.f.isJs) return this.b.classSymbol.room[c];
        break;
      }
      case ExprKindTag.Object: {
        const props = kind.value;
        if (this.f.isJs && props.isEmpty() && !isAnnotated) {
          if (symbolIdIsNone(this.b.exprSymbol.room[init])) {
            const decl: Decl = { kind: DeclKind.ObjectLiteral, value: init };
            const flags = SYM_FLAGS_OBJECT_LITERAL;
            this.bindAnonymousDeclaration(decl, flags, object_literal);
          }
          return this.b.exprSymbol.room[init];
        }
        break;
      }
    }
    return null;
  }

  /** `symbol.Exports[name]` */
  exportOf(this: Pinned<Binder>, symbol: SymbolId, name: SemaAtom): SymbolId | null {
    const exports = this.b.symbols.room[symbol].exports;
    if (tableIdIsNone(exports)) return null;
    return this.tables.room[exports].get(name);
  }

  /** True if a declaration other than an assignment declares `name` among `symbol`'s exports. */
  hasExport(this: Pinned<Binder>, symbol: SymbolId, name: SemaAtom): boolean {
    "use inline";
    const exportOf = this.exportOf(symbol, name);
    return exportOf !== null && (this.b.symbols.room[exportOf].flags & SYM_FLAGS_ASSIGNMENT) === 0;
  }

  /**
   * `bindExpandoPropertyAssignment`: returns `b.blockScopeContainer` at `e`, which is bound in
   * `scope`. A decorator or a computed name is a child of the node it decorates or names, but it
   * isn't bound in that node's scope. Returns `null` for an object literal, a JSX element's
   * attributes or a type literal. Those are containers (`GetContainerFlags`) with neither locals
   * nor exports.
   */
  containerOfExpando(
    this: Pinned<Binder>,
    e: ExprId,
    scope: ScopeId,
    longClimbs: Pinned<HashMap<ExprId, Parent, typeof OfExprId>>,
  ): ScopeId | null {
    const { f, b } = this;
    const parentOfEnclosingExpressions = this.parentOfEnclosingExpressions(e, longClimbs);
    let m: MemberId;
    switch (parentOfEnclosingExpressions.kind) {
      case ParentKind.Prop:
      case ParentKind.PropKey:
        return null;
      case ParentKind.MethodKey: {
        const p = parentOfEnclosingExpressions.value;
        const func = f.functionOf(f.node<PropId>(p, propIdToNode));
        return fnIdIsSome(func) ? b.fns.room[func].scope : null;
      }
      case ParentKind.ParamDecorator: {
        const p = parentOfEnclosingExpressions.value;
        const func = b.paramFn.room[p];
        return fnIdIsSome(func) ? b.fns.room[func].scope : null;
      }
      case ParentKind.MemberKey:
        m = parentOfEnclosingExpressions.value;
        break;
      case ParentKind.MemberDecorator:
        m = parentOfEnclosingExpressions.value;
        break;
      case ParentKind.ClassDecorator: {
        const c = parentOfEnclosingExpressions.value;
        return b.classScope.room[c];
      }
      default:
        return this.declarationScopeAt(scope);
    }
    const item = b.memberOwner.room[m];
    if (fnIdIsSome(f.members[m].func)) {
      const func = f.members[m].func;
      return fnIdIsSome(func) ? b.fns.room[func].scope : null;
    }
    switch (item.kind) {
      case MemberOwnerKind.Class: {
        const c = item.value;
        return b.classScope.room[c];
      }
      case MemberOwnerKind.Interface: {
        const i = item.value;
        return b.interfaceScope.room[i];
      }
      case MemberOwnerKind.TypeLiteral:
      case MemberOwnerKind.None:
        return null;
    }
    unreachable();
  }

  /**
   * The first ancestor of `e` that isn't an expression. An operand of a comma chain of minified code has as many operators
   * above it as operands follow it. So a climb that gets long notes its end at each expression it passes from there on, and
   * the next one stops there.
   */
  parentOfEnclosingExpressions(this: Pinned<Binder>, e: ExprId, longClimbs: Pinned<HashMap<ExprId, Parent, typeof OfExprId>>): Parent {
    const passed = pinned(new Vec<u32>());
    let parent = this.b.parentOfExpr(e);
    let steps: usize = 0;
    for (;;) {
      if (parent.kind !== ParentKind.Expr) break;
      const outer = parent.value;
      if (!exprIdIsSome(outer)) break;
      steps++;
      if (steps > SHORT_CLIMB) {
        const end = longClimbs.lookUp(outer);
        if (end !== undefined) {
          parent = end;
          break;
        }
        passed.push(outer);
      }
      parent = this.b.parentOfExpr(outer);
    }
    if (passed.length !== 0) {
      for (const item of passed.all()) longClimbs.insert(item, parent);
    }
    return parent;
  }

  /**
   * `bindDeferredExpandoAssignments`: `f.name = value`, `f[key] = value` and, in JavaScript,
   * `Object.defineProperty(f, key, descriptor)` declare a property of `f`.
   */
  bindDeferredExpandoAssignments(this: Pinned<Binder>): void {
    const assignments = pinned(this.expandoAssignments.taken());
    const longClimbs = pinned(HashMap.default2<ExprId, Parent, typeof OfExprId>(OfExprId));
    const all = assignments.all();
    for (const [e, scope] of all) {
      const scope2 = this.containerOfExpando(e, scope, longClimbs);
      if (scope2 === null) continue;
      // `getParentOfPropertyAssignment`, `getDeclarationName`: the text of a literal key. `key` is `NONE` for `obj.name`.
      let obj: u32;
      const kind = this.f.exprs[e].kind;
      let name: u32;
      let key: u32;
      if (kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        // `GetAssignmentDeclarationKind` tests the JavaScript kinds before `JSDeclarationKindProperty`.
        if (isParenthesized(this.f, target) || assignmentDeclarationKind(this.f, e).kind !== JsDeclarationKindTag.None) continue;
        const exprKind = fileInCheckedKind(this.f, target);
        if (exprKind.kind === ExprKindTag.Dot && !isPrivateNameAt(this.f, fileInNamePos(this.f, target))) {
          const { obj: obj2, name: name2 } = exprKind;
          obj = obj2;
          name = name2;
          key = EXPR_ID_NONE;
        } else if (exprKind.kind === ExprKindTag.Index) {
          const { obj: obj2, index } = exprKind;
          obj = obj2;
          name = this.literalName(index);
          key = index;
        } else {
          continue;
        }
      } else if (kind.kind === ExprKindTag.Call) {
        const propertyCall = definePropertyCall(this.f, e);
        if (propertyCall === null) continue;
        const [propertyCallObj, propertyCallKey] = propertyCall;
        obj = propertyCallObj;
        name = this.literalName(propertyCallKey);
        key = propertyCallKey;
      } else {
        continue;
      }
      if (atomIsNone(name) && exprIdIsNone(key)) continue;
      const symbol2 = this.lookupEntity(obj, scope2);
      let symbol: SymbolId;
      if (symbol2 !== null) {
        symbol = symbol2;
      } else {
        const symbol2 = this.lookupEntity(obj, this.b.containerScope(scope2));
        if (symbol2 !== null) symbol = symbol2;
        else continue;
      }
      const owner = this.initializerSymbol(symbol);
      if (owner === null) continue;
      // "We declare expandos only when there are no non-expando declarations for that name."
      if (atomIsSome(name) && this.hasExport(owner, name)) continue;
      const exports = this.getExports(owner);
      const flags = SYM_FLAGS_PROPERTY | SYM_FLAGS_ASSIGNMENT;
      const decl: Decl = { kind: DeclKind.Expando, value: e };
      if (atomIsSome(name)) {
        this.declareSymbol(exports, owner, decl, flags, SYM_FLAGS_PROPERTY_EXCLUDES);
      } else {
        // `isLateBindableAST`: a key such as `a + b` or `-1` isn't a property name.
        if (isEntityNameExpression(this.f, key)) this.addLateBoundAssignmentDeclarationToSymbol(decl, owner);
        // The parent is the one `lateBindMember` assigns to the symbol it creates.
        const symbol2 = this.bindAnonymousDeclaration(decl, flags, computed);
        this.b.symbols.room[symbol2] = this.b.symbols.room[symbol2].withParent(owner);
      }
      this.b.expandoDeclarations.push(e);
    }
    this.expandoAssignments.become(assignments);
    sortPart(this.b.expandoDeclarations.room, 0, this.b.expandoDeclarations.length, (x, y) => exprIdCmp(x, y));
  }

  listNestedNames(this: Pinned<Binder>): void {
    let count: usize = 0;
    for (const s of this.b.scopes.all()) {
      if (!(symbolIdIsNone(s.symbol) && scopeIdIsSome(s.parent) && tableIdIsSome(s.locals))) continue;
      count += this.tables.room[s.locals].len();
    }
    if (count === 0) return;
    const words = nextPowerOfTwo(Math.trunc(count / 8) + 1);
    fill(this.b.nestedNames, words, 0n);
    for (const s of this.b.scopes.all()) {
      if (!(symbolIdIsNone(s.symbol) && scopeIdIsSome(s.parent) && tableIdIsSome(s.locals))) continue;
      for (const entry of this.tables.room[s.locals].entries()) {
        const [word, bit] = bitOfNestedName(words, entry[0]);
        this.b.nestedNames.room[word] |= bit;
      }
    }
  }

  mayBeNestedName(this: Pinned<Binder>, name: SemaAtom): boolean {
    "use inline";
    const nestedNames = this.b.nestedNames;
    if (nestedNames.length === 0) return false;
    const [word, bit] = bitOfNestedName(nestedNames.length, name);
    return (nestedNames.room[word] & bit) !== 0n;
  }

  /**
   * `Resolve` for the value `name`, limited to what the file declares. Runs once everything is
   * declared. Returns `null` for `argumentsSymbol`.
   */
  resolve(this: Pinned<Binder>, scope: ScopeId, name: SemaAtom): SymbolId | null {
    const { b, tables } = this;
    // `lastLocation`: the kind of the scope the search has just left.
    let from: ScopeKind = { kind: ScopeKindTag.Block };
    if (name !== KNOWN_arguments && !this.mayBeNestedName(name)) {
      while (scopeIdIsSome(scope)) {
        const s = b.scopes.room[scope];
        if (symbolIdIsSome(s.symbol) || scopeIdIsNone(s.parent)) break;
        from = s.kind;
        scope = s.parent;
      }
    }
    while (scopeIdIsSome(scope)) {
      const s = b.scopes.room[scope];
      // Same as `Bound.propertyWithInvalidInitializer`, but the tables aren't flattened
      // yet. `Resolve` eventually returns nil, so the name is left to `Files.resolve`, which
      // reports the reason.
      const kind = s.kind;
      if (kind.kind === ScopeKindTag.PropertyDeclaration || kind.kind === ScopeKindTag.PropertyType) {
        const constructor_ = kind.second;
        const local = tables.room[b.scopes.room[b.fns.room[constructor_].scope].locals].get(name);
        if (local !== null && (b.symbols.room[local].flags & SYM_FLAGS_VALUE) !== 0) return SYMBOL_ID_NONE;
      }
      // `meaning&ast.SymbolFlagsType`: a class's or interface's type parameter shares one
      // symbol with the member of the same name, and the member isn't in scope.
      const symbol = tables.room[s.locals].get(name);
      if (symbol !== null) {
        const kind = s.kind;
        if (
          !(
            (kind.kind === ScopeKindTag.Class || kind.kind === ScopeKindTag.Interface) &&
            (b.symbols.room[symbol].flags & SYM_FLAGS_TYPE_PARAMETER) !== 0
          ) &&
          (b.symbols.room[symbol].flags & (SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE | SYM_FLAGS_ALIAS)) !== 0
        ) {
          const scopeKind = from;
          if (
            !(
              scopeKind.kind === ScopeKindTag.TypeParamList ||
              scopeKind.kind === ScopeKindTag.Param ||
              scopeKind.kind === ScopeKindTag.ReturnType ||
              scopeKind.kind === ScopeKindTag.Extends
            ) ||
            b.isVisibleFrom(from, b.symbols.room[symbol].flags, SYM_FLAGS_VALUE)
          ) {
            const local = b.symbols.room[symbol];
            const isExported = (local.flags & SYM_FLAGS_EXPORT_VALUE) !== 0 && symbolIdIsSome(local.exportSymbol);
            return isExported ? local.exportSymbol : symbol;
          }
        }
      }
      // The name `default` doesn't resolve in the scope that exports it. For an enum and a
      // namespace merged into one symbol, the enum scope sees only the members and the
      // namespace scope everything but the members.
      // "purely an export specifier, it is not actually considered in scope"
      // An export of a CommonJS module is only in scope inside the module if it is a
      // type.
      if (symbolIdIsSome(s.symbol) && name !== KNOWN_default) {
        const tablesSymbol = tables.room[b.symbols.room[s.symbol].exports].get(name);
        if (
          tablesSymbol !== null &&
          !((b.symbols.room[tablesSymbol].flags & SYM_FLAGS_EXPORT_ONLY) !== 0 && b.isExternalModule(this.f, scope)) &&
          !(
            s.kind.kind === ScopeKindTag.File &&
            b.commonjsIndicator !== null &&
            (b.symbols.room[tablesSymbol].flags & SYM_FLAGS_TYPE) === 0
          )
        ) {
          const kind = s.kind;
          if (
            (b.symbols.room[tablesSymbol].flags &
              (kind.kind === ScopeKindTag.Enum
                ? SYM_FLAGS_ENUM_MEMBER
                : ((SYM_FLAGS_VALUE | SYM_FLAGS_ALIAS) & SYM_FLAGS_MODULE_MEMBER) >>> 0)) !==
            0
          )
            return tablesSymbol;
        }
      }
      // A method's or accessor's name is its child, so its locals are searched. From there
      // `useResult` is false for a type and for a function scoped variable.
      const kind2 = s.kind;
      if (kind2.kind === ScopeKindTag.FunctionName) {
        const f = kind2.value;
        const tablesSymbol = tables.room[b.scopes.room[b.fns.room[f].scope].locals].get(name);
        if (
          tablesSymbol !== null &&
          (b.symbols.room[tablesSymbol].flags & (SYM_FLAGS_VALUE | SYM_FLAGS_ALIAS)) !== 0 &&
          (b.symbols.room[tablesSymbol].flags & SYM_FLAGS_VALUE & (SYM_FLAGS_TYPE | SYM_FLAGS_FUNCTION_SCOPED_VARIABLE)) === 0
        )
          return tablesSymbol;
      }
      if (name === KNOWN_arguments) {
        const kind = s.kind;
        if (kind.kind === ScopeKindTag.Fn || kind.kind === ScopeKindTag.FunctionName) {
          const f = kind.value;
          if (b.hasArguments(this.f, f)) return null;
        }
      }
      from = s.kind;
      scope = s.parent;
    }
    return SYMBOL_ID_NONE;
  }

  /**
   * `containsArgumentsReference`. Its `visit` recurses. Here `toVisit` is an explicit stack of
   * the nodes left to visit, so a deep expression can't overflow the call stack.
   */
  containsArgumentsReference(this: Pinned<Binder>, func: FnId): boolean {
    const f = this.f;
    const toVisit = pinned(new Vec<u32>(128));
    toVisit.push(f.withBody(f.node<FnId>(func, fnIdToNode)));
    while (toVisit.length > 0) {
      const node = toVisit.pop();
      if (nodeIsNone(node)) continue;
      const kind = f.withKind(node);
      switch (kind) {
        case Kind.Identifier:
          if (this.isNamedArguments(node) && this.isArgumentsSymbolAt(node)) return true;
          continue;
        case Kind.PropertyDeclaration:
        case Kind.MethodDeclaration:
        case Kind.GetAccessor:
        case Kind.SetAccessor:
          if (f.withKind(f.withName(node)) === Kind.ComputedPropertyName) {
            toVisit.push(f.withName(node));
            continue;
          }
          break;
        case Kind.PropertyAccessExpression:
        case Kind.ElementAccessExpression:
          toVisit.push(f.expression(node));
          continue;
        case Kind.PropertyAssignment:
          toVisit.push(f.initializer(node));
          continue;
      }
      if (Binder.nodeStartsNewLexicalEnvironment(kind) || f.isPartOfTypeNode(node)) continue;
      const firstChild = toVisit.length;
      f.forEachChild(node, child => {
        toVisit.push(child);
        return false;
      });
      reversePart(toVisit.room, firstChild, toVisit.length);
    }
    return false;
  }

  /** `nodeStartsNewLexicalEnvironment` */
  static nodeStartsNewLexicalEnvironment(kind: Kind): boolean {
    switch (kind) {
      case Kind.Constructor:
      case Kind.FunctionExpression:
      case Kind.FunctionDeclaration:
      case Kind.ArrowFunction:
      case Kind.MethodDeclaration:
      case Kind.GetAccessor:
      case Kind.SetAccessor:
      case Kind.ModuleDeclaration:
      case Kind.SourceFile:
        return true;
      default:
        return false;
    }
  }

  /**
   * `node.Text() == c.argumentsSymbol.Name` for an identifier. The HIR stores a
   * `JsxNamespacedName`'s text in one piece, `namespace:name`.
   */
  isNamedArguments(this: Pinned<Binder>, node: Node): boolean {
    const f = this.f;
    const nodePart = nodePart_205(node);
    let half: usize;
    if (nodePart !== null && nodePart === Part.Namespace) half = 0;
    else if (nodePart !== null && nodePart === Part.LocalName) half = 1;
    else return f.withText(node) === KNOWN_arguments;
    const whole = f.withText(f.parent(node));
    if (!atomIsSome(whole)) return false;
    const iterator = split(this.atoms.bytes(whole), letters(":"));
    let found: Bytes | null = null;
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(count++ >= half)) continue;
      found = next;
      break;
    }
    return found !== null && isText(found, "arguments");
  }

  /** `c.IsArgumentsSymbol(c.getResolvedSymbol(node))` for an identifier named `arguments`. */
  isArgumentsSymbolAt(this: Pinned<Binder>, node: Node): boolean {
    const data = this.f.data(node);
    if (data.kind === NodeDataKind.Expr) {
      const e = data.value;
      return !(searchBy(this.b.argumentsObjects.all(), x => exprIdCmp(x, e)) instanceof ThrownUsize);
    }
    const scope = this.scopeOfName(node);
    const symbol = this.resolve(scope, KNOWN_arguments);
    if (symbol === null) return true;
    this.b.namesResolvedForArguments.push([node, scope, symbol]);
    return false;
  }

  /** The scope where `Resolve` starts looking up `name`, an identifier that isn't an expression. */
  scopeOfName(this: Pinned<Binder>, name: Node): ScopeId {
    const f = this.f;
    const node = f.parent(name);
    let below: Node = name;
    let next: Node = node;
    for (;;) {
      const b = this.b;
      const data = f.data(next);
      let scope: ScopeId;
      matched: {
        arm: {
          switch (data.kind) {
            case NodeDataKind.None:
            case NodeDataKind.File:
              return 0;
            case NodeDataKind.Member: {
              if (below === f.withName(next) && fnIdIsSome(f.functionOf(next))) break arm;
              const m = data.value;
              if (f.withKind(below) === Kind.Decorator) {
                // "Decorators are resolved at the class declaration."
                scope = b.memberScope.room[m];
                break matched;
              }
              scope = this.scopeOfPropertyDeclaration(data.value);
              break matched;
            }
            case NodeDataKind.Prop:
              if (below === f.withName(next) && fnIdIsSome(f.functionOf(next))) break arm;
              break;
            case NodeDataKind.EnumMember: {
              const m = data.value;
              scope = b.enumScope.room[b.enumMemberOwner.room[m]];
              break matched;
            }
            case NodeDataKind.TypeParam: {
              const p = data.value;
              scope = b.typeParamScope.room[p];
              break matched;
            }
            case NodeDataKind.Expr: {
              const e = data.value;
              const kind = f.exprs[e].kind;
              if (kind.kind === ExprKindTag.Class) {
                const c = kind.value;
                scope = b.classScope.room[c];
              } else if (kind.kind === ExprKindTag.Fn) {
                const func = kind.value;
                scope = b.fns.room[func].scope;
              } else {
                scope = SCOPE_ID_NONE;
              }
              break matched;
            }
            case NodeDataKind.Part: {
              const { first: part, second: row } = data;
              const data2 = f.data(row);
              if (data2.kind === NodeDataKind.Stmt) {
                const s = data2.value;
                const kind = f.stmts[s].kind;
                if (part === Part.CatchClause && kind.kind === StmtKindTag.Try) {
                  const handler = kind.handler;
                  scope = b.stmtScope.room[handler];
                } else if (part === Part.Body && kind.kind === StmtKindTag.Switch) {
                  const cases = kind.cases;
                  // The `CaseBlock`. One without a statement declares nothing.
                  const from = cases.start;
                  const end = (cases.start + cases.len) >>> 0;
                  let found: u32 | null = null;
                  for (let i = from; i < end; i++) {
                    const case_ = caseIdFrom(i);
                    const range = f.cases[case_].body.range();
                    const ids = f.ids;
                    const [rangeFrom, to] = range;
                    if (rangeFrom < to) {
                      found = stmtIdFrom(ids[rangeFrom]);
                      break;
                    }
                  }
                  scope = found !== null ? b.stmtScope.room[found] : SCOPE_ID_NONE;
                } else {
                  scope = SCOPE_ID_NONE;
                }
              } else {
                scope = SCOPE_ID_NONE;
              }
              break matched;
            }
            case NodeDataKind.Stmt: {
              const s = data.value;
              const kind = f.stmts[s].kind;
              matched2: {
                let body: StmtId;
                arm2: {
                  switch (kind.kind) {
                    case StmtKindTag.Class: {
                      const c = kind.value;
                      scope = b.classScope.room[c];
                      break matched2;
                    }
                    case StmtKindTag.Interface: {
                      const i = kind.value;
                      scope = b.interfaceScope.room[i];
                      break matched2;
                    }
                    case StmtKindTag.TypeAlias: {
                      const a = kind.value;
                      scope = b.aliasScope.room[a];
                      break matched2;
                    }
                    case StmtKindTag.Enum: {
                      const e = kind.value;
                      if (below !== f.withName(next)) {
                        // "If lastLocation is the name of a namespace or enum, skip the parent"
                        scope = b.enumScope.room[e];
                        break matched2;
                      }
                      break;
                    }
                    case StmtKindTag.For:
                      body = kind.body;
                      break arm2;
                    case StmtKindTag.ForIn:
                      body = kind.body;
                      break arm2;
                    case StmtKindTag.ForOf:
                      body = kind.body;
                      break arm2;
                  }
                  scope = b.stmtScope.room[s];
                  break matched2;
                }
                scope = b.stmtScope.room[body];
              }
              break matched;
            }
          }
          scope = SCOPE_ID_NONE;
          break matched;
        }
        // `Resolve` finds `arguments` at a method or an accessor wherever it comes from.
        scope = b.fns.room[f.functionOf(next)].scope;
      }
      if (scopeIdIsSome(scope)) return scope;
      const nextParent = f.parent(next);
      below = next;
      next = nextParent;
    }
  }

  /**
   * The scope of member `m`'s name and initializer. `members` only creates a
   * `ScopeKind.PropertyDeclaration` around expressions and doesn't store it.
   */
  scopeOfPropertyDeclaration(this: Pinned<Binder>, m: MemberId): ScopeId {
    const enclosingScope = this.b.memberScope.room[m];
    const owner = this.b.memberOwner.room[m];
    const constructor_ =
      owner.kind === MemberOwnerKind.Class && this.f.members[m].kind === MemberKind.Property && !this.isStatic(m, owner)
        ? this.findConstructorDeclaration(this.f.classes[owner.value].members)
        : FN_ID_NONE;
    if (fnIdIsNone(constructor_) || scopeIdIsNone(enclosingScope)) return enclosingScope;
    const current = this.scope;
    this.scope = enclosingScope;
    const scope = this.pushScope({ kind: ScopeKindTag.PropertyDeclaration, first: m, second: constructor_ }, SYMBOL_ID_NONE);
    this.scope = current;
    return scope;
  }

  finish(this: Pinned<Binder>): void {
    this.listNestedNames();
    // Resolves names, now that everything is declared.
    const idents = pinned(this.idents.taken());
    const list = this.f.jsx;
    const hasJsx = (list !== null ? list.all() : []).length !== 0;
    const recentlyResolved = (recentlyResolvedHere ??= pinned(new RecentlyResolved())).all;
    recentlyResolved.fill([SCOPE_ID_NONE, ATOM_NONE, null]);
    const all = idents.all();
    for (const [expr, scope] of all) {
      const kind = this.f.exprs[expr].kind;
      if (kind.kind !== ExprKindTag.Ident) continue;
      const name = kind.value;
      // `getResolvedSymbol`: a missing identifier isn't resolved, although a declaration
      // whose name is missing is named "".
      if (name === empty) continue;
      const key: u64 = wrapU64(u64(scope) << 32n) | u64(name);
      const slot = int(wrapU64(key * 0x9e3779b97f4a7c15n) >> 56n);
      if (!(recentlyResolved[slot][0] === scope && recentlyResolved[slot][1] === name)) {
        const next = this.resolve(scope, name);
        recentlyResolved[slot] = [scope, name, next];
      }
      const symbol = recentlyResolved[slot][2];
      if (symbol === null) {
        this.b.argumentsObjects.push(expr);
        continue;
      }
      this.b.exprSymbol.room[expr] = symbol;
      // There are two for every `<div></div>`, and only the baseline writers resolve them.
      let holds = hasJsx;
      if (holds) {
        const parentOfExpr = this.b.parentOfExpr(expr);
        done2: {
          if (parentOfExpr.kind === ParentKind.Expr) {
            const x = parentOfExpr.value;
            const kind = this.f.exprs[x].kind;
            if (kind.kind === ExprKindTag.Jsx) {
              const j = kind.value;
              const list = this.f.jsx;
              if ((list !== null ? list.all() : [])[j].tag === expr || (this.f.jsx !== null ? this.f.jsx.all() : [])[j].closeTag === expr) {
                holds = true;
                break done2;
              }
            }
          }
          holds = false;
        }
      }
      if (holds && this.isIntrinsicJsxIdentifier(expr)) continue;
      if (symbolIdIsNone(symbol)) {
        this.b.freeIdents.push([expr, scope]);
      } else if ((this.b.symbols.room[symbol].flags & (SYM_FLAGS_VALUE | SYM_FLAGS_ALIAS)) >>> 0 === SYM_FLAGS_ALIAS) {
        // This tests for `ALIAS` without `VALUE`, not just for a missing `VALUE`. A conflicting
        // declaration overwrites a local's `ExportSymbol` with its own symbol, which may be
        // neither a value nor an alias.
        this.b.aliasIdents.push([expr, scope]);
      }
    }
    this.idents.become(idents);
    const assigned = pinned(this.assigned.taken());
    for (const expr of assigned.all()) {
      const symbol = this.b.exprSymbol.room[expr];
      if (symbolIdIsSome(symbol)) {
        this.b.symbols.room[symbol] = this.b.symbols.room[symbol].withFlags((this.b.symbols.room[symbol].flags | SYM_FLAGS_ASSIGNED) >>> 0);
        this.b.assignments.push([symbol, expr]);
      }
    }
    this.assigned.become(assigned);
    sortPart(this.b.assignments.room, 0, this.b.assignments.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    sortPart(this.b.typeQueryOperands.room, 0, this.b.typeQueryOperands.length, (x, y) => exprIdCmp(x, y));
    // A pattern with a default is gone through for its own assignment and for the pattern around it.
    sortPart(this.b.assignmentPatterns.room, 0, this.b.assignmentPatterns.length, (x, y) => exprIdCmp(x, y));
    this.b.assignmentPatterns.dedup((x, y) => x === y);
    this.b.listsAssignmentPatterns = true;
    sortPart(this.b.uncheckedExprs.room, 0, this.b.uncheckedExprs.length, (x, y) => exprIdCmp(x, y));
    sortPart(this.b.uncheckedTypes.room, 0, this.b.uncheckedTypes.length, (x, y) => typeNodeIdCmp(x, y));
    sortPart(this.b.freeIdents.room, 0, this.b.freeIdents.length, (x, y) => exprIdCmp(x[0], y[0]));
    sortPart(this.b.aliasIdents.room, 0, this.b.aliasIdents.length, (x, y) => exprIdCmp(x[0], y[0]));
    sortPart(this.b.argumentsObjects.room, 0, this.b.argumentsObjects.length, (x, y) => exprIdCmp(x, y));
    // `checkUnmatchedJSDocParameters`: a function that refers to `arguments` is checked less
    // strictly.
    const f = this.f;
    // FOR SPEED: no identifier is named `arguments` unless the text has the word or an escape.
    const functionsWithParamTags = f.functionsWithParamTags;
    const hasTheName =
      (functionsWithParamTags !== null ? functionsWithParamTags.all() : []).length !== 0 &&
      (contains(cowDeref_U8s(f.text), letters("arguments")) || contains(cowDeref_U8s(f.text), letters("\\u")));
    const diagnostics = cowDeref<[FnId, Pinned<Diagnostic>]>(f.jsdocParamErrors);
    const vec: Pinned<Vec<[usize, [FnId, Pinned<Diagnostic>]]>> = new Vec<[usize, [u32, Pinned<Diagnostic>]]>();
    vec.reserve(diagnostics.length);
    for (let item = 0; item < diagnostics.length; item++) vec.push([item, diagnostics[item]]);
    let errors = vec.all();
    const list2 = f.functionsWithParamTags;
    const all2: Lasting<u32[]> = list2 !== null ? list2.all() : [];
    for (const func of all2) {
      const containsArguments = hasTheName && this.containsArgumentsReference(func);
      for (;;) {
        const left = errors;
        if (!(left.length > 0 && left[0][1][0] === func)) break;
        errors = subarray(left, 1);
        const fnId: [usize, [FnId, Pinned<Diagnostic>]] | null = left[0];
        if (fnId === null) break;
        const index = fnId[0];
        const diagnostic = fnId[1][1];
        if ((diagnostic.code === 8029) === containsArguments) this.b.jsdocParamErrors.push(index >>> 0);
      }
    }
    sharedSortUnstableByKey(this.b.inferPositions.all(), p => p[0], u32Cmp);
    this.bindDeferredExpandoAssignments();
    // Flatten the tables.
    this.b.tables.reserve(this.tables.length);
    const tables = this.tables.all();
    let sum: usize = 0;
    for (const table of tables) sum += table.len();
    this.b.entries.reserve(sum);
    let largeEntryCount: usize = 0;
    for (const table of this.tables.all()) {
      const start = this.b.entries.length;
      let isSorted: boolean = true;
      let previous: SymbolId = 0;
      for (const entry of table.entries()) {
        isSorted &&= symbolIdCmp(previous, entry[1]) <= 0;
        previous = entry[1];
        this.b.entries.push(entry);
      }
      // A symbol is only ever inserted under its own name, so the keys are distinct, and the result doesn't depend
      // on the order in which a hash map yields its entries.
      if (!isSorted) sortPart(this.b.entries.room, start, this.b.entries.length, (x, y) => symbolIdCmp(x[1], y[1]));
      const len = table.len();
      if (len > 8) largeEntryCount += len;
      this.b.tables.push([start, len >>> 0]);
    }
    this.b.largeTables.reserve(largeEntryCount);
    const all3 = this.b.tables.all();
    const count = all3.length;
    for (let part = 0; part < count; part++) {
      const item = all3[part];
      if (item[1] <= 8) continue;
      const [start, len] = item;
      const names = subarray(this.b.entries.room, start, (start + len) >>> 0);
      const namesCount = names.length;
      for (let i = 0; i < namesCount; i++) {
        const entryIndex = start + i;
        const k = names[i][0];
        this.b.largeTables.insert([part, k], entryIndex);
      }
    }
    // Write out the labels' edges.
    const labels = this.labelEdges.all();
    let sum2: usize = 0;
    for (const label of labels) {
      if (!flowIdIsSome(label.node)) continue;
      sum2 += label.edges.length;
    }
    this.b.flowEdges.reserve(sum2);
    const flows = this.b.flow.all();
    for (let i = 0; i < flows.length; i++) {
      const flow = flows[i];
      if (!(flow.kind === FlowKind.Label || flow.kind === FlowKind.Loop)) continue;
      let start: u32 = flow.start;
      let len: u32 = flow.len;
      const edges = this.labelEdges.room[start].edges;
      start = this.b.flowEdges.length;
      flows[i] = withStartOfFlow(flows[i], start);
      len = edges.length;
      flows[i] = withLenOfFlow(flows[i], len);
      for (const edge of edges.all()) this.b.flowEdges.push(edge);
    }
    holdScraps();
    const [depth, dependsOnOrder] = measureFlow(this.b.flow.all(), this.b.flowEdges.all(), this.b.flowShared.all());
    releaseScraps();
    this.b.flowDepth = depth;
    this.b.hasLoopTypesThatDependOnOrder = dependsOnOrder;
    // `collectExternalModuleReferences`
    const specifierUses = this.f.specifierUses;
    const dynamic = pinned(new Vec<[u32, u32]>());
    for (const specifierUse of specifierUses) {
      if (!(specifierKindIsDynamic(specifierUse.kind) && atomIsSome(specifierUse.spec))) continue;
      dynamic.push([specifierUse.pos, specifierUse.spec]);
    }
    sortPart(dynamic.room, 0, dynamic.length, (x, y) => {
      return orderOf(x[0], y[0]);
    });
    for (const item of dynamic.all()) this.b.specifiers.push(item[1]);
    const seen = pinned(new HashSet<SemaAtom, typeof OfU32>(Places.new(), new Vec<u32>(), OfU32));
    this.b.specifiers.retain(s => seen.insert(s));
    if (this.b.ambientSpecifiers.length !== 0) this.b.ambientSpecifiers.retain(s => seen.insert(s));
    if (this.b.moduleAugmentations.length !== 0) this.b.moduleAugmentations.retain(s => seen.insert(s));
    this.finishRuntimeBindings();
  }

  /** Moves `items[first..]` to the end of `ids`. Returns their start and length. */
  static list(ids: Pinned<Vec<u32>>, items: Pinned<Vec<u32>>, first: usize): [u32, u32] {
    "use inline";
    const start = ids.length;
    const len = items.length - first;
    if (len !== 0) {
      ids.add(subarray(items.room, first, items.length));
      items.truncate(first);
    }
    return [start, len];
  }

  /** `bindChildren` for a block, the body of a namespace or the file. */
  stmts(this: Pinned<Binder>, list: IdList<StmtId>, parent: Parent): void {
    this.statementLists.push(list);
    if (this.flow === UNREACHABLE) {
      // `bindEachChild`
      const range = list.range();
      const all = this.f.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(all[i]);
        this.stmt(s, parent);
      }
    } else {
      // `bindEachStatementFunctionsFirst`: function declarations are hoisted to the top of
      // the block.
      const range = list.range();
      const all = this.f.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(all[i]);
        if (this.f.stmts[s].kind.kind === StmtKindTag.Fn) this.stmt(s, parent);
      }
      const listRange = list.range();
      const ids = this.f.ids;
      const [listRangeFrom, listRangeTo] = listRange;
      for (let i = listRangeFrom; i < listRangeTo; i++) {
        const s = stmtIdFrom(ids[i]);
        if (this.f.stmts[s].kind.kind !== StmtKindTag.Fn) this.stmt(s, parent);
      }
    }
    if (this.statementLists.length > 0) this.statementLists.pop();
  }

  /**
   * `IsImplicitlyExportedJSDocDeclaration`: a declaration from a `@typedef` or a `@callback` at
   * the top level of a module. `bindBlockScopedDeclaration` checks whether the file is a
   * module.
   */
  isImplicitlyExported(this: Pinned<Binder>, flags: Flags): boolean {
    "use inline";
    return (flags & FLAGS_REPARSED) !== 0 && this.b.scopes.room[this.declarationScope()].kind.kind === ScopeKindTag.File;
  }

  /** Binds the type that a `@type` tag assigns to `owner`, if any. */
  jsdocType(this: Pinned<Binder>, owner: JsDocTypeOwner): void {
    "use inline";
    const list = this.f.jsdocTypes;
    if ((list !== null ? list.all() : []).length === 0) return;
    const ty = fileInJsdocType(this.f, owner);
    if (typeNodeIdIsSome(ty)) this.ty(ty);
  }

  optionalStmt(this: Pinned<Binder>, s: StmtId, parent: Parent): void {
    "use inline";
    if (stmtIdIsSome(s)) this.stmt(s, parent);
  }

  stmt(this: Pinned<Binder>, id: StmtId, parent: Parent): void {
    if (this.isOutOfStack()) return;
    this.b.stmtParent.room[id] = packedParentFrom(parent);
    this.b.stmtScope.room[id] = this.scope;
    this.b.stmtFlow.room[id] = this.flow;
    const outerIsReached = this.isReached;
    this.isReached = this.flow !== UNREACHABLE;
    const me: Parent = { kind: ParentKind.Stmt, value: id } as Parent;
    const counted = this.yields.length;
    const kind = this.f.stmts[id].kind;
    // `checkDecorators` never reaches the decorators of a statement that isn't a class. A
    // class's decorators are bound with it.
    if (this.hasDecoratedStatements) {
      const self = fileInStmtModifiers(this.f, id);
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i = from; i < end; i++) {
        const modifier = modifierIdFrom(i);
        const kind2 = this.f.modifiers[modifier].kind;
        if (kind2.kind === ModifierKindTag.Decorator) {
          const decorator = kind2.value;
          if (kind.kind !== StmtKindTag.Class) this.uncheckedExpr(decorator, me);
        }
      }
    }
    const stmtKind = kind as StmtKind;
    matched: {
      let left: StmtId;
      let expr: ExprId;
      let body: StmtId;
      let e: ExprId;
      arm2: {
        arm: {
          switch (stmtKind.kind) {
            case StmtKindTag.Empty:
            case StmtKindTag.Debugger:
              break matched;
            case StmtKindTag.Expr: {
              const e = stmtKind.value;
              this.expr(e, me);
              let isPartOfParent: boolean;
              done: {
                if (parent.kind === ParentKind.Stmt) {
                  const owner = parent.value;
                  const kind = this.f.stmts[owner].kind;
                  if (kind.kind === StmtKindTag.For && kind.init === id) {
                    isPartOfParent = true;
                    break done;
                  }
                }
                isPartOfParent = false;
              }
              // `bindForStatement` binds its initializer, which is not an `ExpressionStatement`.
              if (!isPartOfParent) this.maybeCallFlow(e);
              break matched;
            }
            case StmtKindTag.Directive:
              this.expr(stmtKind.expr, me);
              break matched;
            case StmtKindTag.Var: {
              const decls = stmtKind.value;
              const from = decls.start;
              const end = (decls.start + decls.len) >>> 0;
              for (let i = from; i < end; i++) {
                const d = varDeclIdFrom(i);
                this.b.varStmt.room[d] = id;
                this.varDecl(d, false);
              }
              break matched;
            }
            case StmtKindTag.Fn: {
              const func = stmtKind.value;
              this.bindBlockScopedDeclaration({ kind: DeclKind.Fn, value: func }, SYM_FLAGS_FUNCTION, SYM_FLAGS_FUNCTION_EXCLUDES);
              const hasScope = this.pushImplicitBlockScope(id, func);
              this.func(func, { kind: FnOwnerKind.Stmt, value: id });
              this.popRuntimeScope(hasScope);
              break matched;
            }
            case StmtKindTag.Class: {
              const class_ = stmtKind.value;
              this.bindBlockScopedDeclaration({ kind: DeclKind.Class, value: class_ }, SYM_FLAGS_CLASS, SYM_FLAGS_CLASS_EXCLUDES);
              this.class(class_, { kind: ClassOwnerKind.Stmt, value: id });
              break matched;
            }
            case StmtKindTag.Interface: {
              const interface_ = stmtKind.value;
              const i = this.f.interfaces[interface_];
              this.bindBlockScopedDeclaration(
                { kind: DeclKind.Interface, value: interface_ },
                SYM_FLAGS_INTERFACE,
                SYM_FLAGS_INTERFACE_EXCLUDES,
              );
              // `ContainerFlagsIsInterface`: a `this` inside it doesn't affect the enclosing
              // container.
              const seenThis = this.seenThis;
              this.seenThis = false as boolean;
              const next = this.pushScope({ kind: ScopeKindTag.Interface, value: interface_ }, SYMBOL_ID_NONE);
              this.b.interfaceScope.room[interface_] = next;
              this.typeParams(i.typeParams, FN_ID_NONE);
              const range: [usize, usize] = i.extends_.range();
              const all = this.f.ids;
              const from = range[0];
              const to = range[1];
              for (let i2 = from; i2 < to; i2++) {
                const t = typeNodeIdFrom(all[i2]);
                this.ty(t);
              }
              const wasUnchecked = this.isUnchecked;
              this.isUnchecked = true as boolean;
              this.tys(i.otherHeritage);
              this.isUnchecked = wasUnchecked;
              this.members(i.members, { kind: MemberOwnerKind.Interface, value: interface_ });
              this.popScope();
              this.b.interfaceContainsThis.room[interface_] = this.seenThis;
              this.seenThis = seenThis;
              break matched;
            }
            case StmtKindTag.TypeAlias: {
              const alias = stmtKind.value;
              const a = this.f.aliases[alias];
              // `file` declares a top-level declaration that comes from a JSDoc tag, after
              // everything else.
              if (!this.isImplicitlyExported(a.flags)) {
                this.bindBlockScopedDeclaration(
                  { kind: DeclKind.Alias, value: alias },
                  SYM_FLAGS_TYPE_ALIAS,
                  SYM_FLAGS_TYPE_ALIAS_EXCLUDES,
                );
              }
              const next = this.pushScope({ kind: ScopeKindTag.TypeAlias, value: alias }, SYMBOL_ID_NONE);
              this.b.aliasScope.room[alias] = next;
              this.typeParams(a.typeParams, FN_ID_NONE);
              this.byAlias = true as boolean;
              this.ty(a.ty);
              this.byAlias = false;
              this.popScope();
              break matched;
            }
            case StmtKindTag.Enum: {
              const e = stmtKind.value;
              const list = this.f.enums;
              const decl: Enum = (list !== null ? list.all() : [])[e];
              // `bindEnumDeclaration`
              let flags: u32;
              let excludes: u32;
              if ((decl.flags & FLAGS_CONST) !== 0) {
                flags = SYM_FLAGS_CONST_ENUM;
                excludes = SYM_FLAGS_CONST_ENUM_EXCLUDES;
              } else {
                flags = SYM_FLAGS_REGULAR_ENUM;
                excludes = SYM_FLAGS_REGULAR_ENUM_EXCLUDES;
              }
              const symbol = this.bindBlockScopedDeclaration({ kind: DeclKind.Enum, value: e }, flags, excludes);
              const exports = this.getExports(symbol);
              const next = this.pushScope({ kind: ScopeKindTag.Enum, value: e }, symbol);
              this.b.enumScope.room[e] = next;
              const from = decl.members.start;
              const end = (decl.members.start + decl.members.len) >>> 0;
              for (let i = from; i < end; i++) {
                const m = enumMemberIdFrom(i);
                // `bindPropertyOrMethodOrAccessor`
                this.declareSymbol(
                  exports,
                  symbol,
                  { kind: DeclKind.EnumMember, value: m },
                  SYM_FLAGS_ENUM_MEMBER,
                  SYM_FLAGS_ENUM_MEMBER_EXCLUDES,
                );
                this.b.enumMemberOwner.room[m] = e;
                const list = this.f.enumMembers;
                if (exprIdIsSome((list !== null ? list.all() : [])[m].computedName)) {
                  const enumMembers = this.f.enumMembers;
                  this.uncheckedExpr((enumMembers !== null ? enumMembers.all() : [])[m].computedName, {
                    kind: ParentKind.EnumInit,
                    value: m,
                  });
                }
                const enumMembers = this.f.enumMembers;
                if (exprIdIsSome((enumMembers !== null ? enumMembers.all() : [])[m].init)) {
                  const list = this.f.enumMembers;
                  this.expr((list !== null ? list.all() : [])[m].init, { kind: ParentKind.EnumInit, value: m });
                }
              }
              this.popScope();
              break matched;
            }
            case StmtKindTag.Module: {
              const m = stmtKind.value;
              const outside = this.returns.length;
              this.module(m);
              // `forEachReturnStatement` doesn't visit a namespace.
              this.returns.truncate(outside);
              break matched;
            }
            case StmtKindTag.Return: {
              const e = stmtKind.value;
              this.returns.push(id);
              const isReached = this.flow !== UNREACHABLE;
              if (exprIdIsSome(e)) this.expr(e, me);
              if (flowIdIsSome(this.returnTarget)) this.addEdge(this.returnTarget, this.flow);
              this.flow = UNREACHABLE;
              this.hasFlowEffects ||= isReached;
              break matched;
            }
            case StmtKindTag.Throw: {
              const e = stmtKind.value;
              const isReached = this.flow !== UNREACHABLE;
              this.expr(e, me);
              this.flow = UNREACHABLE;
              this.hasFlowEffects ||= isReached;
              break matched;
            }
            case StmtKindTag.If: {
              const { test, yes, no } = stmtKind;
              const thenLabel = this.branchLabel();
              const elseLabel = this.branchLabel();
              const post = this.branchLabel();
              this.condition(test, me, thenLabel, elseLabel);
              this.flow = this.finishLabel(thenLabel);
              this.stmt(yes, me);
              this.addEdge(post, this.flow);
              this.flow = this.finishLabel(elseLabel);
              this.optionalStmt(no, me);
              this.addEdge(post, this.flow);
              this.flow = this.finishLabel(post);
              break matched;
            }
            case StmtKindTag.While: {
              const { test, body } = stmtKind;
              const pre = this.loopLabel();
              const preBody = this.branchLabel();
              const post = this.branchLabel();
              this.enterLoop(pre);
              this.condition(test, me, preBody, post);
              this.flow = this.finishLabel(preBody);
              this.iteration(body, me, post, pre, pre);
              this.addEdge(pre, this.flow);
              this.flow = this.finishLabel(post);
              break matched;
            }
            case StmtKindTag.DoWhile: {
              const { body, test } = stmtKind;
              const pre = this.loopLabel();
              const preCondition = this.branchLabel();
              const post = this.branchLabel();
              this.enterLoop(pre);
              this.iteration(body, me, post, preCondition, preCondition);
              this.addEdge(preCondition, this.flow);
              this.flow = this.finishLabel(preCondition);
              this.condition(test, me, pre, post);
              this.flow = this.finishLabel(post);
              break matched;
            }
            case StmtKindTag.For: {
              const { init, test, update, body } = stmtKind;
              this.pushScope({ kind: ScopeKindTag.Block }, SYMBOL_ID_NONE);
              const pre = this.loopLabel();
              const preBody = this.branchLabel();
              const preIncrement = this.branchLabel();
              const post = this.branchLabel();
              this.optionalStmt(init, me);
              this.enterLoop(pre);
              this.condition(test, me, preBody, post);
              this.flow = this.finishLabel(preBody);
              // `bindForStatement`: `continue` with a label of the loop re-enters the loop
              // without the incrementor.
              this.iteration(body, me, post, preIncrement, pre);
              this.addEdge(preIncrement, this.flow);
              this.flow = this.finishLabel(preIncrement);
              if (exprIdIsSome(update)) this.expr(update, me);
              this.addEdge(pre, this.flow);
              this.flow = this.finishLabel(post);
              this.popScope();
              break matched;
            }
            case StmtKindTag.ForIn: {
              const { left: left2, expr: expr2, body: body2 } = stmtKind;
              left = left2;
              expr = expr2;
              body = body2;
              break arm;
            }
            case StmtKindTag.ForOf: {
              const { left: left2, expr: expr2, body: body2 } = stmtKind;
              left = left2;
              expr = expr2;
              body = body2;
              break arm;
            }
            case StmtKindTag.With: {
              const { object, body } = stmtKind;
              // `GetContainerFlags` has no case for a `WithStatement`, so it has no locals, and
              // `bindEachChild` binds its object and then its statement.
              this.expr(object, me);
              const hasScope = this.pushRuntimeScope({ kind: ScopeKindTag.With, value: id });
              this.stmt(body, me);
              this.popRuntimeScope(hasScope);
              break matched;
            }
            case StmtKindTag.Block: {
              const list = stmtKind.value;
              this.pushScope({ kind: ScopeKindTag.Block }, SYMBOL_ID_NONE);
              this.stmts(list, me);
              this.popScope();
              break matched;
            }
            case StmtKindTag.Switch:
              this.switch(id, stmtKind.expr, stmtKind.cases);
              break matched;
            case StmtKindTag.Try:
              this.tryStmt(id, stmtKind.block, stmtKind.param, stmtKind.handler, stmtKind.finalizer);
              break matched;
            case StmtKindTag.Break: {
              const label = stmtKind.value;
              this.jump(label, false);
              break matched;
            }
            case StmtKindTag.Continue: {
              const label = stmtKind.value;
              this.jump(label, true);
              break matched;
            }
            case StmtKindTag.Labeled: {
              const { label, body } = stmtKind;
              // `bindChildren`: nothing is reported for an unreachable labeled statement.
              const isReached = this.flow !== UNREACHABLE;
              const post = this.branchLabel();
              this.labels.push([label, post, FLOW_ID_NONE, false]);
              this.stmt(body, me);
              const atom = this.labels.length > 0 ? this.labels.pop() : null;
              if (atom !== null && !atom[3] && isReached) this.b.unusedLabels.push(id);
              this.addEdge(post, this.flow);
              this.flow = this.finishLabel(post);
              break matched;
            }
            case StmtKindTag.Import: {
              const import_ = stmtKind.value;
              const i = this.f.imports[import_];
              this.b.importScope.room[import_] = this.scope;
              this.statementSpecifier(i.spec);
              const alias = SYM_FLAGS_ALIAS as u32;
              const excludes = SYM_FLAGS_ALIAS_EXCLUDES as u32;
              const default_: Decl | null = atomIsSome(i.default_) ? { kind: DeclKind.ImportDefault, value: import_ } : null;
              const namespace: Decl | null = atomIsSome(i.namespace) ? { kind: DeclKind.ImportNamespace, value: import_ } : null;
              const from = i.named.start;
              const end = (i.named.start + i.named.len) >>> 0;
              const all: Lasting<Decl[]> = default_ !== null ? [default_] : [];
              const decls: Lasting<Decl[]> = namespace !== null ? [namespace] : [];
              {
                {
                  for (const decl of all) {
                    this.declareSymbolAndAddToSymbolTable(decl, alias, excludes);
                  }
                  for (const decl of decls) {
                    this.declareSymbolAndAddToSymbolTable(decl, alias, excludes);
                  }
                }
                for (let i2 = from; i2 < end; i2++) {
                  const decl: Decl = { kind: DeclKind.ImportSpec, value: importSpecIdFrom(i2) } as Decl;
                  this.declareSymbolAndAddToSymbolTable(decl, alias, excludes);
                }
              }
              break matched;
            }
            case StmtKindTag.ImportEquals: {
              const import_ = stmtKind.value;
              const list = this.f.importEquals;
              const i = (list !== null ? list.all() : [])[import_];
              const target = i.target;
              if (target.kind === ImportEqualsTargetKind.Require) {
                const spec = target.value;
                this.statementSpecifier(spec);
              }
              // `checkExternalImportOrExportDeclaration` reports it (1141) and doesn't check it.
              if (exprIdIsSome(i.expression)) this.uncheckedExpr(i.expression, me);
              this.declareSymbolAndAddToSymbolTable(
                { kind: DeclKind.ImportEquals, value: import_ },
                SYM_FLAGS_ALIAS,
                SYM_FLAGS_ALIAS_EXCLUDES,
              );
              this.b.importEqualsScope.room[import_] = this.scope;
              break matched;
            }
            case StmtKindTag.ExportNamed: {
              const export_ = stmtKind.value;
              const e = this.f.exports[export_];
              this.statementSpecifier(e.spec);
              this.b.exportScope.room[export_] = this.scope;
              const from = e.items.start;
              const end = (e.items.start + e.items.len) >>> 0;
              for (let i = from; i < end; i++) {
                const spec = exportSpecIdFrom(i);
                this.declareSymbolAndAddToSymbolTable(
                  { kind: DeclKind.ExportSpec, value: spec },
                  SYM_FLAGS_ALIAS | SYM_FLAGS_EXPORT_ONLY,
                  SYM_FLAGS_ALIAS_EXCLUDES,
                );
              }
              break matched;
            }
            case StmtKindTag.ExportStar: {
              const { spec, alias } = stmtKind;
              // `bindExportDeclaration`
              this.statementSpecifier(spec);
              const decl: Decl = { kind: DeclKind.ExportStarAs, value: id } as Decl;
              const flags = SYM_FLAGS_ALIAS | SYM_FLAGS_EXPORT_ONLY;
              const container = this.containerSymbol();
              if (symbolIdIsNone(container)) {
                // "Export * in some sort of block construct"
                if (atomIsSome(alias)) {
                  this.bindAnonymousDeclaration(decl, flags, alias);
                }
              } else if (atomIsNone(alias)) {
                this.b.exportStars.push([container, id]);
              } else {
                const exports = this.getExports(container);
                this.declareSymbol(exports, container, decl, flags, SYM_FLAGS_ALIAS_EXCLUDES);
              }
              break matched;
            }
            case StmtKindTag.ExportDefault:
              e = stmtKind.value;
              break arm2;
            case StmtKindTag.ExportAssign:
              e = stmtKind.value;
              break arm2;
            case StmtKindTag.ExportAsNamespace: {
              const name = stmtKind.value;
              // `bindNamespaceExportDeclaration`: only at the top level of a declaration file
              // that is a module.
              if (
                this.f.kind === FileKind.Declaration &&
                this.f.hasModuleSyntax &&
                this.b.scopes.room[this.declarationScope()].kind.kind === ScopeKindTag.File
              ) {
                const flags = SYM_FLAGS_ALIAS | SYM_FLAGS_EXPORT_ONLY;
                const symbol = this.bindAnonymousDeclaration({ kind: DeclKind.UmdGlobal, value: id }, flags, name);
                this.b.umdGlobals.push([name, symbol]);
              }
              break matched;
            }
          }
          unreachable();
        }
        this.pushScope({ kind: ScopeKindTag.Block }, SYMBOL_ID_NONE);
        const pre = this.loopLabel();
        const post = this.branchLabel();
        // `checkForOfStatement` checks the right side only through the declared variable. `for (var of X)` declares none.
        if (
          this.f.stmts[id].kind.kind === StmtKindTag.ForOf &&
          holdsFor(this.f.stmts[left].kind, kind => kind.kind === StmtKindTag.Var && kind.value.isEmpty())
        ) {
          this.uncheckedExpr(expr, me);
        } else {
          this.expr(expr, me);
        }
        this.enterLoop(pre);
        this.addEdge(post, this.flow);
        this.b.stmtParent.room[left] = packedParentFrom(me);
        this.b.stmtScope.room[left] = this.scope;
        const kind = this.f.stmts[left].kind as StmtKind;
        if (kind.kind === StmtKindTag.Var) {
          const decls = kind.value;
          const from = decls.start;
          const end = (decls.start + decls.len) >>> 0;
          for (let i = from; i < end; i++) {
            const d = varDeclIdFrom(i);
            this.b.varStmt.room[d] = left;
            this.varDecl(d, true);
          }
        } else if (kind.kind === StmtKindTag.Expr) {
          const target = kind.value;
          this.expr(target, { kind: ParentKind.Stmt, value: left });
          this.assignmentTarget(target);
        }
        this.iteration(body, me, post, pre, pre);
        this.addEdge(pre, this.flow);
        this.flow = this.finishLabel(post);
        this.popScope();
        break matched;
      }
      this.jsdocType({ kind: JsDocTypeOwnerKind.Export, value: id });
      this.expr(e, me);
      // `ExpressionIsAlias`: `export default name` aliases all meanings of `name`, and a
      // class expression aliases the class.
      const flags = ((expressionIsAlias(this.f, e) ? SYM_FLAGS_ALIAS : SYM_FLAGS_PROPERTY) | SYM_FLAGS_EXPORT_ONLY) >>> 0;
      // `bindExportAssignment`
      const container = this.containerSymbol();
      const decl: Decl = { kind: DeclKind.ExportExpr, value: id } as Decl;
      if (symbolIdIsSome(container)) {
        const exports = this.getExports(container);
        const symbol = this.declareSymbol(exports, container, decl, flags, 0x7fffffff);
        // "Ensure export assignments have a ValueDeclaration set."
        if ((this.f.stmts[id].kind as StmtKind).kind === StmtKindTag.ExportAssign) {
          const ref = new Ref<GrowingSymbol>(this.b.symbols.room[symbol]);
          Binder.setValueDeclaration(ref);
          this.b.symbols.room[symbol] = ref.value;
        }
      } else {
        this.bindAnonymousDeclaration(decl, flags, this.getDeclarationName(decl));
      }
      this.b.exprScope.insert(e, this.scope);
    }
    // `forEachYieldExpression` doesn't descend into any of these.
    switch ((kind as StmtKind).kind) {
      case StmtKindTag.Enum:
      case StmtKindTag.Interface:
      case StmtKindTag.Module:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Fn:
        this.yields.truncate(counted);
        break;
      default: {
      }
    }
    this.isReached = outerIsReached;
  }

  /** `bindBreakOrContinueStatement` */
  jump(this: Pinned<Binder>, label: SemaAtom, isContinue: boolean): void {
    // `bindChildren`: an unreachable statement is ignored and doesn't count as a use of the
    // label.
    if (this.flow === UNREACHABLE) return;
    let target: FlowId;
    if (atomIsSome(label)) {
      const all = this.labels.all();
      let l: One<[u32, u32, u32, boolean]> | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        if (all[i][0] === label) {
          l = oneOf(all, i);
          break;
        }
      }
      if (l !== null) {
        l[0] = [l[0][0], l[0][1], l[0][2], true];
        target = isContinue ? l[0][2] : l[0][1];
      } else {
        target = FLOW_ID_NONE;
      }
    } else if (isContinue) {
      target = this.continueTarget;
    } else {
      target = this.breakTarget;
    }
    // `bindBreakOrContinueFlow`: without a target, control falls through.
    if (flowIdIsSome(target)) {
      this.addEdge(target, this.flow);
      this.flow = UNREACHABLE;
      this.hasFlowEffects = true;
    }
  }

  /**
   * `bindIterativeStatement`. `labeledContinue` is the target of `continue label` if `label`
   * labels this loop.
   */
  iteration(
    this: Pinned<Binder>,
    body: StmtId,
    parent: Parent,
    breakTarget: FlowId,
    continueTarget: FlowId,
    labeledContinue: FlowId,
  ): void {
    const { breakTarget: saved, continueTarget: saved2 } = this;
    this.breakTarget = breakTarget;
    this.continueTarget = continueTarget;
    // `setContinueTarget`
    if (parent.kind === ParentKind.Stmt) {
      let at: StmtId = parent.value;
      let depth: usize = this.labels.length;
      for (;;) {
        const parentOfStmt = this.b.parentOfStmt(at);
        if (parentOfStmt.kind !== ParentKind.Stmt) break;
        const p = parentOfStmt.value;
        if (this.f.stmts[p].kind.kind !== StmtKindTag.Labeled) break;
        if (depth <= 0) break;
        depth--;
        this.labels.room[depth] = [this.labels.room[depth][0], this.labels.room[depth][1], labeledContinue, this.labels.room[depth][3]];
        at = p;
      }
    }
    this.stmt(body, parent);
    this.breakTarget = saved;
    this.continueTarget = saved2;
  }

  /** `maybeBindExpressionFlowIfCall`: only for an unparenthesized call, so not for `(f())`. */
  maybeCallFlow(this: Pinned<Binder>, e: ExprId): void {
    const kind = this.f.exprs[e].kind;
    if (kind.kind === ExprKindTag.Call) {
      const c = kind.value;
      if (!isParenthesized(this.f, e)) {
        const callee = this.f.calls[c].callee;
        // `super(..)` got its own flow node when it was bound.
        if (this.f.exprs[callee].kind.kind !== ExprKindTag.Super && isDottedName(this.f, callee)) this.flowCall(e);
      }
    }
  }

  switch(this: Pinned<Binder>, id: StmtId, expr: ExprId, cases: Span<CaseId>): void {
    const me: Parent = { kind: ParentKind.Stmt, value: id };
    const post = this.branchLabel();
    this.expr(expr, me);
    const saved = this.breakTarget;
    const savedPreSwitch = this.preSwitch;
    this.breakTarget = post;
    this.preSwitch = this.flow;
    this.pushScope({ kind: ScopeKindTag.Block }, SYMBOL_ID_NONE);
    // `bindCaseBlock`: only the bare keyword, so not `(true)`.
    const isNarrowing =
      (this.f.exprs[expr].kind.kind === ExprKindTag.True && !isParenthesized(this.f, expr)) || this.isNarrowingExpression(expr);
    let fallthrough: FlowId = UNREACHABLE;
    const n = cases.len;
    let i: usize = 0;
    while (i < n) {
      const start = i;
      while (this.f.cases[cases.at(i)].body.isEmpty() && i + 1 < n) {
        if (fallthrough === UNREACHABLE) this.flow = this.preSwitch;
        this.case(cases.at(i), id);
        i++;
      }
      const preCase = this.branchLabel();
      let entered: FlowId;
      if (isNarrowing && this.preSwitch !== UNREACHABLE) {
        this.setFlowNodeReferenced(this.preSwitch);
        entered = this.newFlow({ kind: FlowKind.Switch, before: this.preSwitch, stmt: id, from: start >>> 0 });
      } else {
        entered = this.preSwitch;
      }
      this.addEdge(preCase, entered);
      this.addEdge(preCase, fallthrough);
      this.flow = this.finishLabel(preCase);
      this.case(cases.at(i), id);
      fallthrough = this.flow;
      if (i + 1 < n && this.flow !== UNREACHABLE) this.b.caseFallthrough.room[cases.at(i)] = this.flow;
      i++;
    }
    this.popScope();
    this.addEdge(post, this.flow);
    const from = cases.start;
    const end = (cases.start + cases.len) >>> 0;
    const hasDefault = anyFrom(from, end, i2 => exprIdIsNone(this.f.cases[caseIdFrom(i2)].test));
    if (!hasDefault) {
      // `createFlowSwitchClause` creates a node even if the expression never completes.
      // `bindChildren`: an unreachable statement is ignored.
      let none: FlowId;
      if (this.isReached) {
        this.setFlowNodeReferenced(this.preSwitch);
        none = this.newFlow({ kind: FlowKind.Switch, before: this.preSwitch, stmt: id, from: FLOW_NO_CLAUSE });
      } else {
        none = UNREACHABLE;
      }
      this.addEdge(post, none);
    }
    this.breakTarget = saved;
    this.preSwitch = savedPreSwitch;
    this.flow = this.finishLabel(post);
  }

  case(this: Pinned<Binder>, case_: CaseId, stmt: StmtId): void {
    this.b.caseStmt.room[case_] = stmt;
    const c = this.f.cases[case_];
    if (exprIdIsSome(c.test)) {
      const saved = this.flow;
      this.flow = this.preSwitch;
      this.expr(c.test, { kind: ParentKind.Case, value: case_ });
      this.flow = saved;
    }
    // `bindCaseOrDefaultClause`: in source order, including function declarations.
    const range = c.body.range();
    const all = this.f.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const s = stmtIdFrom(all[i]);
      this.stmt(s, { kind: ParentKind.Stmt, value: stmt });
    }
  }

  tryStmt(this: Pinned<Binder>, id: StmtId, block: StmtId, param: VarDeclId, handler: StmtId, finalizer: StmtId): void {
    const me: Parent = { kind: ParentKind.Stmt, value: id };
    const { returnTarget: saved, exceptionTarget: saved2 } = this;
    const normalExit = this.branchLabel();
    const returnLabel = this.branchLabel();
    let exceptionLabel: FlowId = this.branchLabel();
    if (stmtIdIsSome(finalizer)) this.returnTarget = returnLabel;
    this.addEdge(exceptionLabel, this.flow);
    this.exceptionTarget = exceptionLabel;
    this.stmt(block, me);
    this.addEdge(normalExit, this.flow);
    if (stmtIdIsSome(handler)) {
      this.flow = this.finishLabel(exceptionLabel);
      exceptionLabel = this.branchLabel();
      this.addEdge(exceptionLabel, this.flow);
      this.exceptionTarget = exceptionLabel;
      this.pushScope({ kind: ScopeKindTag.Block }, SYMBOL_ID_NONE);
      if (varDeclIdIsSome(param)) {
        this.b.varStmt.room[param] = id;
        this.varDecl(param, false);
      }
      this.stmt(handler, me);
      this.popScope();
      this.addEdge(normalExit, this.flow);
    }
    this.returnTarget = saved;
    this.exceptionTarget = saved2;
    if (stmtIdIsSome(finalizer)) {
      const finallyLabel = this.branchLabel();
      // `combineFlowLists`: doesn't mark any flow node as referenced again, and a node that's
      // in two of the lists becomes an antecedent twice.
      const combined = this.edgesOf(finallyLabel);
      const all: Lasting<u32[]> = [normalExit, exceptionLabel, returnLabel];
      for (const from of all) {
        const labelEdge = this.labelEdges.room[this.edgesOf(from)];
        const { edges, highestEdge } = labelEdge;
        const edges2 = pinned(edges.clone());
        this.labelEdges.room[combined].edges.add(edges2.all());
        this.labelEdges.room[combined].highestEdge = Math.max(this.labelEdges.room[combined].highestEdge, highestEdge);
      }
      this.flow = this.hasEdges(finallyLabel) ? this.nodeOf(finallyLabel) : UNREACHABLE;
      this.stmt(finalizer, me);
      if (this.flow !== UNREACHABLE) {
        // Control leaves the block the same way it entered: by returning, by throwing, or
        // normally.
        const before = this.flow;
        const label = this.nodeOf(finallyLabel);
        if (flowIdIsSome(this.returnTarget) && this.hasEdges(returnLabel)) {
          const instead = this.nodeOf(returnLabel);
          const reduced = this.newFlow({ kind: FlowKind.Reduce, before, label, instead });
          this.addEdge(this.returnTarget, reduced);
        }
        if (flowIdIsSome(this.exceptionTarget) && this.hasEdges(exceptionLabel)) {
          const instead = this.nodeOf(exceptionLabel);
          const reduced = this.newFlow({ kind: FlowKind.Reduce, before, label, instead });
          this.addEdge(this.exceptionTarget, reduced);
        }
        let flowId: FlowId;
        if (this.hasEdges(normalExit)) {
          const instead = this.nodeOf(normalExit);
          flowId = this.newFlow({ kind: FlowKind.Reduce, before, label, instead });
        } else {
          flowId = UNREACHABLE;
        }
        this.flow = flowId;
        return;
      }
      return;
    }
    this.flow = this.finishLabel(normalExit);
  }

  module(this: Pinned<Binder>, m: ModuleId): void {
    const list = this.f.modules;
    const decl = (list !== null ? list.all() : [])[m];
    const ambient = (decl.flags & FLAGS_AMBIENT) !== 0 || this.f.kind === FileKind.Declaration;
    const state = this.moduleInstanceState(m);
    this.b.moduleInstanceState.room[m] = state;
    const instantiated = state !== ModuleInstanceState.NonInstantiated;
    const scope = this.declarationScope();
    const isAtTop = this.b.scopes.room[scope].kind.kind === ScopeKindTag.File;
    // `IsModuleAugmentationExternal`: it augments a module that is declared elsewhere.
    const isAugmentation = isAtTop ? fileInIsModuleFor(this.f, decl.name) : this.enclosingAmbientModule(scope) !== null;
    // `bindModuleDeclaration`: a module that is declared here is a value regardless of its
    // contents.
    let flags: u32;
    let excludes: u32;
    if (instantiated || (decl.name.kind !== ModuleNameKind.Ident && !isAugmentation)) {
      flags = SYM_FLAGS_VALUE_MODULE;
      excludes = SYM_FLAGS_VALUE_MODULE_EXCLUDES;
    } else {
      flags = SYM_FLAGS_NAMESPACE_MODULE;
      excludes = 0;
    }
    // `declareSymbolAndAddToSymbolTable`: the table is `b.container`'s, and a block is never
    // `b.container`. A declaration in a script, even inside a block, is global.
    const container = this.b.containerScope(this.scope);
    const isInFile = this.b.scopes.room[container].kind.kind === ScopeKindTag.File;
    const isGlobal = isInFile && !fileInIsModuleFor(this.f, decl.name);
    const name = decl.name;
    let symbol: SymbolId;
    matched: {
      switch (name.kind) {
        case ModuleNameKind.String: {
          const name2 = name.value;
          if (isInFile || this.enclosingAmbientModule(container) !== null) {
            // `collectModuleReferences`: a module augmentation must resolve its module, like an
            // import. At the top level of a script it declares the module itself.
            if (!isAtTop) this.statementSpecifier(name2);
            else if (fileInIsModuleFor(this.f, decl.name) && ambient && atomIsSome(name2)) this.b.moduleAugmentations.push(name2);
            // `declareSymbol(GetLocals(container), ..)`: one symbol in each container.
            const b = this.b;
            const all = b.ambientModules.all();
            let found: [u32, u32, boolean] | null = null;
            for (const item of all) {
              if (item[0] === name2) {
                const symbol2 = item[1];
                const decls = b.symbols.room[symbol2].decls;
                let decls2: Lasting<Decl[]>;
                switch (decls.kind) {
                  case GrowingDeclsKind.None:
                    decls2 = [];
                    break;
                  case GrowingDeclsKind.One: {
                    const decl = decls.value;
                    decls2 = [decl];
                    break;
                  }
                  case GrowingDeclsKind.Many:
                    decls2 = decls.value.all();
                    break;
                }
                const decl = decls2.length > 0 ? decls2[0] : null;
                if (
                  decl !== null &&
                  decl.kind === DeclKind.Module &&
                  b.containerScope(b.scopes.room[b.moduleScope.room[decl.value]].parent) === container
                ) {
                  found = item;
                  break;
                }
              }
            }
            const existing = found !== null ? found[1] : null;
            if (existing !== null) {
              this.addDeclarationToSymbol(existing, { kind: DeclKind.Module, value: m }, flags);
              symbol = existing;
            } else {
              const symbol2 = this.bindAnonymousDeclaration({ kind: DeclKind.Module, value: m }, flags, name2);
              this.b.ambientModules.push([name2, symbol2, isGlobal]);
              symbol = symbol2;
            }
            break matched;
          }
          break;
        }
        case ModuleNameKind.Ident: {
          const name2 = name.value;
          if ((decl.flags & FLAGS_CLASS_ELEMENT) !== 0) {
            // `declareClassMember`: no name resolves to it there.
            symbol = this.bindAnonymousDeclaration({ kind: DeclKind.Module, value: m }, flags, name2);
            break matched;
          }
          break;
        }
        case ModuleNameKind.Global:
          break;
      }
      // `declareModuleMember`: with a quoted name it is a local of its container, under a
      // name that nothing can refer to. 2435
      symbol = this.declareSymbolAndAddToSymbolTable({ kind: DeclKind.Module, value: m }, flags, excludes);
    }
    // `bindModuleDeclaration`, `TryParsePattern`
    const declName = decl.name;
    if (declName.kind === ModuleNameKind.String) {
      const name = declName.value;
      if (!isAugmentation && atomIsSome(name)) {
        const all = this.atoms.bytes(name);
        let count = 0;
        for (const item of all) {
          if (item !== ch("*")) continue;
          count++;
        }
        if (count === 1) this.b.patternAmbientModules.push([name, symbol]);
      }
    }
    // `collectModuleReferences`: anywhere else it augments nothing. 2669
    if (decl.name.kind === ModuleNameKind.Global && isAugmentation && !this.b.globalAugmentations.all().includes(symbol))
      this.b.globalAugmentations.push(symbol);
    this.getExports(symbol);
    const next = this.pushScope({ kind: ScopeKindTag.Module, value: m }, symbol);
    this.b.moduleScope.room[m] = next;
    // `setExportContextFlag`: in an ambient module that exports nothing explicitly, everything is exported.
    const next2 = ambient && !hasExportDeclarations(this.f, decl.body);
    const at = this.scope;
    this.b.scopes.room[at] = this.b.scopes.room[at].withIsExportContext(next2);
    // `GetContainerFlags`: the body starts a new control flow, and no outer narrowing applies.
    const { flow: lhs, breakTarget: lhs2, continueTarget: lhs3, returnTarget: lhs4, exceptionTarget: lhs5 } = this;
    const lhs6 = pinned(this.labels.taken());
    this.flow = this.newFlow({ kind: FlowKind.Start, outer: FLOW_ID_NONE, arrow: false });
    this.breakTarget = FLOW_ID_NONE;
    this.continueTarget = FLOW_ID_NONE;
    this.returnTarget = FLOW_ID_NONE;
    this.exceptionTarget = FLOW_ID_NONE;
    const seenThis = this.seenThis;
    this.stmts(decl.body, { kind: ParentKind.Module, value: m });
    this.seenThis = seenThis;
    this.flow = lhs;
    this.breakTarget = lhs2;
    this.continueTarget = lhs3;
    this.returnTarget = lhs4;
    this.exceptionTarget = lhs5;
    this.labels.become(lhs6);
    this.popScope();
    // `IsAmbientModule`
    if (decl.name.kind !== ModuleNameKind.Ident) this.bindCommonjsTypeExports(symbol);
  }

  /**
   * `GetModuleInstanceState` for a module in the innermost of `statementLists`.
   *
   * TypeScript discards the states of the nested modules once it has the answer, and recomputes
   * them when it binds those modules. That's quadratic for namespaces nested in namespaces. Here
   * they're cached, unless the query reached a module that was in progress, because then the
   * results depend on where the query started.
   */
  moduleInstanceState(this: Pinned<Binder>, m: ModuleId): ModuleInstanceState {
    const states = pinned(
      new InstanceStates(
        /* byModule */ this.instanceStates.taken().moved(),
        /* answered */ new Vec<u32>(),
        /* reachedInProgress */ false,
        /* ranOutOfStack */ false,
      ),
    );
    const list = this.f.modules;
    states.byModule.resize((list !== null ? list.all() : []).length, { kind: InstanceStateKind.Unknown });
    const outer = pinned(this.statementLists.taken());
    const state = this.instanceStateOfModule(m, outer, states);
    this.statementLists.become(outer);
    if (states.reachedInProgress) {
      for (const answered of states.answered.all()) states.byModule.room[answered] = { kind: InstanceStateKind.Unknown } as InstanceState;
    }
    this.b.ranOutOfStack ||= states.ranOutOfStack;
    this.instanceStates.become(states.byModule);
    return state;
  }

  /**
   * `getModuleInstanceState`, and `getModuleInstanceStateCached` for the body. `outer` has the
   * statement lists that enclose `m`, innermost last. A body that's queried while it's in
   * progress contributes nothing. (A cycle through a statement always passes through a body.)
   */
  instanceStateOfModule(
    this: Pinned<Binder>,
    m: ModuleId,
    outer: Pinned<Vec<IdList<StmtId>>>,
    visited: Pinned<InstanceStates>,
  ): ModuleInstanceState {
    const list = this.f.modules;
    const module = (list !== null ? list.all() : [])[m];
    if (!module.hasBody) return ModuleInstanceState.Instantiated;
    const item = visited.byModule.room[m];
    switch (item.kind) {
      case InstanceStateKind.Known:
        return item.value;
      case InstanceStateKind.InProgress:
        visited.reachedInProgress = true;
        return ModuleInstanceState.NonInstantiated;
      case InstanceStateKind.Unknown:
        break;
    }
    if (!isSafeToRecurse(this.stackCheck)) {
      visited.ranOutOfStack = true;
      return ModuleInstanceState.Instantiated;
    }
    visited.byModule.room[m] = { kind: InstanceStateKind.InProgress } as InstanceState;
    outer.push(module.body);
    let state = ModuleInstanceState.NonInstantiated;
    const range = module.body.range();
    const all = this.f.ids;
    const [from, to] = range;
    outer2: for (let i = from; i < to; i++) {
      const s = stmtIdFrom(all[i]);
      switch (this.instanceStateOfStatement(s, outer, visited)) {
        case ModuleInstanceState.NonInstantiated:
          break;
        case ModuleInstanceState.ConstEnumOnly:
          state = ModuleInstanceState.ConstEnumOnly;
          break;
        default:
          state = ModuleInstanceState.Instantiated;
          break outer2;
      }
    }
    if (outer.length > 0) outer.pop();
    visited.byModule.room[m] = { kind: InstanceStateKind.Known, value: state } as InstanceState;
    visited.answered.push(m);
    return state;
  }

  /** `getModuleInstanceStateWorker` */
  instanceStateOfStatement(
    this: Pinned<Binder>,
    s: StmtId,
    outer: Pinned<Vec<IdList<StmtId>>>,
    visited: Pinned<InstanceStates>,
  ): ModuleInstanceState {
    const kind = this.f.stmts[s].kind;
    switch (kind.kind) {
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
        // `HasSyntacticModifier(node, ModifierFlagsExport)`
        return ModuleInstanceState.NonInstantiated;
      case StmtKindTag.Enum: {
        const e = kind.value;
        const list = this.f.enums;
        if (((list !== null ? list.all() : [])[e].flags & FLAGS_CONST) >>> 0 === FLAGS_CONST) return ModuleInstanceState.ConstEnumOnly;
        break;
      }
      case StmtKindTag.Import:
        if (fileInFindModifier(this.f, fileInStmtModifiers(this.f, s), FLAGS_EXPORT) === null) return ModuleInstanceState.NonInstantiated;
        break;
      case StmtKindTag.ImportEquals: {
        const i = kind.value;
        const list = this.f.importEquals;
        if (((list !== null ? list.all() : [])[i].flags & FLAGS_EXPORT) >>> 0 !== FLAGS_EXPORT) return ModuleInstanceState.NonInstantiated;
        break;
      }
      case StmtKindTag.Module:
        return this.instanceStateOfModule(kind.value, outer, visited);
      case StmtKindTag.ExportNamed: {
        const e = kind.value;
        if (!this.f.exports[e].hasModuleSpecifier) {
          // `type` on it or on a name has no effect.
          let state = ModuleInstanceState.NonInstantiated;
          const self = this.f.exports[e].items;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i = from; i < end; i++) {
            const spec = exportSpecIdFrom(i);
            const moduleInstanceState = this.instanceStateOfAliasTarget(spec, outer.all(), visited);
            state = moduleInstanceStateCmp(moduleInstanceState, state) < 0 ? state : moduleInstanceState;
            if (state === ModuleInstanceState.Instantiated) break;
          }
          return state;
        }
        break;
      }
    }
    return ModuleInstanceState.Instantiated;
  }

  /** `getModuleInstanceStateForAliasTarget` */
  instanceStateOfAliasTarget(
    this: Pinned<Binder>,
    spec: ExportSpecId,
    outer: Lasting<IdList<StmtId>[]>,
    visited: Pinned<InstanceStates>,
  ): ModuleInstanceState {
    const exportSpec = this.f.exportSpecs[spec];
    const { local: name, localPos } = exportSpec;
    // `export { "a" }`
    const all = cowDeref_U8s(this.f.text);
    if (localPos < all.length && (all[localPos] === 34 || all[localPos] === 39)) return ModuleInstanceState.Instantiated;
    const end = outer.length;
    for (let depth = end - 1; depth >= 0; depth--) {
      const list = outer[depth];
      // In `namespace A.B`, `B` is the sole content of `A` and isn't in a block.
      if (list.len === 1 && isNestedNamespace(this.f, fileInIdAt(this.f, list, 0))) continue;
      let found: ModuleInstanceState | null = null;
      const enclosingLists = pinned(vecCopied(subarray(outer, 0, depth + 1)));
      const range = list.range();
      const ids = this.f.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(ids[i]);
        if (!this.stmtHasName(s, name)) continue;
        const state = this.instanceStateOfStatement(s, enclosingLists, visited);
        const other = found;
        if (other === null || moduleInstanceStateCmp(state, other) > 0) found = state;
        if (found === ModuleInstanceState.Instantiated) return ModuleInstanceState.Instantiated;
        // The target of an import alias can't be determined here.
        if (this.f.stmts[s].kind.kind === StmtKindTag.ImportEquals) found = ModuleInstanceState.Instantiated as ModuleInstanceState | null;
      }
      if (found !== null) return found;
    }
    // Not found, so it could be a value.
    return ModuleInstanceState.Instantiated;
  }

  /** `NodeHasName` */
  stmtHasName(this: Pinned<Binder>, s: StmtId, name: SemaAtom): boolean {
    const kind = this.f.stmts[s].kind;
    switch (kind.kind) {
      case StmtKindTag.Fn: {
        const x = kind.value;
        return this.f.fns[x].name === name;
      }
      case StmtKindTag.Class: {
        const x = kind.value;
        return this.f.classes[x].name === name;
      }
      case StmtKindTag.Interface: {
        const x = kind.value;
        return this.f.interfaces[x].name === name;
      }
      case StmtKindTag.TypeAlias: {
        const x = kind.value;
        return this.f.aliases[x].name === name;
      }
      case StmtKindTag.Enum: {
        const x = kind.value;
        const list = this.f.enums;
        return (list !== null ? list.all() : [])[x].name === name;
      }
      case StmtKindTag.Module: {
        const x = kind.value;
        const list = this.f.modules;
        const moduleName = (list !== null ? list.all() : [])[x].name;
        switch (moduleName.kind) {
          case ModuleNameKind.Ident:
            return moduleName.value === name;
          case ModuleNameKind.Global:
            return name === global;
          case ModuleNameKind.String:
            return false;
        }
        unreachable();
      }
      case StmtKindTag.ImportEquals: {
        const x = kind.value;
        const list = this.f.importEquals;
        return (list !== null ? list.all() : [])[x].name === name;
      }
      case StmtKindTag.ExportAsNamespace:
        return kind.value === name;
      case StmtKindTag.Var: {
        const decls = kind.value;
        const from = decls.start;
        const end = (decls.start + decls.len) >>> 0;
        let found: boolean = false;
        for (let i = from; i < end; i++) {
          const d = varDeclIdFrom(i);
          const kind = this.f.pats[this.f.varDecls[d].pat].kind;
          if (kind.kind === PatKindTag.Ident && kind.value === name) {
            found = true;
            break;
          }
        }
        return found;
      }
      default:
        return false;
    }
  }

  varDecl(this: Pinned<Binder>, d: VarDeclId, alwaysAssigned: boolean): void {
    const decl = this.f.varDecls[d];
    let flags: SymFlags = decl.kind === VarKind.Var ? SYM_FLAGS_FUNCTION_SCOPED_VARIABLE : SYM_FLAGS_BLOCK_SCOPED_VARIABLE;
    const kind = decl.kind;
    if (kind === VarKind.Const || kind === VarKind.Using || kind === VarKind.AwaitUsing) flags = (flags | SYM_FLAGS_CONST) >>> 0;
    const outerIsReached = this.isReached;
    this.isReached = this.flow !== UNREACHABLE;
    // `bindVariableDeclarationFlow`: in source order.
    this.pat(decl.pat, { kind: PatParentKind.Var, value: d }, flags);
    if (typeNodeIdIsSome(decl.ty)) this.ty(decl.ty);
    if (exprIdIsSome(decl.init)) this.expr(decl.init, { kind: ParentKind.VarInit, value: d });
    if (exprIdIsSome(decl.init) || alwaysAssigned) this.initialized(decl.pat, d);
    this.isReached = outerIsReached;
  }

  /** `bindInitializedVariableFlow` */
  initialized(this: Pinned<Binder>, pat: PatId, decl: VarDeclId | null): void {
    const kind = this.f.pats[pat].kind;
    if (kind.kind === PatKindTag.Ident || kind.kind === PatKindTag.Missing) {
      this.initializedName(pat, decl);
      return;
    }
    // An explicit stack of the patterns left to visit. Recursion would need a stack check.
    const open = pinned(new Vec<u32>(64));
    open.push(pat);
    while (open.length > 0) {
      const at = open.pop();
      const kind = this.f.pats[at].kind;
      switch (kind.kind) {
        case PatKindTag.Ident:
        case PatKindTag.Missing:
          // Anything that isn't a pattern, like the unnamed element in `[,]`.
          this.initializedName(at, decl !== null && at === pat ? decl : null);
          break;
        case PatKindTag.Object: {
          const props = kind.value;
          const from = props.start;
          const end = (props.start + props.len) >>> 0;
          for (let i = end - 1; i >= from; i--) open.push(this.f.patProps[patPropIdFrom(i)].value);
          break;
        }
        case PatKindTag.Array: {
          const elems = kind.value;
          const from = elems.start;
          const end = (elems.start + elems.len) >>> 0;
          for (let i = end - 1; i >= from; i--) open.push(this.f.patElems[patElemIdFrom(i)].pat);
          break;
        }
      }
    }
  }

  initializedName(this: Pinned<Binder>, at: PatId, decl: VarDeclId | null): void {
    "use inline";
    const target: FlowTarget = decl !== null ? { kind: FlowTargetKind.Var, value: decl } : { kind: FlowTargetKind.Pat, value: at };
    this.flowMutation({ kind: FlowKind.Assign, before: this.flow, target });
  }

  pat(this: Pinned<Binder>, pat: PatId, parent: PatParent, flags: SymFlags): void {
    if (this.isOutOfStack()) return;
    this.b.patParent.room[pat] = parent;
    const kind = this.f.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return;
      case PatKindTag.Ident: {
        // `bindVariableDeclarationOrBindingElement`, `bindParameter`
        const isRequired = this.f.isJs && this.b.requiredBy(this.f, pat) !== null;
        let decl: Decl;
        let flags2: u32;
        let excludes: u32;
        if (isRequired) {
          decl = { kind: DeclKind.Require, value: pat };
          flags2 = SYM_FLAGS_ALIAS;
          excludes = SYM_FLAGS_ALIAS_EXCLUDES;
        } else {
          if ((flags & SYM_FLAGS_BLOCK_SCOPED_VARIABLE) !== 0) {
            const excludes = SYM_FLAGS_BLOCK_SCOPED_VARIABLE_EXCLUDES;
            this.bindBlockScopedDeclaration({ kind: DeclKind.Var, value: pat }, flags, excludes);
            return;
          }
          if ((flags & SYM_FLAGS_PARAMETER) !== 0) {
            decl = { kind: DeclKind.Param, value: pat };
            flags2 = flags;
            excludes = SYM_FLAGS_PARAMETER_EXCLUDES;
          } else {
            const scope = this.declarationScope();
            const holds =
              this.b.containerScope(scope) !== scope ||
              holdsFor(
                this.b.scopes.room[scope].kind,
                kind => kind.kind === ScopeKindTag.Fn && this.f.fns[kind.value].kind === FnKind.StaticBlock,
              );
            if (holds) this.b.hoistedVars.push([pat, scope]);
            decl = { kind: DeclKind.Var, value: pat };
            flags2 = flags;
            excludes = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE_EXCLUDES;
          }
        }
        this.declareSymbolAndAddToSymbolTable(decl, flags2, excludes);
        return;
      }
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = patPropIdFrom(i);
          const prop = this.f.patProps[p];
          // `requiresScopeChangeWorker`: the result for `...rest` depends only on that
          // node.
          const scopeChangeOf = this.scopeChangeOf;
          if (prop.isRest) {
            this.noteScopeChange(this.options.beforeEs2017);
            this.scopeChangeOf = FN_ID_NONE;
          }
          const key = prop.key;
          if (key.kind === PropKeyKind.Computed) {
            const key2 = key.value;
            this.expr(key2, { kind: ParentKind.PatKey, value: p });
          }
          // `bindBindingElementFlow`: the default is evaluated before its element.
          const associated = this.associatedDeclaration;
          if ((flags & SYM_FLAGS_PARAMETER) !== 0) this.associatedDeclaration = prop.value;
          const element: PatParent = { kind: PatParentKind.Prop, first: pat, second: p };
          this.elementDefault(prop.value, element, { kind: ParentKind.PatPropDefault, value: p });
          this.pat(prop.value, element, flags);
          this.associatedDeclaration = associated;
          this.scopeChangeOf = scopeChangeOf;
        }
        return;
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        for (let i = from; i < end; i++) {
          const e = patElemIdFrom(i);
          const elem = this.f.patElems[e];
          const associated = this.associatedDeclaration;
          if ((flags & SYM_FLAGS_PARAMETER) !== 0) this.associatedDeclaration = elem.pat;
          const element: PatParent = { kind: PatParentKind.Elem, first: pat, second: e };
          this.elementDefault(elem.pat, element, { kind: ParentKind.PatElemDefault, value: e });
          this.pat(elem.pat, element, flags);
          this.associatedDeclaration = associated;
        }
        return;
      }
    }
  }

  /**
   * Binds the default of the binding element `element`, whose name is `name`.
   * `checkVariableLikeDeclaration` returns before it reaches the default of an alias.
   */
  elementDefault(this: Pinned<Binder>, name: PatId, element: PatParent, parent: Parent): void {
    const default_ = patParentInitializer(element, this.f);
    if (exprIdIsNone(default_)) return;
    this.b.patParent.room[name] = element;
    const wasUnchecked = this.isUnchecked;
    const more = this.f.pats[name].kind.kind === PatKindTag.Ident && this.b.requiredBy(this.f, name) !== null;
    this.isUnchecked ||= more;
    this.conditionalDefault(default_, parent);
    this.isUnchecked = wasUnchecked;
  }

  /** `bindInitializer`: a default may or may not be evaluated. */
  conditionalDefault(this: Pinned<Binder>, e: ExprId, parent: Parent): void {
    const entry = this.flow;
    this.expr(e, parent);
    if (entry === UNREACHABLE || entry === this.flow) return;
    const post = this.branchLabel();
    this.addEdge(post, entry);
    this.addEdge(post, this.flow);
    this.flow = this.finishLabel(post);
  }

  /**
   * `bindTypeParameter`: declares it among the members of a class or an interface, which contain
   * the type parameters of all its declarations, or else among `scope`'s locals. `Resolve`
   * searches the locals.
   */
  bindTypeParameter(this: Pinned<Binder>, p: TypeParamId, scope: ScopeId): SymbolId {
    this.b.typeParamScope.room[p] = scope;
    const s = this.b.scopes.room[scope];
    const { locals, kind: x } = s;
    const container =
      x.kind === ScopeKindTag.Class
        ? this.b.classSymbol.room[x.value]
        : x.kind === ScopeKindTag.Interface
          ? this.b.interfaceSymbol.room[x.value]
          : SYMBOL_ID_NONE;
    const table = symbolIdIsSome(container) ? this.getMembers(container) : locals;
    const symbol = this.declareSymbol(
      table,
      SYMBOL_ID_NONE,
      { kind: DeclKind.TypeParam, value: p },
      SYM_FLAGS_TYPE_PARAMETER,
      SYM_FLAGS_TYPE_PARAMETER_EXCLUDES,
    );
    if (!this.tables.room[locals].containsKey(this.f.typeParams[p].name))
      this.tables.room[locals].insert(this.f.typeParams[p].name, symbol, this.spareNames);
    return symbol;
  }

  /** `listOf` is the function that owns the type parameters, if a function owns them. */
  typeParams(this: Pinned<Binder>, params: Span<TypeParamId>, listOf2: FnId): void {
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    for (let i = from; i < end; i++) {
      const p = typeParamIdFrom(i);
      this.bindTypeParameter(p, this.scope);
    }
    let hasList = fnIdIsSome(listOf2);
    if (hasList) {
      const fromStart = params.start;
      const end = (params.start + params.len) >>> 0;
      hasList = anyFrom(fromStart, end, i => {
        const p = typeParamIdFrom(i);
        return typeNodeIdIsSome(this.f.typeParams[p].constraint) || typeNodeIdIsSome(this.f.typeParams[p].default_);
      });
    }
    if (hasList) this.pushScope({ kind: ScopeKindTag.TypeParamList, value: listOf2 }, SYMBOL_ID_NONE);
    const fromStart = params.start;
    const end2 = (params.start + params.len) >>> 0;
    for (let i = fromStart; i < end2; i++) {
      const p = typeParamIdFrom(i);
      const tp = this.f.typeParams[p];
      if (typeNodeIdIsSome(tp.constraint)) this.ty(tp.constraint);
      if (typeNodeIdIsSome(tp.default_)) this.ty(tp.default_);
    }
    if (hasList) this.popScope();
  }

  isContextSensitiveExpression(this: Pinned<Binder>, e: ExprId): boolean {
    const hir = this.f;
    for (;;) {
      const kind = hir.exprs[e].kind;
      switch (kind.kind) {
        case ExprKindTag.Fn: {
          const function_ = kind.value;
          const kind2 = hir.fns[function_].kind;
          return !(kind2 === FnKind.Getter || kind2 === FnKind.Setter) && this.b.fns.room[function_].isContextSensitive === true;
        }
        case ExprKindTag.Yield: {
          const exprId = kind.value;
          if (exprIdIsNone(exprId)) return false;
          e = exprId;
          continue;
        }
        case ExprKindTag.Object: {
          const props = kind.value;
          const from = props.start;
          const end = (props.start + props.len) >>> 0;
          return anyFrom(from, end, i => {
            const p = propIdFrom(i);
            const kind = hir.props[p].kind;
            return (
              (kind === PropKind.Init || kind === PropKind.Method) &&
              exprIdIsSome(hir.props[p].value) &&
              this.isContextSensitiveExpression(hir.props[p].value)
            );
          });
        }
        case ExprKindTag.Array: {
          const range = kind.value.range();
          const all = hir.ids;
          const [from, to] = range;
          return anyFrom(from, to, i => this.isContextSensitiveExpression(exprIdFrom(all[i])));
        }
        case ExprKindTag.Cond: {
          const branches2 = fileInBranches(hir, kind.branches);
          const { yes, no } = branches2;
          if (this.isContextSensitiveExpression(yes)) return true;
          e = no;
          continue;
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
            const left = kind.left;
            if (this.isContextSensitiveExpression(kind.right)) return true;
            e = left;
            continue;
          }
          break;
      }
      return false;
    }
  }

  isContextSensitiveFunction(this: Pinned<Binder>, f: Func, returns: IdList<StmtId>, yields: IdList<ExprId>): boolean {
    const hir = this.f;
    if (f.typeParams.isEmpty()) {
      let lacksAType: boolean = paramIdIsSome(f.thisParam) && typeNodeIdIsNone(f.thisTy_2(hir));
      if (!lacksAType) {
        const from = f.params.start;
        const end = (f.params.start + f.params.len) >>> 0;
        lacksAType = anyFrom(from, end, i => typeNodeIdIsNone(hir.params[paramIdFrom(i)].ty));
      }
      if (lacksAType || (f.kind !== FnKind.Arrow && paramIdIsNone(f.thisParam) && this.seenThis)) return true;
      let returnsOne = typeNodeIdIsNone(f.ret);
      if (returnsOne) {
        const body = f.body;
        let holds: boolean;
        switch (body.kind) {
          case FnBodyKind.None:
            holds = false;
            break;
          case FnBodyKind.Expr: {
            const body2 = body.value;
            holds = this.isContextSensitiveExpression(body2);
            break;
          }
          case FnBodyKind.Block: {
            const [from, to]: [usize, usize] = returns.range();
            let found: boolean = false;
            for (let i = from; i < to; i++) {
              const s = this.b.ids.room[i];
              const kind = hir.stmts[s].kind;
              if (kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value) && this.isContextSensitiveExpression(kind.value)) {
                found = true;
                break;
              }
            }
            holds = found;
            break;
          }
        }
        returnsOne = holds;
      }
      if (returnsOne) return true;
    }
    if ((f.flags & FLAGS_GENERATOR) === 0) return false;
    const [from, to]: [usize, usize] = yields.range();
    return anyFrom(from, to, i => this.isContextSensitiveExpression(this.b.ids.room[i]));
  }

  func(this: Pinned<Binder>, id: FnId, owner: FnOwner): void {
    const f = this.f.fns[id];
    this.b.fns.room[id] = this.b.fns.room[id].withOwner(owner);
    const isClassMember = owner.kind === FnOwnerKind.Member && this.b.memberOwner.room[owner.value].kind === MemberOwnerKind.Class;
    // `Resolve`: the name of a function expression is searched after everything declared in the
    // function, including `arguments`.
    const hasOwnName = f.kind === FnKind.Expr && atomIsSome(f.name);
    if (hasOwnName) {
      this.pushScope({ kind: ScopeKindTag.Block }, SYMBOL_ID_NONE);
      const flags = SYM_FLAGS_FUNCTION;
      const excludes = SYM_FLAGS_FUNCTION_EXCLUDES;
      this.bindBlockScopedDeclaration({ kind: DeclKind.Fn, value: id }, flags, excludes);
    }
    const scope = this.pushScope({ kind: ScopeKindTag.Fn, value: id }, SYMBOL_ID_NONE);
    const old = this.thisInName;
    this.thisInName = false;
    const savedThis = this.seenThis;
    this.seenThis = old;
    const outerMember = this.curMember;
    this.curMember = MEMBER_ID_NONE;
    const { thisMember: outerThis, thisProperty: outerThis2 } = this;
    if (f.kind !== FnKind.Arrow) {
      const thisMember = owner.kind === FnOwnerKind.Member && isClassMember ? owner.value : MEMBER_ID_NONE;
      this.thisMember = thisMember;
      const kind = f.kind;
      let thisProperty: PropId;
      if (owner.kind === FnOwnerKind.Expr && (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter)) {
        const e = owner.value;
        const parentOfExpr = this.b.parentOfExpr(e);
        if (parentOfExpr.kind === ParentKind.Prop) thisProperty = parentOfExpr.value;
        else thisProperty = PROP_ID_NONE;
      } else {
        thisProperty = PROP_ID_NONE;
      }
      this.thisProperty = thisProperty;
    }
    // `requiresScopeChangeWorker` doesn't descend into functions, but visits a static block
    // like any statement.
    const outerScopeChange = this.scopeChangeOf;
    if (f.kind !== FnKind.StaticBlock) this.scopeChangeOf = FN_ID_NONE;
    // `IsObjectLiteralOrClassExpressionMethodOrAccessor`
    let isInExpression: boolean;
    if (owner.kind === FnOwnerKind.Expr) {
      isInExpression = true;
    } else if (owner.kind === FnOwnerKind.Member) {
      const m = owner.value;
      const x = this.b.memberOwner.room[m];
      if (x.kind === MemberOwnerKind.Class && this.b.classOwner.room[x.value].kind === ClassOwnerKind.Expr) isInExpression = true;
      else isInExpression = false;
    } else {
      isInExpression = false;
    }
    const kind = f.kind;
    let continuesOuter: boolean = kind === FnKind.Expr || kind === FnKind.Arrow;
    if (!continuesOuter) {
      const kind = f.kind;
      continuesOuter = (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter) && isInExpression;
    }
    const {
      flow: lhs,
      breakTarget: lhs2,
      continueTarget: lhs3,
      returnTarget: lhs4,
      exceptionTarget: lhs5,
      trueTarget: lhs6,
      falseTarget: lhs7,
      curFn: lhs8,
    } = this;
    const lhs9 = pinned(this.labels.taken());
    // Everything added after these indexes belongs to this function.
    const firstReturn = this.returns.length;
    const firstYield = this.yields.length;
    // `getImmediatelyInvokedFunctionExpression`
    const kind2 = f.kind;
    let isInvoked: boolean = kind2 === FnKind.Expr || kind2 === FnKind.Arrow;
    if (isInvoked) {
      done2: {
        if (owner.kind === FnOwnerKind.Expr) {
          const e = owner.value;
          const parentOfExpr = this.b.parentOfExpr(e);
          if (parentOfExpr.kind === ParentKind.Expr) {
            const call = parentOfExpr.value;
            const kind = this.f.exprs[call].kind;
            if (kind.kind === ExprKindTag.Call && this.f.calls[kind.value].callee === e) {
              isInvoked = true;
              break done2;
            }
          }
        }
        isInvoked = false;
      }
    }
    // `isImmediatelyInvoked` of `bindContainer`: no new flow starts here. The enclosing control
    // flow continues through it.
    const isImmediatelyInvoked = f.kind === FnKind.StaticBlock || (isInvoked && (f.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0);
    // `getIsDeferredContext`
    const outerAssociated = this.associatedDeclaration;
    if (!isImmediatelyInvoked) this.associatedDeclaration = PAT_ID_NONE;
    const associated = this.associatedDeclaration;
    const arrow = f.kind === FnKind.Arrow;
    const afterName = this.flowAfterName;
    this.flowAfterName = FLOW_ID_NONE;
    if (flowIdIsSome(afterName)) {
      // `bindContainer`: the flow started before the computed name.
      this.flow = afterName;
    } else {
      if (f.body.kind === FnBodyKind.None && !isImmediatelyInvoked && !continuesOuter && f.kind !== FnKind.IndexSignature) {
        this.flow = this.startOfSignature();
      } else if (!isImmediatelyInvoked && f.kind !== FnKind.IndexSignature) {
        // `GetContainerFlags`: an index signature has locals, but the control flow also
        // continues through it.
        this.flow = this.newFlow(
          isInvoked
            ? { kind: FlowKind.StartInvoked, outer: lhs, arrow }
            : { kind: FlowKind.Start, outer: continuesOuter ? lhs : FLOW_ID_NONE, arrow },
        );
      }
    }
    this.breakTarget = FLOW_ID_NONE;
    this.continueTarget = FLOW_ID_NONE;
    // All exits of a constructor join at the point where its class's properties must be
    // initialized. The exit of a function that runs in place is where the enclosing control
    // flow continues, so a `return` jumps to it.
    this.returnTarget = f.kind === FnKind.Constructor || isImmediatelyInvoked ? this.branchLabel() : FLOW_ID_NONE;
    this.exceptionTarget = FLOW_ID_NONE;
    this.trueTarget = FLOW_ID_NONE;
    this.falseTarget = FLOW_ID_NONE;
    this.curFn = id;
    if (!f.typeParams.isEmpty()) this.typeParams(f.typeParams, id);
    const hasBodyLocals = f.body.kind === FnBodyKind.Block;
    // Only a block body's declarations are hidden from the parameters and the return type.
    const thisTy = f.thisTy_2(this.f);
    const hasParamScope = hasBodyLocals && (typeNodeIdIsSome(thisTy) || !f.params.isEmpty());
    if (hasParamScope) this.pushScope({ kind: ScopeKindTag.Param, value: id }, SYMBOL_ID_NONE);
    if (paramIdIsSome(f.thisParam)) {
      this.b.paramFn.room[f.thisParam] = id;
      // `bindParameter` declares it like any other parameter, so a second `this` is a
      // duplicate identifier. A `@this` tag's parameter has no name.
      const name = this.f.params[f.thisParam].pat;
      if (this.f.pats[name].kind.kind === PatKindTag.Ident) {
        const flags = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE | SYM_FLAGS_PARAMETER;
        const excludes = SYM_FLAGS_PARAMETER_EXCLUDES;
        this.declareSymbolAndAddToSymbolTable({ kind: DeclKind.Param, value: name }, flags, excludes);
      }
    }
    if (typeNodeIdIsSome(thisTy)) this.ty(thisTy);
    let mayInferParameterTypes: boolean = false;
    const from = f.params.start;
    const end = (f.params.start + f.params.len) >>> 0;
    for (let i = from; i < end; i++) {
      const p = paramIdFrom(i);
      this.b.paramFn.room[p] = id;
      const param = this.f.params[p];
      const holds = (param.flags & FLAGS_REST) !== 0 && (f.body as FnBody).kind !== FnBodyKind.None;
      const holds2 =
        holds ||
        holdsFor(
          typeNodeIdIsNone(param.ty) &&
            (exprIdIsSome(param.default_) ||
              holdsFor(this.f.pats[param.pat].kind, kind => !(kind.kind === PatKindTag.Ident || kind.kind === PatKindTag.Missing))),
          it => it,
        );
      mayInferParameterTypes ||= holds2;
      // `bindParameterFlow`: the modifiers come first.
      const modifiers = fileInParamModifiers(this.f, p);
      if (this.hasDecorators(modifiers)) {
        done3: {
          if (owner.kind === FnOwnerKind.Member) {
            const m = owner.value;
            const x = this.b.memberOwner.room[m];
            if (x.kind === MemberOwnerKind.Class) {
              const class_ = x.value;
              this.decoratorsInMember(modifiers, class_, m, { kind: DecoratorOwnerKind.Param, value: p });
              break done3;
            }
          }
          this.decoratorsOutsideClass(modifiers, id, scope);
        }
      }
      if (typeNodeIdIsSome(param.ty)) this.ty(param.ty);
      // `requiresScopeChange` inspects the name and the initializer. `bindParameterFlow`: the
      // initializer comes first.
      this.scopeChangeOf = id;
      this.associatedDeclaration = param.pat;
      if (exprIdIsSome(param.default_)) this.conditionalDefault(param.default_, { kind: ParentKind.ParamDefault, value: p });
      const flags = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE | SYM_FLAGS_PARAMETER;
      this.pat(param.pat, { kind: PatParentKind.Param, value: p }, flags);
      // `bindParameter`: "If this is a property-parameter, then also declare the property symbol into the containing class."
      if ((param.flags & FLAGS_PARAMETER_PROPERTY) !== 0 && f.kind === FnKind.Constructor && memberIdIsSome(this.thisMember)) {
        const item = this.b.memberOwner.room[this.thisMember];
        if (item.kind === MemberOwnerKind.Class) {
          const c = item.value;
          const class_ = this.b.classSymbol.room[c];
          const members = this.getMembers(class_);
          const property: Decl = { kind: DeclKind.ParameterProperty, value: p };
          const flags = SYM_FLAGS_PROPERTY as u32;
          const excludes = SYM_FLAGS_PROPERTY_EXCLUDES as u32;
          this.declareSymbol(members, class_, property, flags, excludes);
        }
      }
      this.scopeChangeOf = FN_ID_NONE;
      this.associatedDeclaration = associated;
    }
    if (hasParamScope) this.popScope();
    if (typeNodeIdIsSome(f.ret)) {
      if (hasBodyLocals) this.pushScope({ kind: ScopeKindTag.ReturnType, value: id }, SYMBOL_ID_NONE);
      this.ty(f.ret);
      if (hasBodyLocals) this.popScope();
    }
    // `FullSignature`
    const list = this.f.jsdocTypes;
    if (
      (list !== null ? list.all() : []).length !== 0 &&
      typeNodeIdIsSome(fileInJsdocType(this.f, { kind: JsDocTypeOwnerKind.Fn, value: id }))
    ) {
      if (hasBodyLocals) this.pushScope({ kind: ScopeKindTag.ReturnType, value: id }, SYMBOL_ID_NONE);
      this.jsdocType({ kind: JsDocTypeOwnerKind.Fn, value: id });
      if (hasBodyLocals) this.popScope();
    }
    const body = f.body as FnBody;
    switch (body.kind) {
      case FnBodyKind.None:
        break;
      case FnBodyKind.Block: {
        const stmts = body.value;
        this.stmts(stmts, { kind: ParentKind.FnBody, value: id });
        break;
      }
      case FnBodyKind.Expr:
        this.expr(body.value, { kind: ParentKind.FnBody, value: id });
        break;
    }
    const end2 = f.body.kind === FnBodyKind.Block ? this.flow : UNREACHABLE;
    let exit: FlowId;
    if (flowIdIsSome(this.returnTarget)) {
      // A function that runs in place also exits at the end of an expression body.
      this.addEdge(this.returnTarget, isImmediatelyInvoked ? this.flow : end2);
      exit = this.finishLabel(this.returnTarget);
    } else {
      exit = FLOW_ID_NONE;
    }
    // `forEachYieldExpression` visits a static block like any statement, so its yield
    // expressions belong to the enclosing function.
    const passesYieldsOn = f.kind === FnKind.StaticBlock;
    const [rs, rl]: [u32, u32] = Binder.list(this.b.ids, this.returns, firstReturn);
    const firstYield2 = passesYieldsOn ? this.yields.length : firstYield;
    const [ys, yl]: [u32, u32] = Binder.list(this.b.ids, this.yields, firstYield2);
    const next = new FnInfo(
      owner,
      scope,
      /* enclosing */ lhs8,
      /* returns */ IdList.new(rs, rl),
      /* yields */ IdList.new(ys, yl),
      end2,
      exit,
      /* containsThis */ this.seenThis,
      /* isInConditionalType */ this.conditionalTypeDepth > 0,
      this.isContextSensitiveFunction(f, IdList.new(rs, rl), IdList.new(ys, yl)),
      mayInferParameterTypes,
    );
    this.b.fns.room[id] = next;
    // `ContainerFlagsPropagatesThisKeyword`. An index signature isn't a control flow container
    // at all.
    const kind3 = f.kind;
    let propagates: boolean;
    switch (kind3) {
      case FnKind.Arrow:
      case FnKind.CallSignature:
      case FnKind.ConstructSignature:
      case FnKind.FunctionType:
      case FnKind.ConstructorType:
      case FnKind.IndexSignature:
        propagates = true;
        break;
      case FnKind.Method:
        done2: {
          if (owner.kind === FnOwnerKind.Member) {
            const m = owner.value;
            const x = this.b.memberOwner.room[m];
            if (x.kind === MemberOwnerKind.Interface || x.kind === MemberOwnerKind.TypeLiteral) {
              propagates = true;
              break done2;
            }
          }
          // A method signature.
          propagates = false;
        }
        break;
      default:
        propagates = false;
    }
    this.seenThis = savedThis || (propagates && this.seenThis);
    this.curMember = outerMember;
    this.thisMember = outerThis;
    this.thisProperty = outerThis2;
    this.scopeChangeOf = outerScopeChange;
    this.associatedDeclaration = outerAssociated;
    this.flow = lhs;
    this.breakTarget = lhs2;
    this.continueTarget = lhs3;
    this.returnTarget = lhs4;
    this.exceptionTarget = lhs5;
    this.trueTarget = lhs6;
    this.falseTarget = lhs7;
    this.curFn = lhs8;
    this.labels.become(lhs9);
    if (isImmediatelyInvoked) this.flow = exit;
    this.popScope();
    if (hasOwnName) this.popScope();
  }

  class(this: Pinned<Binder>, id: ClassId, owner: ClassOwner): void {
    const c = this.f.classes[id];
    this.b.classOwner.room[id] = owner;
    this.containingClasses.push(id);
    const from = c.members.start;
    const end = (c.members.start + c.members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      const key = this.f.members[member].key;
      if (key.kind === PropKeyKind.Private) {
        const name = key.value;
        this.privateNamesOfClasses.insert([id, name]);
      }
    }
    const inClassDecorator = this.isInClassDecorator;
    this.isInClassDecorator = false;
    // `Resolve`, `KindDecorator`: the search only skips the class if it starts in a class
    // declaration's decorator. A class expression's decorator sees its name and type
    // parameters.
    if (owner.kind === ClassOwnerKind.Stmt) this.decorators(c.modifiers, id, { kind: DecoratorOwnerKind.Class, value: id });
    // `Resolve`: the name of a class expression is compared after the type parameters of the
    // class are searched.
    const hasOwnName = owner.kind === ClassOwnerKind.Expr && atomIsSome(c.name);
    if (hasOwnName) {
      this.pushScope({ kind: ScopeKindTag.Block }, SYMBOL_ID_NONE);
      const flags = SYM_FLAGS_CLASS;
      const excludes = SYM_FLAGS_CLASS_EXCLUDES;
      this.bindBlockScopedDeclaration({ kind: DeclKind.Class, value: id }, flags, excludes);
    }
    const scope = this.pushScope({ kind: ScopeKindTag.Class, value: id }, SYMBOL_ID_NONE);
    this.b.classScope.room[id] = scope;
    if (owner.kind === ClassOwnerKind.Expr) {
      if (!hasOwnName) this.bindAnonymousDeclaration({ kind: DeclKind.Class, value: id }, SYM_FLAGS_CLASS, ATOM_NONE);
      const hasScope = this.hasDecorators(c.modifiers) && this.pushRuntimeScope({ kind: ScopeKindTag.ClassDecorators, value: id });
      this.decorators(c.modifiers, id, { kind: DecoratorOwnerKind.Class, value: id });
      this.popRuntimeScope(hasScope);
    }
    // `bindClassLikeDeclaration`: "Every class automatically contains a static property member named 'prototype'".
    const symbol = this.b.classSymbol.room[id];
    const exports = this.getExports(symbol);
    const prototype = this.newSymbol(SYM_FLAGS_PROPERTY, atomPrototype);
    this.b.symbols.room[prototype] = this.b.symbols.room[prototype].withParent(symbol);
    const exported = this.tables.room[exports].insert(atomPrototype, prototype, this.spareNames);
    if (exported !== null) {
      const decls = this.b.symbols.room[exported].decls;
      let decls2: Lasting<Decl[]>;
      switch (decls.kind) {
        case GrowingDeclsKind.None:
          decls2 = [];
          break;
        case GrowingDeclsKind.One: {
          const decl = decls.value;
          decls2 = [decl];
          break;
        }
        case GrowingDeclsKind.Many:
          decls2 = decls.value.all();
          break;
      }
      if (decls2.length > 0) {
        const decl = decls2[0];
        this.b.redeclarations.push(new Redeclaration(/* symbol */ exported, /* count */ 0, decl, /* code */ 2300));
      }
    }
    this.typeParams(c.typeParams, FN_ID_NONE);
    if (exprIdIsSome(c.extends_)) {
      // `requiresScopeChangeWorker` treats the `extends` expression as a type.
      const scopeChangeOf = this.scopeChangeOf;
      this.scopeChangeOf = FN_ID_NONE;
      const baseExpression = this.pushScope({ kind: ScopeKindTag.BaseExpression }, SYMBOL_ID_NONE);
      this.b.exprScope.insert(c.extends_, baseExpression);
      this.expr(c.extends_, { kind: ParentKind.ClassExtends, value: id });
      const range = c.otherExtends.range();
      const all = this.f.ids;
      const [rangeFrom, to] = range;
      for (let i = rangeFrom; i < to; i++) {
        const other = exprIdFrom(all[i]);
        this.b.exprScope.insert(other, baseExpression);
        this.uncheckedExpr(other, { kind: ParentKind.ClassExtends, value: id });
      }
      this.popScope();
      this.scopeChangeOf = scopeChangeOf;
    }
    const range = c.extendsArgs.range();
    const all = this.f.ids;
    const [rangeFrom, to] = range;
    for (let i = rangeFrom; i < to; i++) {
      const t = typeNodeIdFrom(all[i]);
      this.ty(t);
    }
    const range2 = c.implements_.range();
    const ids = this.f.ids;
    const [from2, to2] = range2;
    for (let i = from2; i < to2; i++) {
      const t = typeNodeIdFrom(ids[i]);
      this.ty(t);
    }
    const wasUnchecked = this.isUnchecked;
    this.isUnchecked = true;
    this.tys(c.otherImplements);
    this.isUnchecked = wasUnchecked;
    this.enterPrivateEnvironment(id);
    this.members(c.members, { kind: MemberOwnerKind.Class, value: id });
    this.leavePrivateEnvironment();
    this.popScope();
    if (hasOwnName) this.popScope();
    this.isInClassDecorator = inClassDecorator;
    if (this.containingClasses.length > 0) this.containingClasses.pop();
  }

  /**
   * Binds the decorators among `modifiers`, which are the modifiers of `decorated`. That's
   * `class`, one of its members or a parameter of a member.
   */
  decorators(this: Pinned<Binder>, modifiers: Span<ModifierId>, class_: ClassId, decorated: DecoratorOwner): void {
    const owner = this.b.classOwner.room[class_];
    this.isInClassDecorator = decorated.kind === DecoratorOwnerKind.Class;
    const from = modifiers.start;
    const end = (modifiers.start + modifiers.len) >>> 0;
    for (let i = from; i < end; i++) {
      const modifier = modifierIdFrom(i);
      const kind = this.f.modifiers[modifier].kind;
      if (kind.kind === ModifierKindTag.Decorator) {
        const e = kind.value;
        this.expr(e, parentFrom(decorated));
        if (!this.canBeDecorated(decorated, class_, owner)) this.b.rejectedDecorators.push(e);
      }
    }
    this.isInClassDecorator = false;
  }

  /**
   * Binds the decorators of `decorated`, which is `class`'s member `m` or one of its parameters.
   * `Resolve`, `KindDecorator`: the search continues at the class, which it reaches from the member.
   * `requiresScopeChangeWorker` only inspects a member's name.
   */
  decoratorsInMember(this: Pinned<Binder>, modifiers: Span<ModifierId>, class_: ClassId, m: MemberId, decorated: DecoratorOwner): void {
    const outerScope = this.scope;
    this.scope = this.b.classScope.room[class_];
    const scopeChangeOf = this.scopeChangeOf;
    this.scopeChangeOf = FN_ID_NONE;
    if (this.isStatic(m, { kind: MemberOwnerKind.Class, value: class_ })) {
      this.pushScope({ kind: ScopeKindTag.StaticMember }, SYMBOL_ID_NONE);
    }
    this.pushScopeOfCodeBehindClass(class_);
    // `forEachYieldExpression` visits only the computed name of a method, an accessor or a
    // constructor.
    const counted = this.yields.length;
    this.decorators(modifiers, class_, decorated);
    if (fnIdIsSome(this.f.members[m].func)) this.yields.truncate(counted);
    this.scopeChangeOf = scopeChangeOf;
    this.scope = outerScope;
  }

  /**
   * Binds the decorators among `modifiers`, which belong to a parameter of `func`. `func` isn't
   * a class member, so `NodeCanBeDecorated` is false. `functionScope` is `func`'s scope.
   * `Resolve`, `KindDecorator`: the search continues at the parameter. If the function's kind is
   * a class element's (`IsClassElement`), it continues outside the function instead. Those are
   * an object literal's method, an accessor and an index signature.
   */
  decoratorsOutsideClass(this: Pinned<Binder>, modifiers: Span<ModifierId>, func: FnId, functionScope: ScopeId): void {
    const kind = this.f.fns[func].kind;
    let isClassElement: boolean;
    if (kind === FnKind.Getter || kind === FnKind.Setter || kind === FnKind.IndexSignature) {
      isClassElement = true;
    } else if (kind === FnKind.Method) {
      if (this.b.fns.room[func].owner.kind === FnOwnerKind.Expr) isClassElement = true;
      else isClassElement = false;
    } else {
      isClassElement = false;
    }
    const outerScope = this.scope;
    if (isClassElement) this.scope = this.b.scopes.room[functionScope].parent;
    // `forEachYieldExpression` only visits a function's body.
    const counted = this.yields.length;
    const from = modifiers.start;
    const end = (modifiers.start + modifiers.len) >>> 0;
    for (let i = from; i < end; i++) {
      const modifier = modifierIdFrom(i);
      const kind = this.f.modifiers[modifier].kind;
      if (kind.kind === ModifierKindTag.Decorator) {
        const e = kind.value;
        this.expr(e, { kind: ParentKind.FnBody, value: func });
        this.b.rejectedDecorators.push(e);
      }
    }
    this.yields.truncate(counted);
    this.scope = outerScope;
  }

  /** `NodeCanBeDecorated` */
  canBeDecorated(this: Pinned<Binder>, decorated: DecoratorOwner, class_: ClassId, owner: ClassOwner): boolean {
    const legacy = this.f.legacyDecorators;
    const isDeclaration = owner.kind === ClassOwnerKind.Stmt;
    const classAllowsDecorators = !legacy || isDeclaration;
    switch (decorated.kind) {
      case DecoratorOwnerKind.Class:
        return classAllowsDecorators;
      case DecoratorOwnerKind.Member: {
        const m = decorated.value;
        const member = this.f.members[m];
        if (legacy && member.key.kind === PropKeyKind.Private) return false;
        // `HasAmbientModifier`: the property itself has `declare`. Every member of an
        // ambient class has `Flags.AMBIENT`.
        const kind = member.kind;
        if (kind === MemberKind.Property)
          return (
            classAllowsDecorators &&
            (legacy || ((member.flags & FLAGS_ABSTRACT) === 0 && fileInFindModifier(this.f, member.modifiers, FLAGS_AMBIENT) === null))
          );
        if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) {
          if (!classAllowsDecorators) return false;
          const func = member.func;
          return fnIdIsSome(func) && this.f.fns[func].body.kind !== FnBodyKind.None;
        }
        return false;
      }
      case DecoratorOwnerKind.Param: {
        const p = decorated.value;
        const self = this.f.classes[class_].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        let m: u32 | null = null;
        for (let i = from; i < end; i++) {
          const item = memberIdFrom(i);
          const func = this.f.members[item].func;
          if (fnIdIsSome(func)) {
            const range = this.f.fns[func].params.range();
            if (p >= range[0] && p < range[1]) {
              m = item;
              break;
            }
          }
        }
        if (m === null) return false;
        const holds =
          legacy &&
          isDeclaration &&
          holdsFor(this.f.members[m].func, func => fnIdIsSome(func) && this.f.fns[func].body.kind !== FnBodyKind.None);
        const holds2 =
          holds &&
          holdsFor(
            this.f.members[m].kind,
            kind => kind === MemberKind.Constructor || kind === MemberKind.Method || kind === MemberKind.Setter,
          );
        return holds2 && fileInSplitThisParameter_InArena(this.f, this.f.fns[this.f.members[m].func].params)[0] !== p;
      }
    }
    unreachable();
  }

  /** `IsStatic` */
  isStatic(this: Pinned<Binder>, m: MemberId, owner: MemberOwner): boolean {
    const member = this.f.members[m];
    if ((member.flags & FLAGS_STATIC) === 0) return false;
    let holds: boolean;
    switch (owner.kind) {
      case MemberOwnerKind.Class:
        holds = true;
        break;
      case MemberOwnerKind.Interface: {
        const kind = member.kind;
        if (kind === MemberKind.IndexSignature || kind === MemberKind.Getter || kind === MemberKind.Setter) {
          holds = true;
        } else {
          // `IsClassElement` tests the node kind, and these have the same kind in an
          // interface and in a class.
          holds = false;
        }
        break;
      }
      case MemberOwnerKind.TypeLiteral:
      case MemberOwnerKind.None:
        holds = false;
        break;
    }
    return holds;
  }

  /**
   * `FindConstructorDeclaration`, for `ScopeKind.PropertyDeclaration`. Also returns `NONE` if
   * class fields are emitted unchanged.
   */
  findConstructorDeclaration(this: Pinned<Binder>, members: Span<MemberId>): FnId {
    if (this.options.emitStandardClassFields) return FN_ID_NONE;
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    let found: u32 | null = null;
    for (let i = from; i < end; i++) {
      const m = memberIdFrom(i);
      if (this.f.members[m].kind === MemberKind.Constructor && this.f.fns[this.f.members[m].func].body.kind !== FnBodyKind.None) {
        found = m;
        break;
      }
    }
    return found !== null ? this.f.members[found].func : FN_ID_NONE;
  }

  members(this: Pinned<Binder>, members: Span<MemberId>, owner: MemberOwner): void {
    const isInClassExpression = owner.kind === MemberOwnerKind.Class && this.b.classOwner.room[owner.value].kind === ClassOwnerKind.Expr;
    const constructor_ = owner.kind === MemberOwnerKind.Class ? this.findConstructorDeclaration(members) : FN_ID_NONE;
    // `b.container.Symbol()`
    let container: SymbolId;
    matched: {
      switch (owner.kind) {
        case MemberOwnerKind.Class: {
          const c = owner.value;
          container = this.b.classSymbol.room[c];
          break matched;
        }
        case MemberOwnerKind.Interface: {
          const i = owner.value;
          container = this.b.interfaceSymbol.room[i];
          break matched;
        }
        case MemberOwnerKind.TypeLiteral: {
          const node = owner.value;
          if (!members.isEmpty()) {
            const decl: Decl = { kind: DeclKind.TypeLiteral, value: node };
            const flags = SYM_FLAGS_TYPE_LITERAL as u32;
            container = this.bindAnonymousDeclaration(decl, flags, type_literal);
            break matched;
          }
          break;
        }
      }
      container = SYMBOL_ID_NONE;
    }
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const m = memberIdFrom(i);
      this.b.memberOwner.room[m] = owner as MemberOwner;
      const member = this.f.members[m];
      // `bindPropertyOrMethodOrAccessor`, `declareClassMember`
      const flags = flagsOfMember(member);
      if (flags !== null) {
        const [includes, excludes] = flags;
        const isStatic = owner.kind === MemberOwnerKind.Class && (member.flags & FLAGS_STATIC) !== 0;
        const decl: Decl = { kind: DeclKind.Member, value: m };
        // `HasDynamicName`: no table is requested, so `symbol.Members` can stay nil.
        if (this.getDeclarationName(decl) === computed) {
          const symbol = this.bindAnonymousDeclaration(decl, includes, computed);
          this.b.symbols.room[symbol] = this.b.symbols.room[symbol].withParent(container);
        } else {
          const table = isStatic ? this.getExports(container) : this.getMembers(container);
          this.declareSymbol(table, container, decl, includes, excludes);
        }
      }
      const seenThis = this.seenThis;
      const constructor = member.kind === MemberKind.Property && !this.isStatic(m, owner) ? constructor_ : FN_ID_NONE;
      // `requiresScopeChangeWorker`: a static property, unless class fields are emitted
      // unchanged.
      const holds = member.kind === MemberKind.Property && (member.flags & FLAGS_STATIC) !== 0 && owner.kind === MemberOwnerKind.Class;
      if (holds) this.noteScopeChange(!this.options.emitStandardClassFields);
      const class_ = owner.kind === MemberOwnerKind.Class ? owner.value : CLASS_ID_NONE;
      if (classIdIsNone(class_)) this.notePrivateName({ kind: DeclKind.Member, value: m }, member.key);
      // `GetContainerFlags`: a property declaration with an initializer starts a new control
      // flow, which has no exception target. Without one it isn't a container at all.
      const isInitializedProperty = classIdIsSome(class_) && member.kind === MemberKind.Property && exprIdIsSome(member.init);
      const { flow: saved, exceptionTarget: saved2 } = this;
      if (isInitializedProperty) {
        this.flow = this.newFlow({ kind: FlowKind.Start, outer: FLOW_ID_NONE, arrow: false });
        this.exceptionTarget = FLOW_ID_NONE;
      }
      // `ContainerFlagsIsThisContainer`
      const { thisMember: outerThis, thisProperty: outerThis2 } = this;
      let holds2 = isInitializedProperty;
      if (!holds2) {
        let some = classIdIsSome(class_);
        if (some) {
          switch (member.kind) {
            case MemberKind.Method:
            case MemberKind.Getter:
            case MemberKind.Setter:
            case MemberKind.Constructor:
            case MemberKind.StaticBlock:
              some = true;
              break;
            default:
              some = false;
          }
        }
        holds2 = some;
      }
      if (holds2) {
        this.thisMember = m;
        this.thisProperty = PROP_ID_NONE;
      }
      // `bindEachChild`: the decorators and the name are the first children of the member.
      const hasDecorators = classIdIsSome(class_) && this.hasDecorators(member.modifiers);
      const holds3 =
        fnIdIsSome(member.func) && holdsFor(member.kind, kind => !(kind === MemberKind.StaticBlock || kind === MemberKind.IndexSignature));
      const holds4 = holds3 && (hasDecorators || member.key.kind === PropKeyKind.Computed);
      const head = holds4 ? this.enterFunctionHead(isInClassExpression && member.kind !== MemberKind.Constructor) : null;
      if (hasDecorators) this.decoratorsInMember(member.modifiers, class_, m, { kind: DecoratorOwnerKind.Member, value: m });
      const key = member.key;
      if (key.kind === PropKeyKind.Computed) {
        const key2 = key.value;
        // `checkComputedPropertyName`: `[P in K]` outside a mapped type is its own error
        // and isn't checked. `checkIndexConstraints` still checks it for a class member.
        const wasUnchecked = this.isUnchecked;
        const kind = this.f.exprs[key2].kind;
        const holds =
          kind.kind === ExprKindTag.Binary &&
          kind.op === BinOp.In &&
          !isParenthesized(this.f, key2) &&
          holdsFor(member.kind, kind => !(kind === MemberKind.Getter || kind === MemberKind.Setter));
        const holds2 = holds && owner.kind !== MemberOwnerKind.Class;
        this.isUnchecked ||= holds2;
        const isOfClassOrInterface = owner.kind === MemberOwnerKind.Class || owner.kind === MemberOwnerKind.Interface;
        if (isOfClassOrInterface) {
          const computedName = this.pushScope({ kind: ScopeKindTag.ComputedName }, SYMBOL_ID_NONE);
          this.b.exprScope.insert(key2, computedName);
        }
        if (fnIdIsSome(member.func)) {
          this.pushScope({ kind: ScopeKindTag.FunctionName, value: member.func }, SYMBOL_ID_NONE);
          this.expr(key2, { kind: ParentKind.MemberKey, value: m });
          this.popScope();
        } else if (fnIdIsSome(constructor)) {
          this.pushScope({ kind: ScopeKindTag.PropertyDeclaration, first: m, second: constructor }, SYMBOL_ID_NONE);
          this.expr(key2, { kind: ParentKind.MemberKey, value: m });
          this.popScope();
        } else {
          this.expr(key2, { kind: ParentKind.MemberKey, value: m });
        }
        if (isOfClassOrInterface) this.popScope();
        this.isUnchecked = wasUnchecked;
      }
      // `getControlFlowContainer`: a member of a type literal is in the class property whose
      // type the literal is part of.
      const container2 = classIdIsSome(class_) ? m : this.curMember;
      const outerMember = this.curMember;
      this.curMember = container2;
      const isStatic = this.isStatic(m, owner);
      if (isStatic) this.pushScope({ kind: ScopeKindTag.StaticMember }, SYMBOL_ID_NONE);
      this.b.memberScope.room[m] = this.scope;
      // The type of an index signature is the return type of its function, which is bound below.
      if (typeNodeIdIsSome(member.ty) && member.kind !== MemberKind.IndexSignature) {
        if (fnIdIsSome(constructor)) this.pushScope({ kind: ScopeKindTag.PropertyType, first: m, second: constructor }, SYMBOL_ID_NONE);
        this.ty(member.ty);
        if (fnIdIsSome(constructor)) this.popScope();
      }
      if (fnIdIsSome(member.func)) {
        if (head !== null) this.leaveFunctionHead(head);
        this.func(member.func, { kind: FnOwnerKind.Member, value: m });
      }
      if (exprIdIsSome(member.init)) {
        const scopeChangeOf = this.scopeChangeOf;
        this.scopeChangeOf = FN_ID_NONE;
        // `getIsDeferredContext`
        const associated = this.associatedDeclaration;
        if (!isStatic) this.associatedDeclaration = PAT_ID_NONE;
        const isBehindClass = isStatic && isFieldMovedByLegacyDecorators(this.f, m) && this.pushScopeOfCodeBehindClass(class_);
        const hasUnit = owner.kind === MemberOwnerKind.Class && this.pushRuntimeScope({ kind: ScopeKindTag.FieldInitializer, value: m });
        if (fnIdIsSome(constructor)) {
          this.pushScope({ kind: ScopeKindTag.PropertyDeclaration, first: m, second: constructor }, SYMBOL_ID_NONE);
        }
        this.expr(member.init, { kind: ParentKind.MemberInit, value: m });
        if (fnIdIsSome(constructor)) this.popScope();
        this.popRuntimeScope(hasUnit);
        this.popRuntimeScope(isBehindClass);
        this.scopeChangeOf = scopeChangeOf;
        this.associatedDeclaration = associated;
      }
      if (isInitializedProperty) {
        this.flow = saved;
        this.exceptionTarget = saved2;
        this.seenThis = seenThis;
      }
      if (isStatic) this.popScope();
      this.curMember = outerMember;
      this.thisMember = outerThis;
      this.thisProperty = outerThis2;
    }
  }

  hasDecorators(this: Pinned<Binder>, modifiers: Span<ModifierId>): boolean {
    const from = modifiers.start;
    const end = (modifiers.start + modifiers.len) >>> 0;
    return anyFrom(from, end, i => {
      const modifier = modifierIdFrom(i);
      return this.f.modifiers[modifier].kind.kind === ModifierKindTag.Decorator;
    });
  }

  /**
   * `bindContainer`: the decorators and the computed name of a method, an accessor or a
   * constructor are part of it. A new control flow starts before them and continues into the
   * function, and a `this` in them counts as a `this` in the function. `isInExpression` is
   * `IsObjectLiteralOrClassExpressionMethodOrAccessor`, where outer narrowings apply. Returns
   * the state that `leaveFunctionHead` restores.
   */
  enterFunctionHead(this: Pinned<Binder>, isInExpression: boolean): [boolean, FlowId, FlowId] {
    const old = this.seenThis;
    this.seenThis = false;
    const { flow: outerState, exceptionTarget: outerState2 } = this;
    this.flow = this.newFlow({ kind: FlowKind.Start, outer: isInExpression ? outerState : FLOW_ID_NONE, arrow: false });
    this.exceptionTarget = FLOW_ID_NONE;
    return [old, outerState, outerState2];
  }

  /** Ends the head. The function is bound next. */
  leaveFunctionHead(this: Pinned<Binder>, outerState: [boolean, FlowId, FlowId]): void {
    "use inline";
    this.flowAfterName = this.flow;
    const old = this.seenThis;
    this.seenThis = outerState[0];
    this.thisInName = old;
    this.flow = outerState[1];
    this.exceptionTarget = outerState[2];
  }

  tys(this: Pinned<Binder>, list: IdList<TypeNodeId>): void {
    "use inline";
    const range = list.range();
    const all = this.f.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const t = typeNodeIdFrom(all[i]);
      this.ty(t);
    }
  }

  noteInfer(this: Pinned<Binder>, node: TypeNodeId, position: InferPosition): void {
    "use inline";
    if (typeNodeIdIsSome(node)) {
      const kind = this.f.types[node].kind;
      if (kind.kind === TypeNodeKindTag.Infer) {
        const param = kind.value;
        this.b.inferPositions.push([param, position]);
      }
    }
  }

  /** True if `node` is in a `ParenthesizedType` that starts at `floor` or later. */
  isParenthesizedType(this: Pinned<Binder>, node: TypeNodeId, floor: u32): boolean {
    const self = Spans.of(this.f);
    let at = this.f.types[node].pos;
    const next = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(self.text, at);
        if (end === 0 || end <= floor) return null;
        at = end - 1;
        const c = self.text[at];
        if (c === ch("(")) return at;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    const self2 = Spans.of(this.f);
    let at2: usize = this.f.types[node].pos;
    const next2 = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(self2.text, at2);
        if (end === 0 || end <= floor) return null;
        at2 = end - 1;
        const c = self2.text[at2];
        if (c === ch("(")) return at2;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    let found: usize | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      found = item;
      break;
    }
    return found !== null;
  }

  /**
   * A type can't be an expression's `Parent`. An expression inside a type gets the enclosing
   * function, namespace or file as its parent, or the class property, which determines `this` in
   * its type and its initializer (`GetThisContainer`).
   */
  parentOfExpressionInType(this: Pinned<Binder>): Parent {
    let scope: ScopeId = this.scope;
    for (;;) {
      const s = this.b.scopes.room[scope];
      const kind = s.kind;
      switch (kind.kind) {
        case ScopeKindTag.Fn:
          return { kind: ParentKind.FnBody, value: kind.value };
        case ScopeKindTag.Module:
          return { kind: ParentKind.Module, value: kind.value };
        case ScopeKindTag.File:
          return { kind: ParentKind.File };
        case ScopeKindTag.Class:
          if (memberIdIsSome(this.curMember)) return { kind: ParentKind.MemberInit, value: this.curMember };
          break;
      }
      scope = s.parent;
    }
  }

  ty(this: Pinned<Binder>, id: TypeNodeId): void {
    "use noinline";
    const kind = this.f.types[id].kind;
    let hasNoParts: boolean;
    switch (kind.kind) {
      case TypeNodeKindTag.Keyword:
        if (kind.value === Keyword.This) {
          hasNoParts = false;
          break;
        }
        hasNoParts = true;
        break;
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
      case TypeNodeKindTag.UniqueSymbol:
        hasNoParts = true;
        break;
      case TypeNodeKindTag.Ref:
        hasNoParts = kind.args.isEmpty();
        break;
      default:
        hasNoParts = false;
    }
    if (hasNoParts && !this.isUnchecked) {
      this.b.typeScope.room[id] = this.scope;
      this.b.typeByAlias.room[id] = this.byAlias;
      return;
    }
    this.tyWithParts(id);
  }

  tyWithParts(this: Pinned<Binder>, id: TypeNodeId): void {
    "use noinline";
    if (this.isOutOfStack()) return;
    const { byAlias: outerState, scopeChangeOf: outerState2 } = this;
    const counted = this.yields.length;
    // A chain of type operators (`T[][][]..`) doesn't recurse.
    for (;;) {
      const operand = this.tyOrOperand(id);
      if (operand === null) break;
      id = operand;
    }
    this.byAlias = outerState;
    this.scopeChangeOf = outerState2;
    // `forEachYieldExpression`: `IsPartOfTypeNode`
    if (this.yields.length > counted) this.yields.truncate(counted);
  }

  /** Binds `id`. If `id` is a type operator, returns its operand unbound, with `byAlias` and `scopeChangeOf` set for it. */
  tyOrOperand(this: Pinned<Binder>, id: TypeNodeId): TypeNodeId | null {
    this.b.typeScope.room[id] = this.scope;
    if (this.isUnchecked) this.b.uncheckedTypes.push(id);
    // `requiresScopeChangeWorker` doesn't descend into types.
    const scopeChangeOf = this.scopeChangeOf;
    this.scopeChangeOf = FN_ID_NONE;
    const byAlias = this.byAlias;
    this.b.typeByAlias.room[id] = byAlias;
    let holds = byAlias;
    if (holds) {
      switch (this.f.types[id].kind.kind) {
        case TypeNodeKindTag.Ref:
        case TypeNodeKindTag.Union:
        case TypeNodeKindTag.Intersection:
        case TypeNodeKindTag.IndexedAccess:
        case TypeNodeKindTag.Cond:
        case TypeNodeKindTag.Keyof:
        case TypeNodeKindTag.Readonly:
        case TypeNodeKindTag.Unique:
        case TypeNodeKindTag.Array:
        case TypeNodeKindTag.Tuple:
          holds = true;
          break;
        default:
          holds = false;
      }
    }
    this.byAlias = holds;
    const kind = this.f.types[id].kind;
    switch (kind.kind) {
      case TypeNodeKindTag.Keyword:
        if (kind.value === Keyword.This) {
          this.seenThis = true;
          if (this.typeLiteralDepth > 0) this.b.thisInTypeLiteral.insert(id);
          break;
        }
        break;
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
      case TypeNodeKindTag.UniqueSymbol:
        break;
      case TypeNodeKindTag.Ref: {
        const args = kind.args;
        const range = args.range();
        const all = this.f.ids;
        const [from, to] = range;
        const count = to - from;
        for (let i = 0; i < count; i++) {
          const arg = typeNodeIdFrom(all[from + i]);
          this.noteInfer(arg, { kind: InferPositionKind.TypeArgument, first: id, second: i >>> 0 });
        }
        this.tys(args);
        break;
      }
      case TypeNodeKindTag.Heritage: {
        const { expr, args } = kind;
        // The checker reports it (2499, 2500) and doesn't check the expression.
        const parent = this.parentOfExpressionInType();
        const { trueTarget: saved, falseTarget: saved2 } = this;
        this.trueTarget = FLOW_ID_NONE;
        this.falseTarget = FLOW_ID_NONE;
        this.b.exprScope.insert(expr, this.scope);
        this.uncheckedExpr(expr, parent);
        this.trueTarget = saved;
        this.falseTarget = saved2;
        this.tys(args);
        break;
      }
      case TypeNodeKindTag.Typeof: {
        const { args, expr } = kind;
        const parent = this.parentOfExpressionInType();
        const { trueTarget: saved, falseTarget: saved2 } = this;
        this.trueTarget = FLOW_ID_NONE;
        this.falseTarget = FLOW_ID_NONE;
        // The `this` of `typeof this.x` is a name, not the keyword.
        const seenThis = this.seenThis;
        this.b.exprScope.insert(expr, this.scope);
        this.expr(expr, parent);
        this.seenThis = seenThis;
        this.trueTarget = saved;
        this.falseTarget = saved2;
        let at: ExprId = expr;
        for (;;) {
          this.b.typeQueryOperands.push(at);
          const kind = fileInCheckedKind(this.f, at);
          if (kind.kind !== ExprKindTag.Dot) break;
          at = kind.obj;
        }
        this.tys(args);
        break;
      }
      case TypeNodeKindTag.Import: {
        const args = kind.args;
        // `checkImportType` only reads `resolution-mode`.
        // In JavaScript, two copies of a JSDoc type share one.
        const attributes = fileInAttributesOfImportType(this.f, id);
        if (attributes !== null) {
          if (this.b.parentOfExpr(attributes).kind === ParentKind.None) {
            const { trueTarget: saved, falseTarget: saved2 } = this;
            this.trueTarget = FLOW_ID_NONE;
            this.falseTarget = FLOW_ID_NONE;
            this.uncheckedExpr(attributes, { kind: ParentKind.File });
            this.trueTarget = saved;
            this.falseTarget = saved2;
          }
        }
        this.tys(args);
        break;
      }
      case TypeNodeKindTag.Template: {
        const types = kind.types;
        const range = types.range();
        const all = this.f.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const t = typeNodeIdFrom(all[i]);
          this.noteInfer(t, { kind: InferPositionKind.Template });
        }
        this.tys(types);
        break;
      }
      case TypeNodeKindTag.Union: {
        const types = kind.value;
        this.tys(types);
        break;
      }
      case TypeNodeKindTag.Intersection: {
        const types = kind.value;
        this.tys(types);
        break;
      }
      case TypeNodeKindTag.Array:
        return kind.value;
      case TypeNodeKindTag.Keyof:
        return kind.value;
      case TypeNodeKindTag.Readonly:
        return kind.value;
      case TypeNodeKindTag.Unique:
        return kind.value;
      case TypeNodeKindTag.JSDoc:
        return kind.ty;
      case TypeNodeKindTag.Tuple: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        for (let i = from; i < end; i++) {
          const e = tupleElemIdFrom(i);
          const list = this.f.tupleElems;
          const elem = (list !== null ? list.all() : [])[e];
          // A `RestType`, or a `NamedTupleMember` with a `DotDotDotToken`.
          if (elem.hasDots || elem.memberType === TupleMemberType.Rest) this.noteInfer(elem.written, { kind: InferPositionKind.Rest });
          // `T?` and `...T` without a name are separate nodes, which
          // `isResolvedByTypeAlias` doesn't look through.
          this.byAlias = byAlias && (atomIsSome(elem.name) || (!elem.optional && !elem.rest));
          // Whichever of `ty` and `written` contains the other.
          this.ty(elem.memberType === TupleMemberType.Optional ? elem.ty : elem.written);
        }
        break;
      }
      case TypeNodeKindTag.Fn: {
        const func = kind.value;
        const self = this.f.fns[func].params;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = paramIdFrom(i);
          if ((this.f.params[p].flags & FLAGS_REST) !== 0) this.noteInfer(this.f.params[p].ty, { kind: InferPositionKind.Rest });
        }
        this.func(func, { kind: FnOwnerKind.Type, value: id });
        break;
      }
      case TypeNodeKindTag.Object: {
        const members = kind.value;
        const from = members.start;
        const end = (members.start + members.len) >>> 0;
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          const func = this.f.members[m].func;
          if (fnIdIsSome(func)) {
            const self = this.f.fns[func].params;
            const fromStart = self.start;
            const end = (self.start + self.len) >>> 0;
            for (let i2 = fromStart; i2 < end; i2++) {
              const p = paramIdFrom(i2);
              if ((this.f.params[p].flags & FLAGS_REST) !== 0) this.noteInfer(this.f.params[p].ty, { kind: InferPositionKind.Rest });
            }
          }
        }
        this.typeLiteralDepth = (this.typeLiteralDepth + 1) >>> 0;
        this.members(members, { kind: MemberOwnerKind.TypeLiteral, value: id });
        this.typeLiteralDepth = (this.typeLiteralDepth - 1) >>> 0;
        break;
      }
      case TypeNodeKindTag.Cond: {
        const { check_, extends_, yes, no } = kind;
        const kind2 = this.f.types[check_].kind;
        const kind3 = this.f.types[extends_].kind;
        if (kind2.kind === TypeNodeKindTag.Mapped && kind3.kind === TypeNodeKindTag.Mapped) {
          const checked = kind2.value;
          const expected = kind3.value;
          const list = this.f.mapped;
          if (typeNodeIdIsSome((list !== null ? list.all() : [])[checked].ty)) {
            const mapped = this.f.mapped;
            if (
              typeNodeIdIsSome((mapped !== null ? mapped.all() : [])[expected].ty) &&
              !this.isParenthesizedType(check_, this.f.types[id].pos) &&
              !this.isParenthesizedType(extends_, this.f.types[check_].end)
            ) {
              const list = this.f.mapped;
              if (!this.isParenthesizedType((list !== null ? list.all() : [])[expected].ty, this.f.types[extends_].pos)) {
                // A `ParenthesizedType` is neither a `MappedType` nor an `InferType`, and
                // `SkipParentheses` doesn't skip it.
                const mapped = this.f.mapped;
                this.noteInfer((mapped !== null ? mapped.all() : [])[expected].ty, {
                  kind: InferPositionKind.MappedTemplate,
                  value: checked,
                });
              }
            }
          }
        }
        this.conditionalTypeDepth = (this.conditionalTypeDepth + 1) >>> 0;
        this.ty(check_);
        // `Resolve`: the `infer` type parameters can only be referenced in the true branch.
        // Types in the `extends` type are still generic in them (`getOuterTypeParameters`),
        // so their scope encloses it too.
        const scope = this.pushScope({ kind: ScopeKindTag.TypeParams }, SYMBOL_ID_NONE);
        const outer = this.inferScope;
        this.inferScope = scope;
        this.pushScope({ kind: ScopeKindTag.Extends }, SYMBOL_ID_NONE);
        this.ty(extends_);
        this.popScope();
        this.inferScope = outer;
        this.ty(yes);
        this.popScope();
        this.ty(no);
        this.conditionalTypeDepth = (this.conditionalTypeDepth - 1) >>> 0;
        break;
      }
      case TypeNodeKindTag.Infer: {
        const param = kind.value;
        // It belongs to the conditional type whose `extends` type contains it, regardless
        // of other enclosing nodes. Outside of any conditional type, only its constraint
        // can see it (`bindTypeParameter`, `Resolve`).
        const isStray = scopeIdIsNone(this.inferScope);
        const scope = isStray ? this.pushScope({ kind: ScopeKindTag.TypeParams }, SYMBOL_ID_NONE) : this.inferScope;
        const typeParam = this.f.typeParams[param];
        const { name, constraint } = typeParam;
        const symbol = this.bindTypeParameter(param, scope);
        if (typeNodeIdIsSome(constraint)) {
          // `Resolve`, at an `infer`: its constraint can reference it, but not the other
          // `infer` type parameters of the conditional type.
          if (!isStray) {
            const own = this.pushScope({ kind: ScopeKindTag.InferConstraint }, SYMBOL_ID_NONE);
            const locals = this.b.scopes.room[own].locals;
            this.tables.room[locals].insert(name, symbol, this.spareNames);
          }
          this.ty(constraint);
          if (!isStray) this.popScope();
        }
        if (isStray) this.popScope();
        break;
      }
      case TypeNodeKindTag.Mapped: {
        const m = kind.value;
        const list = this.f.mapped;
        const mapped = (list !== null ? list.all() : [])[m];
        this.noteInfer(this.f.typeParams[mapped.param].constraint, { kind: InferPositionKind.MappedKey });
        this.pushScope({ kind: ScopeKindTag.TypeParams }, SYMBOL_ID_NONE);
        this.typeParams(Span.new(mapped.param, 1), FN_ID_NONE);
        if (typeNodeIdIsSome(mapped.nameTy)) this.ty(mapped.nameTy);
        if (typeNodeIdIsSome(mapped.ty)) this.ty(mapped.ty);
        if (!mapped.members.isEmpty()) {
          const wasUnchecked = this.isUnchecked;
          this.isUnchecked = true;
          this.members(mapped.members, { kind: MemberOwnerKind.TypeLiteral, value: id });
          this.isUnchecked = wasUnchecked;
        }
        this.popScope();
        break;
      }
      case TypeNodeKindTag.IndexedAccess: {
        const { obj, index } = kind;
        this.ty(obj);
        this.ty(index);
        break;
      }
      case TypeNodeKindTag.Predicate: {
        const { param, ty } = kind;
        // `this is T`
        if (param === KNOWN_this) this.seenThis = true;
        if (typeNodeIdIsSome(ty)) this.ty(ty);
        break;
      }
    }
    this.byAlias = byAlias;
    this.scopeChangeOf = scopeChangeOf;
    return null;
  }

  exprs(this: Pinned<Binder>, list: IdList<ExprId>, parent: Parent): void {
    const parent2 = packedParentFrom(parent);
    const range = list.range();
    const all = this.f.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) this.exprUnder(exprIdFrom(all[i]), parent2);
  }

  /**
   * `lookupSymbolForPrivateIdentifierDeclaration`: the innermost enclosing class that declares
   * `#name`, static or not. `getContainingClassExcludingClassDecorators`: only a search that
   * starts in a class's decorator skips that class.
   */
  privateName(this: Pinned<Binder>, id: ExprId, name: SemaAtom): void {
    const searched = this.containingClasses.length - bitOf(this.isInClassDecorator);
    let class_: u32 | null = null;
    for (let i = searched - 1; i >= 0; i--) {
      const classId = this.containingClasses.room[i];
      if (this.privateNamesOfClasses.has([classId, name])) {
        class_ = classId;
        break;
      }
    }
    if (class_ !== null) this.b.privateClass.insert(id, class_);
  }

  /**
   * `bind` for `a.b` and `a[b]`: only a narrowable reference gets a flow node. Any other has its
   * declared type.
   */
  accessFlow(this: Pinned<Binder>, id: ExprId): void {
    "use inline";
    if (this.isNarrowableReference(id)) this.b.exprFlow.room[id] = this.flow;
  }

  /** `isJsxIntrinsicTagName` for a tag name that is an identifier. */
  isIntrinsicJsxIdentifier(this: Pinned<Binder>, tag: ExprId): boolean {
    const kind = this.f.exprs[tag].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (isIntrinsicJsxName(this.atoms.bytes(name))) return true;
    }
    return false;
  }

  /**
   * `checkJsxOpeningLikeElementOrOpeningFragment`, `checkJsxElementDeferred`: an intrinsic name is looked up in
   * `JSX.IntrinsicElements`.
   */
  jsxTagName(this: Pinned<Binder>, tag: ExprId, parent: Parent): void {
    if (this.isIntrinsicJsxIdentifier(tag)) {
      this.uncheckedExpr(tag, parent);
      return;
    }
    this.expr(tag, parent);
  }

  /** `expr` for an expression that `checkSourceFile` never reaches. */
  uncheckedExpr(this: Pinned<Binder>, id: ExprId, parent: Parent): void {
    "use inline";
    const wasUnchecked = this.isUnchecked;
    this.isUnchecked = true;
    this.expr(id, parent);
    this.isUnchecked = wasUnchecked;
  }

  /** Binds `id` if it's an `Object.defineProperty` call that declares something, which only a JavaScript file has. */
  bindDefinePropertyCall(this: Pinned<Binder>, id: ExprId): void {
    "use cold";
    if (this.f.exprs[id].kind.kind !== ExprKindTag.Call) return;
    const declarationKind = assignmentDeclarationKind(this.f, id);
    if (declarationKind.kind === JsDeclarationKindTag.ObjectDefinePropertyValue) {
      this.expandoAssignments.push([id, this.scope]);
      return;
    }
    if (declarationKind.kind === JsDeclarationKindTag.ObjectDefinePropertyExports) this.definePropertyExport(id);
  }

  /** The first part of `expr`, which doesn't depend on flow or on the enclosing expression. */
  enterExpr(this: Pinned<Binder>, id: ExprId, parent: Parent): void {
    "use inline";
    this.enterExprOfKind(id, packedParentFrom(parent), fileInCheckedKind(this.f, id));
  }

  enterExprOfKind(this: Pinned<Binder>, id: ExprId, parent: PackedParent, kind: ExprKind): void {
    "use inline";
    this.b.exprParent.room[id] = parent;
    if (this.isUnchecked) this.b.uncheckedExprs.push(id);
    if (kind.kind === ExprKindTag.Dot) {
      const name = kind.name;
      this.notePrivateReference(id);
      // A declaration file's source text isn't available, so the names declared by the
      // enclosing classes decide instead.
      const all = cowDeref_U8s(this.f.text);
      const at = fileInNamePos(this.f, id);
      const first = at < all.length ? all[at] : null;
      if (first === null || first === ch("#")) {
        this.privateName(id, name);
        return;
      }
      return;
    }
    if (kind.kind === ExprKindTag.PrivateIdentifier) {
      const name = kind.value;
      // `getSymbolForPrivateIdentifierExpression`
      this.notePrivateReference(id);
      this.privateName(id, name);
    }
  }

  expr(this: Pinned<Binder>, id: ExprId, parent: Parent): void {
    "use inline";
    this.exprUnder(id, packedParentFrom(parent));
  }

  exprUnder(this: Pinned<Binder>, id: ExprId, parent: PackedParent): void {
    "use noinline";
    const kind = fileInCheckedKind(this.f, id);
    if (this.isUnchecked) {
      this.exprOfKind(id, parent, kind);
      return;
    }
    switch (kind.kind) {
      case ExprKindTag.Missing:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.JsxText:
      case ExprKindTag.NewTarget:
        this.b.exprParent.room[id] = parent;
        return;
      case ExprKindTag.Ident:
        this.b.exprParent.room[id] = parent;
        this.ident(id);
        return;
      case ExprKindTag.This:
      case ExprKindTag.Super:
        this.b.exprParent.room[id] = parent;
        this.thisOrSuper(id, kind);
        return;
      default:
        this.exprOfKind(id, parent, kind);
        return;
    }
  }

  ident(this: Pinned<Binder>, id: ExprId): void {
    "use noinline";
    this.b.exprFlow.room[id] = this.flow;
    const name = this.associatedDeclaration;
    if (patIdIsSome(name)) this.b.identifiersInParameters.push([id, name]);
    this.idents.push([id, this.scope]);
  }

  thisOrSuper(this: Pinned<Binder>, id: ExprId, kind: ExprKind): void {
    "use inline";
    this.seenThis ||= kind.kind === ExprKindTag.This;
    this.b.exprFlow.room[id] = this.flow;
  }

  exprOfKind(this: Pinned<Binder>, id: ExprId, parent: PackedParent, kind: ExprKind): void {
    "use noinline";
    if (this.isOutOfStack()) return;
    this.enterExprOfKind(id, parent, kind);
    const outerIsReached = this.isReached;
    this.isReached = this.flow !== UNREACHABLE;
    const me: Parent = { kind: ParentKind.Expr, value: id };
    // Only `!`, `&&`, `||`, `??` and expressions that leave the value unchanged pass the
    // condition targets on to their operands.
    const { trueTarget: targets, falseTarget: targets2 } = this;
    const passesTargets =
      (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) ||
      (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) ||
      (kind.kind === ExprKindTag.Assign &&
        kind.op !== 255 &&
        ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish));
    if (!passesTargets) {
      this.trueTarget = FLOW_ID_NONE;
      this.falseTarget = FLOW_ID_NONE;
    }
    // `bindChildren`: only the parts of a pattern propagate it. Parentheses, which the HIR
    // doesn't preserve, don't.
    const outerInPattern = this.inAssignmentPattern;
    this.inAssignmentPattern = false;
    const inPattern = outerInPattern && !isParenthesized(this.f, id);
    // `requiresScopeChangeWorker`: `??` and an optional chain determine the result for
    // everything inside them, and `f<T>` counts as a type.
    const scopeChangeOf = this.scopeChangeOf;
    if (fnIdIsSome(scopeChangeOf)) {
      let answer: boolean | null;
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Nullish) {
              answer = this.options.beforeEs2020;
              break matched;
            }
            break;
          case ExprKindTag.Dot:
            if (kind.chain !== Chain.No) {
              answer = this.options.beforeEs2020;
              break matched;
            }
            break;
          case ExprKindTag.Index:
            if ((kind.chain as Chain) !== Chain.No) {
              answer = this.options.beforeEs2020;
              break matched;
            }
            break;
          case ExprKindTag.Call: {
            const c = kind.value;
            if (this.f.calls[c].chain !== Chain.No) {
              answer = this.options.beforeEs2020;
              break matched;
            }
            break;
          }
          case ExprKindTag.Instantiation:
            answer = false;
            break matched;
        }
        answer = null;
      }
      if (answer !== null) {
        this.noteScopeChange(answer);
        this.scopeChangeOf = FN_ID_NONE;
      }
    }
    // `bind`, `KindCallExpression`: a call in an optional chain is a call expression too.
    if (this.f.isJs && kind.kind === ExprKindTag.Call) this.bindDefinePropertyCall(id);
    matched: {
      let e: ExprId;
      let expr: ExprId;
      let ty: TypeNodeId;
      arm2: {
        switch (kind.kind) {
          case ExprKindTag.Missing:
          case ExprKindTag.PrivateIdentifier:
          case ExprKindTag.Null:
          case ExprKindTag.True:
          case ExprKindTag.False:
          case ExprKindTag.Number:
          case ExprKindTag.String:
          case ExprKindTag.BigInt:
          case ExprKindTag.Regex:
          case ExprKindTag.JsxText:
          case ExprKindTag.NewTarget:
            break matched;
          case ExprKindTag.ImportMeta:
            if (this.namesInPlace.some(x => x.path.root.kind === DefineRootKind.ImportMeta)) this.b.exprScope.insert(id, this.scope);
            break matched;
          case ExprKindTag.Ident:
            this.ident(id);
            break matched;
          case ExprKindTag.This:
          case ExprKindTag.Super:
            this.thisOrSuper(id, kind);
            break matched;
          case ExprKindTag.Template:
            this.exprs(kind.exprs, me);
            break matched;
          case ExprKindTag.TaggedTemplate: {
            const c = kind.value;
            const call = this.f.calls[c];
            this.expr(call.callee, me);
            this.tys(fileInListAt(this.f, call.typeArgs));
            this.exprs(call.args, me);
            const next = packedParentFrom(me);
            this.b.exprParent.room[fileInTemplateOf(this.f, c)] = next;
            break matched;
          }
          case ExprKindTag.Array: {
            const items = kind.value;
            this.inAssignmentPattern = inPattern;
            this.exprs(items, me);
            break matched;
          }
          case ExprKindTag.Object: {
            const props = kind.value;
            this.inAssignmentPattern = inPattern;
            this.props(props, id);
            break matched;
          }
          case ExprKindTag.Fn: {
            const func = kind.value;
            this.func(func, { kind: FnOwnerKind.Expr, value: id });
            break matched;
          }
          case ExprKindTag.Class: {
            const class_ = kind.value;
            this.class(class_, { kind: ClassOwnerKind.Expr, value: id });
            break matched;
          }
          case ExprKindTag.Dot: {
            if (kind.chain !== Chain.No) {
              this.accessFlow(id);
              this.optionalChainFlow(id, [targets, targets2]);
              break matched;
            }
            const obj = kind.obj;
            this.accessFlow(id);
            this.expr(obj, me);
            break matched;
          }
          case ExprKindTag.Index: {
            if (kind.chain !== Chain.No) {
              this.accessFlow(id);
              this.optionalChainFlow(id, [targets, targets2]);
              break matched;
            }
            const { obj, index } = kind;
            this.accessFlow(id);
            this.expr(obj, me);
            this.expr(index, me);
            break matched;
          }
          case ExprKindTag.Call: {
            const c = kind.value;
            if ((this.f.calls[c].chain as Chain) !== Chain.No) {
              this.optionalChainFlow(id, [targets, targets2]);
              const kind = fileInCheckedKind(this.f, this.f.calls[c].callee);
              if (kind.kind === ExprKindTag.Dot) {
                const { obj, name } = kind;
                if ((name === push || name === unshift) && this.isNarrowableOperand(obj)) {
                  this.flowMutation({ kind: FlowKind.ArrayMutation, before: this.flow, expr: id });
                }
              }
              break matched;
            }
            const c2 = kind.value;
            // `bindCallExpressionFlow`
            const call = this.f.calls[c2];
            const calleeKind = fileInCheckedKind(this.f, call.callee);
            // The control flow seen by an immediately invoked function includes the evaluation
            // of the arguments.
            if (calleeKind.kind === ExprKindTag.Fn) {
              this.tys(fileInListAt(this.f, call.typeArgs));
              this.exprs(call.args, me);
              this.expr(call.callee, me);
            } else {
              this.expr(call.callee, me);
              if (!listAtIsEmpty(call.typeArgs)) {
                // `resolveCall` neither uses nor checks the type arguments of a `super` call.
                const wasUnchecked = this.isUnchecked;
                this.isUnchecked ||= calleeKind.kind === ExprKindTag.Super;
                this.tys(fileInListAt(this.f, call.typeArgs));
                this.isUnchecked = wasUnchecked;
              }
              this.exprs(call.args, me);
            }
            if (calleeKind.kind === ExprKindTag.Dot) {
              const { obj, name } = calleeKind;
              if ((name === push || name === unshift) && this.isNarrowableOperand(obj)) {
                this.flowMutation({ kind: FlowKind.ArrayMutation, before: this.flow, expr: id });
              }
            }
            // `this` exists from here on.
            if (calleeKind.kind === ExprKindTag.Super) this.flowCall(id);
            break matched;
          }
          case ExprKindTag.New: {
            const c = kind.value;
            const call = this.f.calls[c];
            this.expr(call.callee, me);
            this.tys(fileInListAt(this.f, call.typeArgs));
            this.exprs(call.args, me);
            break matched;
          }
          case ExprKindTag.Unary: {
            const op = kind.op;
            const operand = kind.operand;
            switch (op) {
              case UnOp.Not:
                this.trueTarget = targets2;
                this.falseTarget = targets;
                this.expr(operand, me);
                break;
              case UnOp.PreInc:
              case UnOp.PreDec:
              case UnOp.PostInc:
              case UnOp.PostDec:
                this.expr(operand, me);
                this.assignmentTarget(operand);
                break;
              case UnOp.Delete:
                // `bindDeleteExpressionFlow`: only `delete a.b`; not `delete a[b]`, `delete a`, `delete (a.b)`.
                this.expr(operand, me);
                if (fileInCheckedKind(this.f, operand).kind === ExprKindTag.Dot && !isParenthesized(this.f, operand))
                  this.assignmentTarget(operand);
                break;
              default:
                this.expr(operand, me);
            }
            break matched;
          }
          case ExprKindTag.Binary:
            if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
              this.logical(id, kind.left, kind.right, [targets, targets2], false);
              break matched;
            }
            this.binary(id);
            break matched;
          case ExprKindTag.Assign: {
            if (
              kind.op !== 255 &&
              ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish)
            ) {
              this.logical(id, kind.target, kind.value, [targets, targets2], true);
              break matched;
            }
            if (kind.op === 255) {
              const { target, value } = kind;
              const kind2 = this.f.exprs[target].kind;
              if ((kind2.kind === ExprKindTag.Object || kind2.kind === ExprKindTag.Array) && !isParenthesized(this.f, target)) {
                // `bindDestructuringAssignmentFlow`: a default inside a pattern is evaluated before the
                // pattern it belongs to.
                if (inPattern) {
                  this.expr(value, me);
                  this.inAssignmentPattern = true;
                  this.expr(target, me);
                } else {
                  this.inAssignmentPattern = true;
                  this.expr(target, me);
                  this.inAssignmentPattern = false;
                  this.expr(value, me);
                }
                this.assignmentTarget(target);
                break matched;
              }
            }
            const { target, value } = kind;
            const op = kind.op !== 255 ? (kind.op as BinOp) : null;
            if (op === null) {
              const kind = this.f.exprs[target].kind;
              if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) this.expandoAssignments.push([id, this.scope]);
            }
            this.jsdocType({ kind: JsDocTypeOwnerKind.Assign, value: id });
            this.bindThisPropertyAssignment(id);
            this.expr(target, me);
            this.expr(value, me);
            // `bindModuleExportsAssignment`, `bindExportsOrObjectDefineProperty`: regardless of
            // where it appears, the export belongs to the file.
            if (this.b.commonjsIndicator !== null) {
              const isAlias = expressionIsAlias(this.f, value);
              const variable = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE;
              const declarationKind = assignmentDeclarationKind(this.f, id);
              const declared: [Decl, SymFlags, SymFlags] | null =
                declarationKind.kind === JsDeclarationKindTag.ModuleExports
                  ? [{ kind: DeclKind.ModuleExports, value: id }, SYM_FLAGS_PROPERTY, 0]
                  : declarationKind.kind === JsDeclarationKindTag.ExportsProperty
                    ? [{ kind: DeclKind.ExportsProperty, value: id }, variable, SYM_FLAGS_FUNCTION_SCOPED_VARIABLE_EXCLUDES]
                    : null;
              if (declared !== null) {
                const [decl, flags, excludes] = declared;
                const flags2 = isAlias ? SYM_FLAGS_ALIAS : flags;
                const file = this.b.fileSymbol;
                const exports = this.b.symbols.room[file].exports;
                const symbol = this.declareSymbol(exports, file, decl, flags2, excludes);
                if (decl.kind === DeclKind.ModuleExports) {
                  const ref = new Ref<GrowingSymbol>(this.b.symbols.room[symbol]);
                  Binder.setValueDeclaration(ref);
                  this.b.symbols.room[symbol] = ref.value;
                }
                this.b.exprScope.insert(value, this.scope);
              }
            }
            // As a pattern element's default it isn't an assignment itself. The assignment
            // whose left side is the pattern performs it.
            if (!this.b.isShorthandPropertyAssignment(this.f, id) && this.b.getAssignmentTarget(this.f, id) === null) {
              this.assignmentTarget(target);
              if (op === null) {
                const kind = fileInCheckedKind(this.f, target);
                if (kind.kind === ExprKindTag.Index) {
                  if (this.isNarrowableOperand(kind.obj)) this.flowMutation({ kind: FlowKind.ArrayMutation, before: this.flow, expr: id });
                }
              }
            }
            break matched;
          }
          case ExprKindTag.Cond: {
            const { test, branches } = kind;
            // `bindConditionalExpressionFlow`
            const branches2 = fileInBranches(this.f, branches);
            const { yes, no } = branches2;
            const onTrue = this.branchLabel();
            const onFalse = this.branchLabel();
            const post = this.branchLabel();
            const savedFlow = this.flow;
            const savedEffects = this.hasFlowEffects;
            this.hasFlowEffects = false;
            this.condition(test, me, onTrue, onFalse);
            this.flow = this.finishLabel(onTrue);
            this.expr(yes, me);
            this.addEdge(post, this.flow);
            this.flow = this.finishLabel(onFalse);
            this.expr(no, me);
            this.addEdge(post, this.flow);
            // The branch taken makes no difference afterwards, unless an assignment occurred
            // along the way.
            this.flow = this.hasFlowEffects ? this.finishLabel(post) : savedFlow;
            this.hasFlowEffects ||= savedEffects;
            break matched;
          }
          case ExprKindTag.NonNull:
            if (this.chainOf(id) !== null) {
              // `bindNonNullExpressionFlow`
              this.optionalChainFlow(id, [targets, targets2]);
              break matched;
            }
            e = kind.value;
            break;
          case ExprKindTag.Spread:
            e = kind.value;
            break;
          case ExprKindTag.Await:
            e = kind.value;
            break;
          case ExprKindTag.AsConst:
            e = kind.value;
            break;
          case ExprKindTag.ImportCall: {
            const args = kind.args;
            // `checkImportCallExpression` never checks them.
            const wasUnchecked = this.isUnchecked;
            this.isUnchecked = true;
            this.tys(fileInTypeArgsOfImportCall(this.f, args));
            this.isUnchecked = wasUnchecked;
            this.exprs(args, me);
            break matched;
          }
          case ExprKindTag.Yield: {
            const exprId = kind.value;
            this.yields.push(id);
            if (exprIdIsSome(exprId)) this.expr(exprId, me);
            break matched;
          }
          case ExprKindTag.As: {
            const { expr: expr2, ty: ty2 } = kind;
            if (this.f.isTypeAssertion(id, expr2)) {
              // `TypeAssertion.ForEachChild`: `<T>e` has its type first.
              this.ty(ty2);
              this.expr(expr2, me);
              break matched;
            }
            const { expr: expr3, ty: ty3 } = kind;
            expr = expr3;
            ty = ty3;
            break arm2;
          }
          case ExprKindTag.Satisfies: {
            const { expr: expr2, ty: ty2 } = kind;
            expr = expr2;
            ty = ty2;
            break arm2;
          }
          case ExprKindTag.Instantiation: {
            const { expr, typeArgs } = kind;
            // It's neither a reference nor an assignment target, so nothing looks through it.
            const typeArgs2 = fileInListAt(this.f, typeArgs);
            this.expr(expr, me);
            this.tys(typeArgs2);
            break matched;
          }
          case ExprKindTag.Jsx: {
            const j = kind.value;
            // The JSX factory, and the namespace that contains `JSX`, are resolved from this
            // scope. `markJsxAliasReferenced`
            this.b.exprScope.insert(id, this.scope);
            const list = this.f.jsx;
            const jsx: Jsx = (list !== null ? list.all() : [])[j];
            if (exprIdIsSome(jsx.tag)) this.jsxTagName(jsx.tag, me);
            this.tys(jsx.typeArgs);
            this.props(jsx.attrs, id);
            this.exprs(jsx.children, me);
            if (exprIdIsSome(jsx.closeTag)) this.jsxTagName(jsx.closeTag, me);
            break matched;
          }
        }
        if (kind.kind === ExprKindTag.Spread) this.inAssignmentPattern = inPattern;
        this.expr(e, me);
        break matched;
      }
      this.expr(expr, me);
      this.ty(ty);
    }
    this.trueTarget = targets;
    this.falseTarget = targets2;
    this.inAssignmentPattern = outerInPattern;
    this.scopeChangeOf = scopeChangeOf;
    this.isReached = outerIsReached;
  }

  /** `addLateBoundAssignmentDeclarationToSymbol` */
  addLateBoundAssignmentDeclarationToSymbol(this: Pinned<Binder>, decl: Decl, symbol: SymbolId): void {
    const exports = this.getExports(symbol);
    const name = assignment_declaration;
    const all = this.tables.room[exports].get(name);
    if (all !== null) {
      this.addDeclarationToSymbol(all, decl, 0);
      return;
    }
    const bindAnonymousDeclaration = this.bindAnonymousDeclaration(decl, 0, name);
    this.tables.room[exports].insert(name, bindAnonymousDeclaration, this.spareNames);
  }

  /** `getThisClassAndSymbolTable` */
  getThisClassAndSymbolTable(this: Pinned<Binder>): [SymbolId, TableId] | null {
    let class_: u32;
    let isStatic: boolean;
    if (propIdIsSome(this.thisProperty)) {
      const isStatic2 = this.f.isStatic(this.f.node<PropId>(this.thisProperty, propIdToNode));
      class_ = this.symbolOfEnclosingLiteral(this.thisProperty);
      isStatic = isStatic2;
    } else {
      if (!memberIdIsSome(this.thisMember)) return null;
      const item = this.b.memberOwner.room[this.thisMember];
      if (item.kind !== MemberOwnerKind.Class) return null;
      const c = item.value;
      const member = this.f.members[this.thisMember];
      const isStatic2 = (member.flags & FLAGS_STATIC) !== 0 || member.kind === MemberKind.StaticBlock;
      class_ = this.b.classSymbol.room[c];
      isStatic = isStatic2;
    }
    const table = isStatic ? this.getExports(class_) : this.getMembers(class_);
    return [class_, table];
  }

  /**
   * `node.Symbol()` of the object literal whose member `p` is being bound. A literal without a
   * symbol gets one here, with the members declared so far, which are those up to `p`.
   */
  symbolOfEnclosingLiteral(this: Pinned<Binder>, p: PropId): SymbolId {
    const literal = this.b.propOwner.room[p];
    if (symbolIdIsNone(this.b.exprSymbol.room[literal])) {
      const container = this.bindObjectLiteral(literal);
      const kind = this.f.exprs[literal].kind;
      if (kind.kind === ExprKindTag.Object) {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declared = propIdFrom(i);
          if (!(propIdCmp(declared, p) <= 0)) break;
          this.bindLiteralMember(container, declared);
        }
      }
    }
    return this.b.exprSymbol.room[literal];
  }

  /** `bindThisPropertyAssignment` */
  bindThisPropertyAssignment(this: Pinned<Binder>, e: ExprId): void {
    const decl: Decl = { kind: DeclKind.ThisProperty, value: e };
    if (
      (memberIdIsNone(this.thisMember) && propIdIsNone(this.thisProperty)) ||
      assignmentDeclarationKind(this.f, e).kind !== JsDeclarationKindTag.ThisProperty
    )
      return;
    const kind = this.f.exprs[e].kind;
    if (
      kind.kind === ExprKindTag.Assign &&
      fileInCheckedKind(this.f, kind.target).kind === ExprKindTag.Dot &&
      isPrivateNameAt(this.f, fileInNamePos(this.f, kind.target))
    )
      return;
    const thisClassAndSymbolTable = this.getThisClassAndSymbolTable();
    if (thisClassAndSymbolTable === null) return;
    const [class_, table] = thisClassAndSymbolTable;
    let flags: SymFlags = SYM_FLAGS_PROPERTY | SYM_FLAGS_ASSIGNMENT;
    let isComputedName = IsComputedName.No;
    // `HasDynamicName`. `node.Symbol` ends up as the symbol declared last.
    if (atomIsNone(this.getDeclarationName(decl))) {
      this.addLateBoundAssignmentDeclarationToSymbol(decl, class_);
      flags = SYM_FLAGS_PROPERTY;
      isComputedName = IsComputedName.Yes;
    }
    this.declareSymbolEx(table, class_, decl, flags, 0, IsReplaceableByMethod.Yes, isComputedName);
  }

  /**
   * `bindExportsOrObjectDefineProperty` for the call
   * `Object.defineProperty(exports, key, descriptor)`: the file exports a variable named by the
   * text of `key`.
   */
  definePropertyExport(this: Pinned<Binder>, call: ExprId): void {
    if (this.b.commonjsIndicator === null) return;
    const file = this.b.fileSymbol;
    this.declareSymbol(
      this.b.symbols.room[file].exports,
      file,
      { kind: DeclKind.ExportsProperty, value: call },
      SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
      SYM_FLAGS_FUNCTION_SCOPED_VARIABLE_EXCLUDES,
    );
  }

  /** `getDeclarationName`: the text of the string or numeric literal `key`. */
  literalName(this: Pinned<Binder>, key: ExprId): SemaAtom {
    const kind = this.f.exprs[key].kind;
    if (kind.kind === ExprKindTag.Number) {
      const number = kind.value;
      return this.atoms.intern(numberToString(this.f.numbers[number]).bytes());
    }
    return stringLiteralText(this.f, key);
  }

  /**
   * `IsOptionalChain`: returns the expression before the last link of the optional chain `e`,
   * and whether that link is a `?.` (`IsOptionalChainRoot`).
   * `tryReparseOptionalChain`: `x!` is a link if a link without `?.` follows it, which is
   * visible from its parent. `enterExpr` records the parent.
   */
  chainOf(this: Pinned<Binder>, e: ExprId): [ExprId, boolean] | null {
    const kind = fileInCheckedKind(this.f, e);
    let inner: u32;
    let chain: Chain;
    switch (kind.kind) {
      case ExprKindTag.Dot: {
        const { obj, chain: chain2 } = kind;
        inner = obj;
        chain = chain2;
        break;
      }
      case ExprKindTag.Index: {
        const { obj, chain: chain2 } = kind;
        inner = obj;
        chain = chain2;
        break;
      }
      case ExprKindTag.Call: {
        const c = kind.value;
        inner = this.f.calls[c].callee;
        chain = this.f.calls[c].chain;
        break;
      }
      case ExprKindTag.NonNull: {
        const x = kind.value;
        const parentOfExpr = this.b.parentOfExpr(e);
        if (parentOfExpr.kind !== ParentKind.Expr) return null;
        const parent = parentOfExpr.value;
        const chainOf2 = this.chainOf(parent);
        return chainOf2 !== null && chainOf2[0] === e && chainOf2[1] === false ? [x, false] : null;
      }
      default:
        return null;
    }
    return chain !== Chain.No ? [inner, (chain as Chain) === Chain.Start] : null;
  }

  /** `isTopLevelLogicalExpression`. `enterExpr` records the parents. */
  isTopLevelLogicalExpression(this: Pinned<Binder>, node: ExprId): boolean {
    for (;;) {
      const parentOfExpr = this.b.parentOfExpr(node);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const parent = parentOfExpr.value;
      const kind = this.f.exprs[parent].kind;
      if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not)) break;
      node = parent;
    }
    const parentOfExpr = this.b.parentOfExpr(node);
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      // `isStatementCondition`
      const kind = this.f.stmts[statement].kind;
      let holds: boolean;
      matched: {
        switch (kind.kind) {
          case StmtKindTag.If:
            if (kind.test === node) {
              holds = true;
              break matched;
            }
            break;
          case StmtKindTag.While:
            if (kind.test === node) {
              holds = true;
              break matched;
            }
            break;
          case StmtKindTag.DoWhile:
            if (kind.test === node) {
              holds = true;
              break matched;
            }
            break;
          case StmtKindTag.For:
            if (kind.test === node) {
              holds = true;
              break matched;
            }
            break;
        }
        holds = false;
      }
      return !holds;
    }
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const kind = this.f.exprs[parent].kind;
      if (kind.kind === ExprKindTag.Cond) {
        // `IsLogicalExpression`, so not `a ??= b`.
        return kind.test !== node;
      }
      if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) return false;
      const chainOf = this.chainOf(parent);
      return chainOf === null || chainOf[0] !== node;
    }
    return true;
  }

  /** `bindOptionalChainFlow` */
  optionalChainFlow(this: Pinned<Binder>, id: ExprId, targets: [FlowId, FlowId]): void {
    if (!this.isTopLevelLogicalExpression(id)) {
      this.optionalChain(id, targets[0], targets[1]);
      return;
    }
    const post = this.branchLabel();
    const savedFlow = this.flow;
    this.optionalChain(id, post, post);
    // Whether it short-circuited makes no difference afterwards, unless an assignment occurred
    // inside it or earlier, as far back as the start of the enclosing conditional or logical
    // expression. The flag isn't reset here.
    this.flow = this.hasFlowEffects ? this.finishLabel(post) : savedFlow;
  }

  /** `bindOptionalChain`: `a?.b.c` is bound like `a && a.b.c`, `a?.b?.c` like `a && a.b && a.b.c`. */
  optionalChain(this: Pinned<Binder>, id: ExprId, onTrue: FlowId, onFalse: FlowId): void {
    const me: Parent = { kind: ParentKind.Expr, value: id };
    const chainOf = this.chainOf(id);
    if (chainOf === null) return;
    const [inner, isRoot] = chainOf;
    const preChain = isRoot ? this.branchLabel() : FLOW_ID_NONE;
    // `bindOptionalExpression`
    const innerTrue = isRoot ? preChain : onTrue;
    const { trueTarget: saved, falseTarget: saved2 } = this;
    this.trueTarget = innerTrue;
    this.falseTarget = onFalse;
    this.expr(inner, me);
    this.trueTarget = saved;
    this.falseTarget = saved2;
    if (this.chainOf(inner) === null || isRoot) this.flowConditions(inner, innerTrue, onFalse);
    if (isRoot) this.flow = this.finishLabel(preChain);
    // `bindOptionalChainRest`: only reached if the chain hasn't short-circuited.
    this.trueTarget = FLOW_ID_NONE;
    this.falseTarget = FLOW_ID_NONE;
    const kind = fileInCheckedKind(this.f, id);
    if (kind.kind === ExprKindTag.Index) {
      this.expr(kind.index, me);
    } else if (kind.kind === ExprKindTag.Call) {
      const c = kind.value;
      const call = this.f.calls[c];
      this.tys(fileInListAt(this.f, call.typeArgs));
      this.exprs(call.args, me);
    }
    this.trueTarget = saved;
    this.falseTarget = saved2;
    // `IsOutermostOptionalChain`
    const parentOfExpr = this.b.parentOfExpr(id);
    let isOutermost: boolean;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const chainOf = this.chainOf(parentOfExpr.value);
      isOutermost = chainOf === null || chainOf[1] || chainOf[0] !== id;
    } else {
      isOutermost = true;
    }
    if (isOutermost) this.flowConditions(id, onTrue, onFalse);
  }

  /**
   * `bindBinaryExpressionFlow` for an operator that isn't logical, after the start of
   * `expr(root)`. It iterates over the left spine, like TypeScript's trampoline, so that a long
   * chain (`a + b + c + ..`, the comma chains of minified code) doesn't recurse. Nothing is
   * evaluated on the way down, so the state `expr` saves and restores is the same for every
   * operator on the spine.
   */
  binary(this: Pinned<Binder>, root: ExprId): void {
    let node: ExprId = root;
    for (;;) {
      const kind2 = this.f.exprs[node].kind;
      if (kind2.kind !== ExprKindTag.Binary) break;
      const left = kind2.left;
      const kind = this.f.exprs[left].kind;
      if (!(kind.kind === ExprKindTag.Binary && !(kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
      this.enterExpr(left, { kind: ParentKind.Expr, value: node });
      node = left;
    }
    let isInnermost: boolean = true;
    for (;;) {
      const kind = this.f.exprs[node].kind;
      if (kind.kind !== ExprKindTag.Binary) unreachable();
      const { op, left, right } = kind;
      const me: Parent = { kind: ParentKind.Expr, value: node };
      const old = isInnermost;
      isInnermost = false;
      if (old) this.expr(left, me);
      // Each side of a comma may be a call that asserts something or never returns.
      if (op === BinOp.Comma) this.maybeCallFlow(left);
      this.expr(right, me);
      if (op === BinOp.Comma) this.maybeCallFlow(right);
      const parentOfExpr = this.b.parentOfExpr(node);
      if (parentOfExpr.kind === ParentKind.Expr && node !== root) node = parentOfExpr.value;
      else return;
    }
  }

  /**
   * `bindLogicalLikeExpression`, after the start of `expr(id)`. It iterates over the left spine,
   * so that a long chain (`a || b || c || ..`) doesn't recurse.
   */
  logical(this: Pinned<Binder>, id: ExprId, left: ExprId, right: ExprId, targets: [FlowId, FlowId], isAssignment: boolean): void {
    const topLevel = this.isTopLevelLogicalExpression(id);
    const post = topLevel ? this.branchLabel() : FLOW_ID_NONE;
    let onTrue: u32;
    let onFalse: u32;
    if (topLevel) {
      onTrue = post;
      onFalse = post;
    } else {
      onTrue = targets[0];
      onFalse = targets[1];
    }
    const { flow: savedFlow, hasFlowEffects: savedEffects } = this;
    if (topLevel) this.hasFlowEffects = false;
    // On the way down, do what `expr` and this function do before the left operand, for each
    // logical operator on the spine. Each entry has the operator, its right operand, its
    // targets, the label before its right operand, and the value `scopeChangeOf` had outside
    // it.
    const spine = pinned(new Vec<[u32, u32, [u32, u32], u32, u32]>(96));
    let node: ExprId = id;
    let operands: [ExprId, ExprId] = [left, right];
    let on: [FlowId, FlowId] = [onTrue, onFalse];
    let scopeChangeOf: FnId = this.scopeChangeOf;
    for (;;) {
      const preRight = this.branchLabel();
      spine.push([node, operands[1], on, preRight, scopeChangeOf]);
      const kind = this.f.exprs[node].kind;
      const isAnd =
        (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) ||
        (kind.kind === ExprKindTag.Assign && kind.op !== 255 && (kind.op as BinOp) === BinOp.And);
      on = isAnd ? [preRight, on[1]] : [on[0], preRight];
      // The left operand of `a ??= b` is top level and binds to its own label.
      const kind2 = this.f.exprs[node].kind;
      const kind3 = this.f.exprs[operands[0]].kind;
      if (!(
        kind2.kind === ExprKindTag.Binary &&
        kind3.kind === ExprKindTag.Binary &&
        (kind3.op === BinOp.And || kind3.op === BinOp.Or || kind3.op === BinOp.Nullish)
      )) {
        this.condition(operands[0], { kind: ParentKind.Expr, value: node }, on[0], on[1]);
        break;
      }
      const op = kind3.op;
      const { left, right } = kind3;
      this.enterExpr(operands[0], { kind: ParentKind.Expr, value: node });
      // `requiresScopeChangeWorker`, as in `expr`.
      scopeChangeOf = this.scopeChangeOf;
      if (op === BinOp.Nullish && fnIdIsSome(scopeChangeOf)) {
        this.noteScopeChange(this.options.beforeEs2020);
        this.scopeChangeOf = FN_ID_NONE;
      }
      node = operands[0];
      operands = [left, right];
    }
    // On the way up, bind the right operands, innermost first.
    while (spine.length > 0) {
      const [node, right, on, preRight, scopeChangeOf2] = spine.pop();
      const me: Parent = { kind: ParentKind.Expr, value: node };
      this.flow = this.finishLabel(preRight);
      if (isAssignment && node === id) {
        this.trueTarget = FLOW_ID_NONE;
        this.falseTarget = FLOW_ID_NONE;
        this.expr(right, me);
        this.assignmentTarget(left);
        this.flowConditions(id, on[0], on[1]);
      } else {
        this.condition(right, me, on[0], on[1]);
      }
      this.scopeChangeOf = scopeChangeOf2;
    }
    // `bindBinaryExpressionFlow`: the outcome makes no difference afterwards, unless an
    // assignment occurred along the way.
    if (topLevel) {
      this.flow = this.hasFlowEffects ? this.finishLabel(post) : savedFlow;
      this.hasFlowEffects ||= savedEffects;
    }
  }

  /** `bindAnonymousDeclaration(node, SymbolFlagsObjectLiteral, InternalSymbolNameObject)` */
  bindObjectLiteral(this: Pinned<Binder>, literal: ExprId): SymbolId {
    const decl: Decl = { kind: DeclKind.ObjectLiteral, value: literal };
    const flags = SYM_FLAGS_OBJECT_LITERAL;
    const container = this.bindAnonymousDeclaration(decl, flags, object_literal);
    this.getMembers(container);
    return container;
  }

  /** `bindPropertyOrMethodOrAccessor` for the member `p` of the literal whose symbol is `container`. */
  bindLiteralMember(this: Pinned<Binder>, container: SymbolId, p: PropId): void {
    const flags = flagsOfProperty(this.f.props[p].kind);
    if (flags !== null) {
      const [includes, excludes] = flags;
      const members = this.getMembers(container);
      this.declareSymbol(members, container, { kind: DeclKind.Property, value: p }, includes, excludes);
    }
  }

  props(this: Pinned<Binder>, props: Span<PropId>, owner: ExprId): void {
    // The literal only gets symbols if a name occurs twice or is computed, or if
    // `symbolOfEnclosingLiteral` requests them. Otherwise `PropSource.Literal` serves as each
    // member's symbol.
    let hasComputedName: boolean = false;
    const plainNames = pinned(new Vec<u32>(64));
    const range = props.range();
    const all = this.f.props;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const prop = all[i];
      const key = prop.key;
      switch (key.kind) {
        case PropKeyKind.Name: {
          const name = key.value;
          plainNames.push(name);
          break;
        }
        case PropKeyKind.Private: {
          const name = key.value;
          plainNames.push(name);
          break;
        }
        case PropKeyKind.Computed:
          hasComputedName = true;
          break;
        case PropKeyKind.None:
          break;
      }
    }
    const isNameRepeated =
      plainNames.length > 16 ? pinned(numberRepeated(plainNames.all())).rows.keys.length !== 0 : hasRepeatedName(plainNames.all());
    if (hasComputedName || isNameRepeated) this.bindObjectLiteral(owner);
    const inPattern = this.inAssignmentPattern;
    const isLiteral = this.f.exprs[owner].kind.kind === ExprKindTag.Object;
    const fromStart = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = fromStart; i < end; i++) {
      const p = propIdFrom(i);
      this.b.propOwner.room[p] = owner;
      const container = this.b.exprSymbol.room[owner];
      if (symbolIdIsSome(container)) this.bindLiteralMember(container, p);
      this.jsdocType({ kind: JsDocTypeOwnerKind.Prop, value: p });
      const prop = this.f.props[p];
      this.notePrivateName({ kind: DeclKind.Property, value: p }, prop.key);
      const key = prop.key;
      if (key.kind === PropKeyKind.Computed) {
        const key2 = key.value;
        this.inAssignmentPattern = false;
        const kind = prop.kind;
        const namesAFunction = !(kind === PropKind.Init || kind === PropKind.Spread || kind === PropKind.Shorthand);
        const method = this.f.functionOf(this.f.node<PropId>(p, propIdToNode));
        if (fnIdIsSome(method)) {
          const head = this.enterFunctionHead(true);
          // `thisContainer` is the method.
          const { thisMember: outerThis, thisProperty: outerThis2 } = this;
          this.thisMember = MEMBER_ID_NONE;
          this.thisProperty = p;
          this.pushScope({ kind: ScopeKindTag.FunctionName, value: method }, SYMBOL_ID_NONE);
          this.expr(key2, { kind: ParentKind.MethodKey, value: p });
          this.popScope();
          this.thisMember = outerThis;
          this.thisProperty = outerThis2;
          this.leaveFunctionHead(head);
        } else {
          this.expr(key2, namesAFunction ? { kind: ParentKind.MethodKey, value: p } : { kind: ParentKind.PropKey, value: p });
        }
      }
      if (exprIdIsSome(prop.value)) {
        // `name: value` in an object literal: `bindChildren` propagates the flag only
        // through it, and `requiresScopeChangeWorker` inspects only its name.
        const isAssignment = isLiteral && prop.kind === PropKind.Init;
        this.inAssignmentPattern = inPattern && isAssignment;
        const scopeChangeOf = this.scopeChangeOf;
        if (isAssignment) this.scopeChangeOf = FN_ID_NONE;
        this.expr(prop.value, { kind: ParentKind.Prop, value: p });
        this.scopeChangeOf = scopeChangeOf;
      }
    }
    this.inAssignmentPattern = inPattern;
  }
}

/** What's known so far about a module's `ModuleInstanceState`. */
const enum InstanceStateKind {
  Unknown,
  /** It's being computed further up the stack. */
  InProgress,
  Known,
}
type InstanceState =
  | { readonly kind: InstanceStateKind.Unknown }
  | { readonly kind: InstanceStateKind.InProgress }
  | { readonly kind: InstanceStateKind.Known; readonly value: ModuleInstanceState };

/** The state of one top-level `Binder.moduleInstanceState` query. */
class InstanceStates implements Value {
  constructor(
    /** Indexed by `ModuleId`. */
    readonly byModule: Inline<Pinned<Vec<InstanceState>>>,
    /** The modules whose state this query computed. */
    readonly answered: Inline<Pinned<Vec<ModuleId>>>,
    /** The query reached a module that was `InProgress`. */
    public reachedInProgress: boolean,
    public ranOutOfStack: boolean,
  ) {}
}

const MAX_EDGES_SEARCHED: usize = 16;

const BINDER_LINKS_NOT_CACHED: usize = 32;

const SHORT_CLIMB: usize = 8;
