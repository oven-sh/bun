"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom } from "../../../rust/lists.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, only, pinned, searchBy } from "../../../rust/vec.ts";
import { addressOfElement, subarray } from "dough";
import { type ResolvedBuiltins, ResolvedKind } from "../builtins/resolve.ts";
import { BUILTIN_FLAGS_IS_LAZILY_CREATED, BuiltinKind, Mutability } from "../builtins/table/entries.ts";
import {
  removableHasInitializerRunAt,
  removableIsInitializedAt,
  removableIsMemberInitialized,
  removableIsNameInitialized,
  removableReadsOnlyInitializedNames,
} from "./removable/dead-zone.ts";
import { removableHasValidHeritage } from "./removable/heritage.ts";
import type { RemovableOptions } from "../options.ts";
import { parsedSource, sourceKindLoweringKind } from "../load/sources.ts";
import { SourceKindTag } from "../lower/context.ts";
import { MemberKind as ModulesPlanMemberKind, type ModuleGraph, type ModuleRef, ModuleRefKind } from "../modules/plan.ts";
import { BuiltinId, builtinIdCmp } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId, findName, global, lookupEntry, ownMember, wellKnownSymbol } from "../../codegen/aot-builtin-table.ts";
import {
  GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING,
  GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES,
  isPureGlobalIdentifier,
} from "../../js-parser/defines-table.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Interner, KNOWN_undefined, OfU32, type SemaAtom, __proto__, prototype } from "../../sema/atom.ts";
import { type BindSymbol, type BoundInInArena, DeclKind, type Parent } from "../../sema/bind/index.ts";
import { type Binding, BindingStability, BindingTag, CodeUnitKind, CommonJsVariable } from "../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import { type Constant, ConstantKind, DecisionKind, FoldedValueKind } from "../../sema/fold.ts";
import {
  BinOp,
  type Call,
  type CallId,
  Chain,
  type ClassId,
  type Enum,
  type EnumId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_STATIC,
  FLAGS_TYPE_ONLY,
  FnBodyKind,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type JsxId,
  type MemberId,
  MemberKind as HirMemberKind,
  type ModifierId,
  ModifierKindTag,
  NameKind,
  OfEnumMemberId,
  OfExprId,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  enumIdSome,
  enumMemberIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInParamModifiers,
  fnIdSome,
  memberIdFrom,
  modifierIdFrom,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInIsNameResolvedByTranspiler,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { fileInIsErasedStatement, hasRuntimeMember } from "../../sema/hir/runtime-syntax.ts";
import { ModuleFormat } from "../../sema/module-format.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";
import { sharedSortUnstable } from "../../sema/util.ts";

const OF_CONSTANT_TABLE: Inline<Lasting<Primitive[]>, 6> = [3, 2, 4, 5, 6, 7];

const enum Primitive {
  Unknown,
  Mixed,
  Null,
  Undefined,
  Boolean,
  Number,
  String,
  BigInt,
}

function primitiveOfConstant(constant: Constant): Primitive {
  return OF_CONSTANT_TABLE[constant.kind];
}

function primitiveMerge(self: Primitive, other: Primitive): Primitive {
  "use inline";
  if (self === Primitive.Unknown || other === Primitive.Unknown) return Primitive.Unknown;
  if (self === other) return self;
  return Primitive.Mixed;
}

function primitiveIsOneKind(self: Primitive): boolean {
  "use inline";
  return !(self === Primitive.Unknown || self === Primitive.Mixed);
}

/** `&&`, `||`, `??` or `+`, where both operands can run. */
function primitiveOfOperator(op: BinOp, left: Primitive, right: Primitive): Primitive {
  if (op === BinOp.And || op === BinOp.Or) return primitiveMerge(left, right);
  switch (left) {
    case Primitive.Null:
    case Primitive.Undefined:
      if (op === BinOp.Nullish) return right;
      break;
    case Primitive.Unknown:
      if (op === BinOp.Nullish) return Primitive.Unknown;
      break;
    case Primitive.Mixed:
      if (op === BinOp.Nullish && right === Primitive.Unknown) return Primitive.Unknown;
      break;
  }
  if (op === BinOp.Nullish) return left;
  switch (left) {
    case Primitive.String:
      return Primitive.String;
  }
  if (right === Primitive.String) return Primitive.String;
  switch (left) {
    case Primitive.BigInt:
      return Primitive.BigInt;
  }
  if (right === Primitive.BigInt) return Primitive.BigInt;
  if (primitiveIsOneKind(left) && primitiveIsOneKind(right)) return Primitive.Number;
  return Primitive.Mixed;
}

function isReadWithoutCode(builtin: BuiltinId, isGlobal: boolean): boolean {
  const entry = lookupEntry(builtin);
  const kind = entry.kind;
  if (kind === BuiltinKind.DataProperty) return isGlobal && (entry.flags & BUILTIN_FLAGS_IS_LAZILY_CREATED) !== 0;
  if (kind === BuiltinKind.Accessor || kind === BuiltinKind.NativeBinding) return false;
  return isGlobal || (entry.flags & BUILTIN_FLAGS_IS_LAZILY_CREATED) !== BUILTIN_FLAGS_IS_LAZILY_CREATED;
}

function findPath(names: Lasting<Bytes[]>): BuiltinId | null {
  if (names.length === 0) return null;
  const first = names[0];
  const members = subarray(names, 1);
  const name = findName(first);
  if (name === null) return null;
  const builtinId = global(name);
  if (builtinId === null) return null;
  let sum: BuiltinId | null = builtinId;
  for (const member of members) {
    if (sum === null) break;
    const f = (holder: BuiltinId, name: Bytes): BuiltinId | null => {
      const builtinName = findName(name);
      if (builtinName === null) return null;
      return ownMember(canonicalId(holder), builtinName);
    };
    sum = f(sum, member);
  }
  return sum;
}

function isReadLeftOutByBunRun(member: BuiltinId): boolean {
  if (READS[0] === null) {
    const turn = beginOnce(addressOfElement(READS, 0));
    try {
      if (READS[0] === null) {
        READS[0] = null;
        const reads = pinned(new Vec<BuiltinId>());
        for (const item of GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES) {
          const path = findPath(item);
          if (path === null) continue;
          reads.push(path);
        }
        for (const item of GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING) {
          const path = findPath(item);
          if (path === null) continue;
          reads.push(path);
        }
        sharedSortUnstable<BuiltinId>(reads.all(), builtinIdCmp);
        READS[0] = reads;
      }
    } finally {
      endOnce(turn);
    }
  }
  const reads = READS[0]!;
  return !(searchBy(reads.all(), x => builtinIdCmp(x, member)) instanceof ThrownUsize);
}

const READS: Lasting<(Pinned<Vec<BuiltinId>> | null)[]> = only<Pinned<Vec<BuiltinId>> | null>(null);

function isNameLeftOutByBunRun(name: Bytes): boolean {
  return isPureGlobalIdentifier(name);
}

function isArithmetic(op: BinOp): boolean {
  switch (op) {
    case BinOp.Add:
    case BinOp.Sub:
    case BinOp.Mul:
    case BinOp.Div:
    case BinOp.Rem:
    case BinOp.Pow:
    case BinOp.Shl:
    case BinOp.Shr:
    case BinOp.UShr:
    case BinOp.BitAnd:
    case BinOp.BitOr:
    case BinOp.BitXor:
      return true;
    default:
      return false;
  }
}

function findWrittenName(key: PropKey, nameKind: NameKind): SemaAtom | null {
  "use inline";
  const isWrittenName = nameKind === NameKind.Identifier || nameKind === NameKind.StringLiteral;
  if (key.kind === PropKeyKind.Name) {
    const name = key.value;
    if (isWrittenName) return name;
  }
  return null;
}

export class ClassChecks implements Value {
  constructor(
    public heritage: boolean,
    readonly keys: Inline<Pinned<Vec<MemberId>>>,
  ) {}

  static default(): Pinned<ClassChecks> {
    return new ClassChecks(false, new Vec<u32>(64));
  }

  isEmpty(this: Pinned<ClassChecks>): boolean {
    return !this.heritage && this.keys.length === 0;
  }
}

export class Removable implements Value {
  constructor(
    readonly files: Files,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly atoms: Pinned<Interner>,
    readonly options: RemovableOptions,
    readonly hoistsClasses: boolean,
    readonly modules: [ModuleGraph, FileId] | null,
    readonly memberConstants: Inline<Pinned<HashMap<EnumMemberId, Primitive | null, typeof OfEnumMemberId>>>,
    /** Every member with a lower number has an entry in `memberConstants`. */
    public settledMembers: u32,
    readonly parentsAboveLongChains: Inline<Pinned<HashMap<ExprId, Parent, typeof OfExprId>>>,
    public isValueTaken: boolean,
    public isBelowVoid: boolean,
  ) {}

  static new(files: Files, file: FileId, options: RemovableOptions): Pinned<Removable> | null {
    const source = parsedSource(files, file);
    if (source === null) return null;
    const analysis = filesAnalysis(files, file);
    return Removable.ofFile(files, file, analysis, source.builtins, options);
  }

  static ofFile(
    files: Files,
    file: FileId,
    analysis: Pinned<FileAnalysis>,
    builtins: Pinned<ResolvedBuiltins>,
    options: RemovableOptions,
  ): Pinned<Removable> {
    const source = parsedSource(files, file);
    const kind = source !== null ? sourceKindLoweringKind(source.kind) : null;
    return new Removable(
      files,
      files.hir(file),
      files.bound(file),
      analysis,
      builtins,
      files.atoms,
      options,
      /* hoistsClasses */ kind !== null && kind.kind === SourceKindTag.Program,
      /* modules */ null,
      /* memberConstants */ HashMap.default2(OfEnumMemberId),
      /* settledMembers */ 0,
      /* parentsAboveLongChains */ HashMap.default2(OfExprId),
      /* isValueTaken */ false,
      /* isBelowVoid */ false,
    );
  }

  withModules(this: Pinned<Removable>, modules: ModuleGraph, file: FileId): Pinned<Removable> {
    return new Removable(
      this.files,
      this.hir,
      this.bound,
      this.analysis,
      this.builtins,
      this.atoms,
      this.options,
      this.hoistsClasses,
      [modules, file],
      this.memberConstants.moved(),
      this.settledMembers,
      this.parentsAboveLongChains.moved(),
      this.isValueTaken,
      this.isBelowVoid,
    );
  }

  withValueTaken(this: Pinned<Removable>, isTaken: boolean, ask: () => boolean): boolean {
    "use inline";
    const before = this.isValueTaken;
    this.isValueTaken = isTaken;
    const answer = ask();
    this.isValueTaken = before;
    return answer;
  }

  belowVoid(this: Pinned<Removable>, ask: () => boolean): boolean {
    "use inline";
    const before = this.isBelowVoid;
    this.isBelowVoid = true;
    const answer = ask();
    this.isBelowVoid = before;
    return answer;
  }

  mayRunBefore(this: Pinned<Removable>, modules: ModuleGraph, file: FileId, exporter: FileId): boolean {
    const importer: ModuleRef = { kind: ModuleRefKind.File, value: file };
    const exporter2: ModuleRef = { kind: ModuleRefKind.File, value: exporter };
    if (this.isBelowVoid) return modules.mayRunBeforeOnOneRing(importer, exporter2);
    return modules.mayRunBefore(importer, exporter2);
  }

  storedValue(this: Pinned<Removable>, value: ExprId): boolean {
    "use inline";
    return this.withValueTaken(true, () => this.expression(value));
  }

  statement(this: Pinned<Removable>, statement: StmtId): boolean {
    const hir = this.hir;
    if (this.neverRuns(statement) || fileInIsErasedStatement(hir, statement)) return true;
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Empty:
      case StmtKindTag.Directive:
      case StmtKindTag.Fn:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.ExportAsNamespace:
      case StmtKindTag.Import:
      case StmtKindTag.ExportNamed:
        return true;
      case StmtKindTag.Expr: {
        const expression = kind.value;
        return this.withValueTaken(false, () => this.expression(expression));
      }
      case StmtKindTag.ExportDefault: {
        const expression = kind.value;
        return this.storedValue(expression);
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        return allFrom(from, end, i => this.declaration(varDeclIdFrom(i)));
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        return this.class(class_);
      }
      case StmtKindTag.Enum: {
        const declaration = kind.value;
        return this.enumeration(declaration);
      }
      case StmtKindTag.Module: {
        const namespace = kind.value;
        return !this.bound.makesNamespaceObject(hir, namespace);
      }
      case StmtKindTag.ImportEquals: {
        const alias = kind.value;
        return this.importEquals(alias);
      }
      case StmtKindTag.If: {
        const { test, yes, no } = kind;
        return this.storedValue(test) && this.neverRuns(yes) && this.neverRuns(no);
      }
      case StmtKindTag.Try: {
        const { block, finalizer } = kind;
        return this.enclosedBlock(block) && this.enclosedBlock(finalizer);
      }
      case StmtKindTag.ExportStar:
        return kind.typeOnly;
      default:
        return false;
    }
  }

  declaration(this: Pinned<Removable>, declaration: VarDeclId): boolean {
    const node = this.hir.varDecls[declaration];
    if ((node.flags & FLAGS_AMBIENT) !== 0) return true;
    const kind = node.kind;
    let disposesNothing: boolean;
    switch (kind) {
      case VarKind.Var:
      case VarKind.Let:
      case VarKind.Const:
        disposesNothing = true;
        break;
      case VarKind.Using: {
        const exprId = exprIdSome(node.init);
        const value = exprId !== null ? this.literal(exprId) : null;
        disposesNothing = exprIdIsNone(node.init) || (value !== null && (value === Primitive.Null || value === Primitive.Undefined));
        break;
      }
      default:
        disposesNothing = false;
        break;
    }
    return disposesNothing && this.withValueTaken(true, () => this.pattern(node.pat, node.init) && this.expression(node.init));
  }

  pattern(this: Pinned<Removable>, pattern: PatId, value: ExprId): boolean {
    const hir = this.hir;
    const exprId = exprIdSome(value);
    const literal = exprId !== null ? hir.exprs[fileInSkipTypeAssertions(hir, exprId)].kind : null;
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return true;
      case PatKindTag.Ident:
        return this.bound.dynamicLookupScope({ kind: NodeDataKind.Pat, value: pattern }) === null;
      case PatKindTag.Array: {
        const elements = kind.value;
        let holds: boolean = literal !== null && literal.kind === ExprKindTag.Array;
        if (holds) {
          const from = elements.start;
          const end = (elements.start + elements.len) >>> 0;
          holds = allFrom(from, end, i => {
            const element = patElemIdFrom(i);
            const element2 = hir.patElems[element];
            const kind = hir.pats[element2.pat].kind;
            const bindsAName = kind.kind === PatKindTag.Missing || kind.kind === PatKindTag.Ident;
            return bindsAName && this.expression(element2.default_);
          });
        }
        return holds;
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        if (!(literal !== null && literal.kind === ExprKindTag.Object)) return false;
        const written = literal.value;
        const from = written.start;
        const end = (written.start + written.len) >>> 0;
        if (!allFrom(from, end, i => this.hasPlainKey(propIdFrom(i)))) return false;
        const lastWrittenUnder = pinned(HashMap.default2<SemaAtom, PropId, typeof OfU32>(OfU32));
        const fromStart = written.start;
        const end2 = (written.start + written.len) >>> 0;
        for (let i = fromStart; i < end2; i++) {
          const property = propIdFrom(i);
          const node = hir.props[property];
          const name = findWrittenName(node.key, node.nameKind);
          if (name !== null) lastWrittenUnder.insert(name, property);
        }
        const propertiesFrom = properties.start;
        const end3 = (properties.start + properties.len) >>> 0;
        let found: boolean = true;
        for (let i = propertiesFrom; i < end3; i++) {
          const property = patPropIdFrom(i);
          const property2 = hir.patProps[property];
          const name = findWrittenName(property2.key, property2.nameKind);
          const written: PropId | null = name !== null ? lastWrittenUnder.get(name) : null;
          const read = written !== null ? this.findDataOfProperty(written) : null;
          if (!(!property2.isRest && this.expression(property2.default_) && read !== null && this.pattern(property2.value, read))) {
            found = false;
            break;
          }
        }
        return found;
      }
    }
    unreachable();
  }

  class(this: Pinned<Removable>, class_: ClassId): boolean {
    "use inline";
    return this.findClassChecks(class_)?.isEmpty() === true;
  }

  findClassOfDeclaration(this: Pinned<Removable>, declaration: VarDeclId): ClassId | null {
    const node = this.hir.varDecls[declaration];
    const kind = node.kind;
    const isPlain2 = kind === VarKind.Var || kind === VarKind.Let || kind === VarKind.Const;
    const exprId = exprIdSome(node.init);
    if (exprId === null) return null;
    const kind2 = this.hir.exprs[exprId].kind;
    if (kind2.kind === ExprKindTag.Class) {
      const class_ = kind2.value;
      if (isPlain2 && this.pattern(node.pat, node.init)) return class_;
    }
    return null;
  }

  findClassChecks(this: Pinned<Removable>, class_: ClassId): Pinned<ClassChecks> | null {
    const node = this.hir.classes[class_];
    const checks = ClassChecks.default();
    if ((node.flags & FLAGS_AMBIENT) !== 0) return checks;
    if (
      this.hasDecorator(node.modifiers) ||
      !node.otherExtends.isEmpty() ||
      !this.withValueTaken(removableHasValidHeritage(this, class_), () => this.expression(node.extends_))
    )
      return null;
    checks.heritage = !removableHasValidHeritage(this, class_);
    const from = node.members.start;
    const end = (node.members.start + node.members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      const member2 = this.member(member);
      if (member2 === null) return null;
      if (member2) checks.keys.push(member);
    }
    return checks;
  }

  expression(this: Pinned<Removable>, expression: ExprId): boolean {
    "use inline";
    return this.decidedExpression(expression) ?? this.undecidedExpression(expression);
  }

  decidedExpression(this: Pinned<Removable>, expression: ExprId): boolean | null {
    const decisions = this.analysis.decisions;
    if (exprIdIsNone(expression) || decisions.isDeadExpr(expression)) return true;
    switch (decisions.decision(expression).kind) {
      case DecisionKind.Constant:
      case DecisionKind.Data:
        return true;
      case DecisionKind.GlobalPath:
      case DecisionKind.DeferredData:
        return false;
      case DecisionKind.Unknown:
        break;
    }
    const isConstant = !decisions.readsMember(expression) && this.findConstant(expression) !== null;
    return isConstant ? true : null;
  }

  undecidedExpression(this: Pinned<Removable>, expression: ExprId): boolean {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    let call: CallId;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        return this.identifier(expression);
      case ExprKindTag.Template: {
        const range = kind.exprs.range();
        const all = hir.ids;
        const [from, to] = range;
        return allFrom(from, to, i => {
          const substitution = exprIdFrom(all[i]);
          return this.expression(substitution) && this.primitive(substitution) !== Primitive.Unknown;
        });
      }
      case ExprKindTag.Array: {
        const range = kind.value.range();
        const all = hir.ids;
        const [from, to] = range;
        return allFrom(from, to, i => {
          const item = exprIdFrom(all[i]);
          return this.expression(item) || this.isSpreadOfRemovableLiteral(item);
        });
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        return allFrom(from, end, i => this.property(propIdFrom(i)));
      }
      case ExprKindTag.Class: {
        const class_ = kind.value;
        return this.class(class_);
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        return this.memberRead(expression);
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.Unary:
        return this.unary(kind.op, kind.operand);
      case ExprKindTag.Binary:
        return this.binary(kind.op, kind.left, kind.right);
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        const isRemovable = (branch: ExprId, isYesBranch: boolean): boolean =>
          this.isGuardedFreeName(branch, test, isYesBranch) || this.expression(branch);
        return (
          this.expression(test) &&
          !this.isDecidedByMemberRead(test, [branches2.yes, branches2.no]) &&
          isRemovable(branches2.yes, true) &&
          isRemovable(branches2.no, false)
        );
      }
      case ExprKindTag.As:
        return this.expression(kind.expr);
      case ExprKindTag.Satisfies:
        return this.expression(kind.expr);
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        return this.expression(expr);
      }
      case ExprKindTag.NonNull: {
        const expr = kind.value;
        return this.expression(expr);
      }
      case ExprKindTag.Instantiation:
        return this.expression(kind.expr);
      case ExprKindTag.Jsx: {
        const element = kind.value;
        return this.jsx(element);
      }
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.Super:
      case ExprKindTag.TaggedTemplate:
      case ExprKindTag.Assign:
      case ExprKindTag.Spread:
      case ExprKindTag.Await:
      case ExprKindTag.Yield:
      case ExprKindTag.ImportCall:
      case ExprKindTag.NewTarget:
        return false;
      default:
        return true;
    }
    const isConstruction = hir.exprs[expression].kind.kind === ExprKindTag.New;
    const call2 = hir.calls[call];
    const isMarked = call2.isPure && !this.options.ignoresPureAnnotations;
    if (!(
      (isMarked || (isConstruction && this.constructsWithoutEffects(call2))) &&
      this.analysis.importSiteOfCall(expression) === null &&
      removableReadsOnlyInitializedNames(this, call2.callee)
    ))
      return false;
    const range = call2.args.range();
    const all = hir.ids;
    const [from, to] = range;
    return allFrom(from, to, i => this.expression(exprIdFrom(all[i])));
  }

  isSpreadOfRemovableLiteral(this: Pinned<Removable>, exprId: ExprId): boolean {
    const kind = this.hir.exprs[exprId].kind;
    if (kind.kind !== ExprKindTag.Spread) return false;
    const spread = kind.value;
    const spread2 = fileInSkipTypeAssertions(this.hir, spread);
    return this.hir.exprs[spread2].kind.kind === ExprKindTag.Array && this.expression(spread2);
  }

  constructsWithoutEffects(this: Pinned<Removable>, call: Call): boolean {
    const hir = this.hir;
    const callee = fileInSkipTypeAssertions(hir, call.callee);
    const staticBinding = this.findStaticBinding(callee);
    if (!(staticBinding !== null && staticBinding.kind === BindingTag.Free)) return false;
    const constructor_ = this.builtins.builtinOfExpression(callee);
    if (constructor_ === null) return false;
    const isLeftOut = this.options.minifiesSyntax() && (!this.isValueTaken || !this.options.hasNoBundle);
    const ofExpr = this.builtins.ofExpr(callee);
    const mayBeReplaced = ofExpr !== null && ofExpr.kind === ResolvedKind.Builtin && ofExpr.value.mutability !== Mutability.AlwaysLocked;
    if (mayBeReplaced && !isLeftOut) return false;
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    const leftArgument = left.length > 0 ? left[0] : null;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    if (!(leftArgument !== null && left2.length === 0)) {
      let isEmpty = call.args.isEmpty();
      if (isEmpty) {
        switch (constructor_) {
          case BuiltinId.Map:
          case BuiltinId.Set:
          case BuiltinId.WeakMap:
          case BuiltinId.WeakSet:
          case BuiltinId.Date:
            isEmpty = true;
            break;
          default:
            isEmpty = false;
        }
      }
      return isEmpty;
    }
    const argument = fileInSkipTypeAssertions(hir, leftArgument);
    const literal = this.literal(argument);
    const isNullish =
      (literal !== null && (literal === Primitive.Null || literal === Primitive.Undefined)) ||
      hir.exprs[argument].kind.kind === ExprKindTag.Null;
    const kind = hir.exprs[argument].kind;
    const elements = kind.kind === ExprKindTag.Array ? kind.value : null;
    switch (constructor_) {
      case BuiltinId.Set:
        return isNullish || elements !== null;
      case BuiltinId.Map: {
        if (isNullish) return true;
        let holds: boolean;
        if (elements !== null) {
          const range = elements.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          holds = allFrom(rangeFrom, to, i => {
            const element = exprIdFrom(ids[i]);
            const element2 = fileInSkipTypeAssertions(hir, element);
            return hir.exprs[element2].kind.kind === ExprKindTag.Array;
          });
        } else {
          holds = false;
        }
        return holds;
      }
      case BuiltinId.WeakMap:
      case BuiltinId.WeakSet:
        return isNullish || (elements !== null && elements.isEmpty());
      case BuiltinId.Date:
        switch (this.primitive(argument)) {
          case Primitive.Null:
          case Primitive.Undefined:
          case Primitive.Boolean:
          case Primitive.Number:
          case Primitive.String:
            return true;
          default:
            return false;
        }
        break;
      default:
        return false;
    }
  }

  neverRuns(this: Pinned<Removable>, statement: StmtId): boolean {
    return stmtIdIsNone(statement) || this.analysis.decisions.isDeadStmt(statement);
  }

  enclosedBlock(this: Pinned<Removable>, block: StmtId): boolean {
    const hir = this.hir;
    if (this.neverRuns(block)) return true;
    const kind = hir.stmts[block].kind;
    if (kind.kind !== StmtKindTag.Block) return false;
    const statements = kind.value;
    const range = statements.range();
    const all = hir.ids;
    const [from, to] = range;
    let found: boolean = true;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      let staysInside: boolean;
      if (kind.kind === StmtKindTag.Var) {
        const declarations = kind.value;
        const fromStart = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        staysInside = allFrom(fromStart, end, i2 => hir.varDecls[varDeclIdFrom(i2)].kind !== VarKind.Var);
      } else {
        if (
          kind.kind === StmtKindTag.Empty ||
          kind.kind === StmtKindTag.Expr ||
          kind.kind === StmtKindTag.Class ||
          kind.kind === StmtKindTag.Try
        ) {
          staysInside = true;
        } else {
          staysInside = false;
        }
      }
      if (!(staysInside && this.statement(statement))) {
        found = false;
        break;
      }
    }
    return found;
  }

  enumeration(this: Pinned<Removable>, declaration: EnumId): boolean {
    const hir = this.hir;
    const list = hir.enums;
    const enum_ = (list !== null ? list.all() : [])[declaration];
    const from = enum_.members.start;
    const end = (enum_.members.start + enum_.members.len) >>> 0;
    return allFrom(from, end, i => {
      const member = enumMemberIdFrom(i);
      const list = hir.enumMembers;
      const node = (list !== null ? list.all() : [])[member];
      const isKnown = this.memberConstant(member) !== null && !this.analysis.decisions.readsMember(node.init);
      return exprIdIsNone(node.computedName) && (isKnown || this.storedValue(node.init));
    });
  }

  importEquals(this: Pinned<Removable>, alias: ImportEqualsId): boolean {
    const list = this.hir.importEquals;
    const node = (list !== null ? list.all() : [])[alias];
    if ((node.flags & (FLAGS_TYPE_ONLY | FLAGS_AMBIENT)) !== 0) return true;
    const target = node.target;
    if (target.kind === ImportEqualsTargetKind.Require) return false;
    const names = target.value;
    const entityRootBinding = this.bound.entityRootBinding(alias);
    const isNameOfFile =
      entityRootBinding.kind === BindingTag.Symbol &&
      this.bound.bindingStability(entityRootBinding.value) !== BindingStability.ContainerMember;
    return (node.flags & FLAGS_EXPORT) === 0 || (names.len === 1 && isNameOfFile);
  }

  hasDecorator(this: Pinned<Removable>, modifiers: Span<ModifierId>): boolean {
    const from = modifiers.start;
    const end = (modifiers.start + modifiers.len) >>> 0;
    return anyFrom(from, end, i => {
      const modifier = modifierIdFrom(i);
      return this.hir.modifiers[modifier].kind.kind === ModifierKindTag.Decorator;
    });
  }

  memberKey(this: Pinned<Removable>, member: MemberId): boolean | null {
    const hir = this.hir;
    const node = hir.members[member];
    const isStatic = (node.flags & FLAGS_STATIC) !== 0;
    const nodeKey = node.key;
    let key: ExprId;
    switch (nodeKey.kind) {
      case PropKeyKind.None:
      case PropKeyKind.Private:
        return false;
      case PropKeyKind.Name: {
        const name = nodeKey.value;
        return !isStatic || name !== prototype ? false : null;
      }
      case PropKeyKind.Computed: {
        const nodeKeyKey = nodeKey.value;
        key = fileInSkipTypeAssertions(hir, nodeKeyKey);
        break;
      }
    }
    const literal = this.literal(key);
    if (literal !== null) {
      let mayBePrototype = literal === Primitive.String;
      if (mayBePrototype) {
        const string2 = this.findString(key);
        mayBePrototype = string2 === null || string2 === prototype;
      }
      return !isStatic || !mayBePrototype ? false : null;
    }
    const kind = hir.exprs[key].kind;
    const isReference = kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot;
    if (!isReference || !this.storedValue(key)) return null;
    const ofPureExpr = this.builtins.ofPureExpr(key);
    if (ofPureExpr !== null && ofPureExpr.kind === ResolvedKind.Builtin) {
      const path = ofPureExpr.value;
      if (path.mutability === Mutability.AlwaysLocked && wellKnownSymbol(path.id) !== null) return false;
    }
    return !isStatic ? true : null;
  }

  member(this: Pinned<Removable>, member: MemberId): boolean | null {
    const hir = this.hir;
    if (!hasRuntimeMember(hir, member)) return false;
    const node = hir.members[member];
    const convertsKey = this.memberKey(member);
    if (convertsKey === null) return null;
    if (this.hasDecorator(node.modifiers) || (node.flags & FLAGS_ACCESSOR) !== 0) return null;
    const kind = node.kind;
    let isRemovable: boolean;
    switch (kind) {
      case HirMemberKind.Property:
        isRemovable = (node.flags & FLAGS_STATIC) === 0 || this.storedValue(node.init);
        break;
      case HirMemberKind.StaticBlock: {
        const fnId = fnIdSome(node.func);
        const fnBody = fnId !== null ? hir.fns[fnId].body : null;
        if (fnBody !== null && fnBody.kind === FnBodyKind.Block) {
          const statements = fnBody.value;
          const range = statements.range();
          const all = hir.ids;
          const [from, to] = range;
          isRemovable = allFrom(from, to, i => this.statement(stmtIdFrom(all[i])));
        } else {
          isRemovable = false;
        }
        break;
      }
      case HirMemberKind.CallSignature:
      case HirMemberKind.ConstructSignature:
      case HirMemberKind.IndexSignature:
        isRemovable = true;
        break;
      default: {
        const self = hir.fns[node.func].params;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        isRemovable = allFrom(from, end, i => !this.hasDecorator(fileInParamModifiers(hir, paramIdFrom(i))));
      }
    }
    return isRemovable ? convertsKey : null;
  }

  property(this: Pinned<Removable>, property2: PropId): boolean {
    const node = this.hir.props[property2];
    const key = node.key;
    const hasPlainKey =
      key.kind === PropKeyKind.None ||
      key.kind === PropKeyKind.Name ||
      key.kind === PropKeyKind.Private ||
      this.literal(key.value) !== null;
    const copiesNothing = node.kind !== PropKind.Spread;
    return hasPlainKey && copiesNothing && this.expression(node.value);
  }

  hasPlainKey(this: Pinned<Removable>, property: PropId): boolean {
    const node = this.hir.props[property];
    const name = findWrittenName(node.key, node.nameKind);
    return node.kind !== PropKind.Spread && name !== null && name !== __proto__;
  }

  findDataOfProperty(this: Pinned<Removable>, property: PropId): ExprId | null {
    "use inline";
    const node = this.hir.props[property];
    switch (node.kind) {
      case PropKind.Init:
      case PropKind.Shorthand:
      case PropKind.Method:
        return node.value;
      default:
        return null;
    }
  }

  jsx(this: Pinned<Removable>, element: JsxId): boolean {
    const hir = this.hir;
    const list = hir.jsx;
    const node = (list !== null ? list.all() : [])[element];
    if (!(!this.options.ignoresPureAnnotations && !this.options.jsxHasSideEffects && this.expression(node.tag))) return false;
    const from = node.attrs.start;
    const end = (node.attrs.start + node.attrs.len) >>> 0;
    if (!allFrom(from, end, i => this.property(propIdFrom(i)))) return false;
    const range = node.children.range();
    const all = hir.ids;
    const [pairFrom, to] = range;
    return allFrom(pairFrom, to, i => this.expression(exprIdFrom(all[i])));
  }

  unary(this: Pinned<Removable>, op: UnOp, operand: ExprId): boolean {
    switch (op) {
      case UnOp.Void:
        return this.belowVoid(() => this.withValueTaken(false, () => this.expression(operand)));
      case UnOp.Not:
        return this.expression(operand);
      case UnOp.Typeof: {
        const name = fileInSkipTypeAssertions(this.hir, operand);
        if (this.findStaticBinding(name) !== null) return removableIsNameInitialized(this, name);
        return this.expression(operand);
      }
      case UnOp.Plus:
      case UnOp.Minus:
        return this.hasFoldedSign(operand);
      default:
        return false;
    }
  }

  binary(this: Pinned<Removable>, op: BinOp, left: ExprId, right: ExprId): boolean {
    "use inline";
    return this.withValueTaken(this.isValueTaken, () => this.binaryChain(op, left, right));
  }

  /** A chain of operators nests on the left, as deep as it is long. */
  binaryChain(this: Pinned<Removable>, op: BinOp, left: ExprId, right: ExprId): boolean {
    const outer = pinned(new Vec<[BinOp, u32, u32, boolean]>(64));
    for (;;) {
      if (!this.convertsNothing(op, left, right)) return false;
      outer.push([op, left, right, this.isValueTaken]);
      if (op === BinOp.Comma) this.isValueTaken = false;
      const isRemovable = this.decidedExpression(left);
      if (isRemovable !== null) {
        if (!isRemovable) return false;
        break;
      }
      const kind = this.hir.exprs[left].kind;
      if (kind.kind === ExprKindTag.Binary) {
        const { op: innerOp, left: innerLeft, right: innerRight } = kind;
        op = innerOp;
        left = innerLeft;
        right = innerRight;
      } else {
        if (!this.undecidedExpression(left)) return false;
        break;
      }
    }
    const all = outer.all();
    let found: boolean = true;
    for (let i = all.length - 1; i >= 0; i--) {
      const [op, left, right, isTaken] = all[i];
      this.isValueTaken = isTaken;
      const isGuarded = (op === BinOp.Or || op === BinOp.And) && this.isGuardedFreeName(right, left, (op as BinOp) === BinOp.And);
      if (!(!this.isDecidedByMemberRead(left, [right]) && (isGuarded || this.expression(right)))) {
        found = false;
        break;
      }
    }
    return found;
  }

  convertsNothing(this: Pinned<Removable>, op: BinOp, left: ExprId, right: ExprId): boolean {
    switch (op) {
      case BinOp.EqEqEq:
      case BinOp.NotEqEq:
      case BinOp.Comma:
      case BinOp.Nullish:
      case BinOp.Or:
      case BinOp.And:
        return true;
      case BinOp.EqEq:
      case BinOp.NotEq: {
        const kind = this.primitive(left);
        return primitiveIsOneKind(kind) && kind === this.primitive(right);
      }
      case BinOp.Lt:
      case BinOp.Le:
      case BinOp.Gt:
      case BinOp.Ge: {
        const kind = this.primitive(left);
        return (kind === Primitive.String || kind === Primitive.Number || kind === Primitive.BigInt) && kind === this.primitive(right);
      }
      default:
        return false;
    }
  }

  isDecidedByMemberRead(this: Pinned<Removable>, test: ExprId, arms: Lasting<ExprId[]>): boolean {
    const decisions = this.analysis.decisions;
    return decisions.readsMember(test) && arms.some(x => decisions.isDeadExpr(x));
  }

  identifier(this: Pinned<Removable>, identifier: ExprId): boolean {
    if (!this.bound.isEvaluatedIdent(identifier)) return true;
    const staticBinding = this.findStaticBinding(identifier);
    if (staticBinding !== null && staticBinding.kind === BindingTag.Symbol) {
      const symbol = staticBinding.value;
      if (this.bound.bindingStability(symbol) === BindingStability.ContainerMember) return this.inlinedMember(identifier) !== null;
      return removableIsInitializedAt(this, identifier, symbol);
    }
    if (staticBinding !== null && staticBinding.kind === BindingTag.Arguments) {
      const unit = staticBinding.value;
      if (unit.kind === CodeUnitKind.Function) return true;
      return false;
    }
    if (staticBinding !== null && staticBinding.kind === BindingTag.CommonJs) {
      const variable = staticBinding.value;
      if (variable === CommonJsVariable.Module || variable === CommonJsVariable.Exports)
        return this.analysis.moduleFormat === ModuleFormat.CommonJs;
      return false;
    }
    if (staticBinding !== null && staticBinding.kind === BindingTag.Free) return this.isBuiltinRead(identifier);
    return false;
  }

  findStaticBinding(this: Pinned<Removable>, name: ExprId): Binding | null {
    const kind = this.hir.exprs[name].kind;
    const isStatic =
      kind.kind === ExprKindTag.Ident &&
      this.bound.isEvaluatedIdent(name) &&
      this.bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) === null;
    return isStatic ? this.bound.binding(name) : null;
  }

  findFreeName(this: Pinned<Removable>, expression: ExprId): SemaAtom | null {
    const name = fileInSkipTypeAssertions(this.hir, expression);
    const kind = this.hir.exprs[name].kind;
    if (kind.kind !== ExprKindTag.Ident) return null;
    const text = kind.value;
    const staticBinding = this.findStaticBinding(name);
    return staticBinding !== null && staticBinding.kind === BindingTag.Free ? text : null;
  }

  findLink(this: Pinned<Removable>, expression: ExprId): [ExprId, SemaAtom] | null {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return null;
    const chain = kind.chain;
    const key = fileInMemberKey(hir, expression);
    if (key === null) return null;
    if (key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (chain === Chain.No) return [fileInSkipTypeAssertions(hir, object), name];
    }
    return null;
  }

  memberRead(this: Pinned<Removable>, expression: ExprId): boolean {
    const link = this.findLink(expression);
    if (link === null) return false;
    const object = link[0];
    if (this.hir.exprs[object].kind.kind === ExprKindTag.ImportMeta) {
      const property = this.builtins.builtinOfExpression(expression);
      return !(property !== null && (property === BuiltinId.ImportMetaMain || property === BuiltinId.ImportMetaHot));
    }
    const staticBinding = this.findStaticBinding(object);
    let isExportOfNamespace: boolean;
    if (staticBinding !== null && staticBinding.kind === BindingTag.Symbol) {
      const symbol = staticBinding.value;
      const decls = this.bound.symbol(symbol).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportNamespace) {
        const import_ = item.value;
        const object2 = this.builtins.ofSymbol(symbol);
        const isGlobal = object2 !== null && lookupEntry(object2.id).holder === BuiltinId.GlobalThis;
        isExportOfNamespace = !this.hir.imports[import_].isDeferred && !isGlobal;
      } else {
        isExportOfNamespace = false;
      }
    } else {
      isExportOfNamespace = false;
    }
    return (
      ((isExportOfNamespace || this.isBoundToBinding(expression, object)) && removableIsMemberInitialized(this, expression)) ||
      this.inlinedMember(expression) !== null ||
      this.isBuiltinRead(expression)
    );
  }

  isBoundToBinding(this: Pinned<Removable>, member: ExprId, object: ExprId): boolean {
    const staticBinding = this.findStaticBinding(object);
    if (!(staticBinding !== null && staticBinding.kind === BindingTag.Symbol)) return false;
    const symbol = staticBinding.value;
    // `lib.f; var lib = require("./x.mjs");` reads a member of undefined.
    const holds =
      removableHasInitializerRunAt(this, object, symbol) &&
      this.modules !== null &&
      isSomeAnd(this.modules[0].member(this.modules[1], member), member2 => member2.kind === ModulesPlanMemberKind.Binding);
    return holds;
  }

  isBuiltinRead(this: Pinned<Removable>, expression: ExprId): boolean {
    const steps = this.builtins.globalPath(this.hir, this.bound, expression);
    if (steps === null) return false;
    if (steps.length === 0) return false;
    const global = steps.room[steps.length - 1];
    const members = subarray(steps.room, 0, steps.length - 1);
    const isLocked = steps.all().every(x => x.mutability === Mutability.AlwaysLocked);
    const isUnused = !this.isValueTaken;
    let isLeftOut: boolean = false;
    const isNameLeftOut = (): boolean => {
      const name = this.findFreeName(expression);
      return (isUnused || !this.options.hasNoBundle) && name !== null && isNameLeftOutByBunRun(this.atoms.bytes(name));
    };
    let holds: boolean = isLocked || (members.length === 0 && isNameLeftOut());
    if (holds) {
      let found: boolean = true;
      for (const member of members) {
        const more = isUnused && isReadLeftOutByBunRun(member.id);
        isLeftOut ||= more;
        if (!(isReadWithoutCode(member.id, false) && (isLeftOut || !lookupEntry(member.id).isAddedAtFirstRead))) {
          found = false;
          break;
        }
      }
      holds = found;
    }
    return holds && isReadWithoutCode(global.id, true);
  }

  isGuardedFreeName(this: Pinned<Removable>, value: ExprId, guard: ExprId, isYesBranch: boolean): boolean {
    const hir = this.hir;
    const name = this.findFreeName(value);
    if (name === null) return false;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, guard)].kind;
    if (kind.kind !== ExprKindTag.Binary) return false;
    const { op, left, right } = kind;
    const text2 = this.findString(left);
    let tested: u32;
    let text: u32;
    let isFlipped: boolean;
    if (text2 !== null) {
      tested = right;
      text = text2;
      isFlipped = true;
    } else {
      const text2 = this.findString(right);
      if (text2 !== null) {
        tested = left;
        text = text2;
        isFlipped = false;
      } else {
        return false;
      }
    }
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, tested)].kind;
    if (!(kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof)) return false;
    if (this.findFreeName(kind2.operand) !== name) return false;
    const isUndefined = text === KNOWN_undefined;
    const isBeforeUndefined = isText(this.atoms.bytes(text), "u");
    switch (op) {
      case BinOp.EqEqEq:
      case BinOp.EqEq:
        return isUndefined !== isYesBranch;
      case BinOp.NotEqEq:
      case BinOp.NotEq:
        return isUndefined === isYesBranch;
      case BinOp.Lt:
      case BinOp.Le:
        return isBeforeUndefined && isYesBranch !== isFlipped;
      case BinOp.Gt:
      case BinOp.Ge:
        return isBeforeUndefined && isYesBranch === isFlipped;
      default:
        return false;
    }
  }

  findString(this: Pinned<Removable>, expression: ExprId): SemaAtom | null {
    const constant = this.findConstant(fileInSkipTypeAssertions(this.hir, expression));
    if (constant !== null && constant.kind === ConstantKind.String) return constant.value;
    return null;
  }

  findConstant(this: Pinned<Removable>, expression: ExprId): Constant | null {
    const constant = this.analysis.decisions.constant(this.hir, expression);
    switch (constant.kind) {
      case FoldedValueKind.Constant: {
        const constant2 = constant.value;
        return constant2;
      }
      case FoldedValueKind.ConstantOutsideDeadZone: {
        const constant2 = constant.value;
        return removableReadsOnlyInitializedNames(this, expression) ? constant2 : null;
      }
      case FoldedValueKind.Unknown:
        return null;
    }
  }

  literal(this: Pinned<Removable>, expression: ExprId): Primitive | null {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const constant = this.findConstant(expression2);
    if (constant !== null) return primitiveOfConstant(constant);
    const staticBinding = this.findStaticBinding(expression2);
    if (staticBinding !== null && staticBinding.kind === BindingTag.Free) {
      const builtinOfExpression = this.builtins.builtinOfExpression(expression2);
      if (builtinOfExpression === null) return null;
      if (builtinOfExpression === BuiltinId.Undefined) return Primitive.Undefined;
      if (builtinOfExpression === BuiltinId.NaN || builtinOfExpression === BuiltinId.Infinity) return Primitive.Number;
      return null;
    }
    const kind = this.hir.exprs[expression2].kind;
    if (kind.kind === ExprKindTag.Unary) {
      const { op, operand } = kind;
      if (op === UnOp.Plus || op === UnOp.Minus) return this.hasFoldedSign(operand) ? Primitive.Number : null;
    }
    return this.inlinedMember(expression2);
  }

  hasFoldedSign(this: Pinned<Removable>, operand: ExprId): boolean {
    "use inline";
    const literal = this.literal(operand);
    if (
      literal !== null &&
      (literal === Primitive.Null ||
        literal === Primitive.Undefined ||
        literal === Primitive.Boolean ||
        literal === Primitive.Number ||
        literal === Primitive.String)
    )
      return true;
    return false;
  }

  inlinedMember(this: Pinned<Removable>, reference: ExprId): Primitive | null {
    const hir = this.hir;
    const member = this.findEnumMember(reference);
    if (member === null) return null;
    const position = hir.exprs[reference].pos;
    const list = hir.enumMembers;
    let isVisitedBefore: boolean = (list !== null ? list.all() : [])[member].loc.end <= position;
    if (!isVisitedBefore) {
      const list = hir.enums;
      const all: Lasting<Enum[]> = list !== null ? list.all() : [];
      isVisitedBefore = all.every(x => {
        const writtenAt = hir.stmts[x.stmt].loc;
        return !(position >= writtenAt.pos && position < writtenAt.end);
      });
    }
    const primitive = isVisitedBefore ? this.memberConstant(member) : undefined;
    return primitive !== undefined ? primitive : null;
  }

  findEnumMember(this: Pinned<Removable>, reference: ExprId): EnumMemberId | null {
    const { hir, bound } = this;
    const symbolOf2 = (name: ExprId): BindSymbol | null => {
      const staticBinding = this.findStaticBinding(name);
      if (staticBinding !== null && staticBinding.kind === BindingTag.Symbol) {
        const symbol = staticBinding.value;
        return bound.symbol(symbol);
      }
      return null;
    };
    const link = this.findLink(reference);
    if (link === null) {
      const symbolOf22 = symbolOf2(reference);
      if (symbolOf22 === null) return null;
      const item = symbolOf22.decls.length === 1 ? symbolOf22.decls[0] : null;
      if (symbolOf22.decls.length === 1 && item !== null && item.kind === DeclKind.EnumMember) return item.value;
      return null;
    }
    const [object, name] = link;
    if (!fileInIsNameResolvedByTranspiler(hir, reference, this.atoms.bytes(name))) return null;
    let enumMemberId: EnumMemberId | null = null;
    const symbolOf22 = symbolOf2(object);
    if (symbolOf22 === null) return null;
    for (const declaration of symbolOf22.decls) {
      if (declaration.kind !== DeclKind.Enum) return null;
      const declaration2 = declaration.value;
      const list = hir.enums;
      const self = (list !== null ? list.all() : [])[declaration2].members;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      const vec: Pinned<Vec<EnumMemberId>> = new Vec<u32>();
      vec.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) vec.push(enumMemberIdFrom(i));
      let members = vec.all();
      if (enumMemberId !== null) {
        enumMemberId = enumMemberId;
      } else {
        let found2: u32 | null = null;
        for (;;) {
          const left = members;
          if (left.length === 0) break;
          members = subarray(left, 1);
          const item = left[0];
          const list = hir.enumMembers;
          if ((list !== null ? list.all() : [])[item].name === name) {
            found2 = item;
            break;
          }
        }
        enumMemberId = found2;
      }
    }
    return enumMemberId;
  }

  memberConstant(this: Pinned<Removable>, member: EnumMemberId): Primitive | null {
    const finish = this.memberConstants.lookUp(member);
    if (finish !== undefined) {
      const constant = finish;
      return constant;
    }
    // An initializer names members that are written in front of it, which have lower numbers. They are settled from
    // the first on, so a question about one member never stands inside a question about another, however long the chain.
    const from = this.settledMembers;
    const end = member + 1;
    for (let earlier = from; earlier < end; earlier++) {
      if (!this.memberConstants.has(earlier)) {
        this.memberConstants.insert_2(earlier, null);
        const constant = this.computeMemberConstant(earlier);
        this.memberConstants.insert_2(earlier, constant);
      }
      const settled = Math.max(this.settledMembers, (earlier + 1) >>> 0);
      this.settledMembers = settled;
    }
    return this.memberConstants.rows.values.room[this.memberConstants.find(member)!];
  }

  computeMemberConstant(this: Pinned<Removable>, member: EnumMemberId): Primitive | null {
    const hir = this.hir;
    const list = this.bound.enumMemberOwner;
    const declaration = enumIdSome((list !== null ? list.all() : [])[member]);
    if (declaration === null) return null;
    const enums = hir.enums;
    const first = (enums !== null ? enums.all() : [])[declaration].members.start;
    let countedFrom: EnumMemberId = member;
    let constant: Primitive | null;
    for (;;) {
      const id = countedFrom;
      const list = hir.enumMembers;
      const node = (list !== null ? list.all() : [])[id];
      if (exprIdIsSome(node.computedName)) {
        constant = null;
        break;
      }
      const initializer = exprIdSome(node.init);
      if (initializer !== null) {
        constant = this.enumConstant(initializer);
        break;
      }
      if (countedFrom === first) {
        constant = Primitive.Number;
        break;
      }
      countedFrom = (countedFrom - 1) >>> 0;
      const before = this.memberConstants.lookUp(countedFrom);
      if (before !== undefined) {
        constant = before;
        break;
      }
    }
    if (countedFrom === member) return constant;
    const counted = constant !== null && constant === Primitive.Number ? constant : null;
    const from = (countedFrom + 1) >>> 0;
    const kept = this.memberConstants;
    for (let i = from; i < member; i++) kept.insert_2(i, counted);
    return counted;
  }

  enumConstant(this: Pinned<Removable>, initializer: ExprId): Primitive | null {
    const hir = this.hir;
    const isNumber = (operand: ExprId): boolean => this.enumConstant(operand) === Primitive.Number;
    let operand: ExprId = fileInSkipTypeAssertions(hir, initializer);
    for (;;) {
      const literal = this.literal(operand);
      if (literal !== null) {
        const isInitializer = operand === fileInSkipTypeAssertions(hir, initializer);
        const isConstant = literal === Primitive.Number || (literal === Primitive.String && isInitializer);
        return isConstant ? literal : null;
      }
      const kind = hir.exprs[operand].kind;
      let innermost: ExprId;
      if (kind.kind === ExprKindTag.Unary && (kind.op === UnOp.Plus || kind.op === UnOp.Minus || kind.op === UnOp.BitNot)) {
        innermost = kind.operand;
      } else {
        if (kind.kind === ExprKindTag.Binary && isArithmetic(kind.op) && isNumber(kind.right)) innermost = kind.left;
        else return null;
      }
      operand = fileInSkipTypeAssertions(hir, innermost);
    }
  }

  primitiveOfEither(this: Pinned<Removable>, first: ExprId, second: ExprId): Primitive {
    const decisions = this.analysis.decisions;
    const isDeadExpr = decisions.isDeadExpr(first);
    const decisionsIsDeadExpr = decisions.isDeadExpr(second);
    if (isDeadExpr) return this.primitive(second);
    if (!isDeadExpr && decisionsIsDeadExpr) return this.primitive(first);
    return primitiveMerge(this.primitive(first), this.primitive(second));
  }

  primitive(this: Pinned<Removable>, expression: ExprId): Primitive {
    const hir = this.hir;
    const decisions = this.analysis.decisions;
    const outer = pinned(new Vec<[BinOp, u32]>(64));
    let innermost: Primitive;
    outer2: for (;;) {
      expression = fileInSkipTypeAssertions(hir, expression);
      const literal = this.literal(expression);
      if (literal !== null) {
        innermost = literal;
        break;
      }
      const kind = hir.exprs[expression].kind;
      if (kind.kind !== ExprKindTag.Binary) {
        innermost = this.primitiveOfOperand(expression);
        break;
      }
      const { op, left, right } = kind;
      switch (op) {
        case BinOp.Comma:
          expression = right;
          continue;
        case BinOp.And:
        case BinOp.Or:
          if (decisions.isDeadExpr(left)) {
            expression = right;
            continue;
          }
          if (decisions.isDeadExpr(right)) {
            expression = left;
            continue;
          }
          break;
        case BinOp.Nullish:
          if (decisions.isDeadExpr(right)) {
            expression = left;
            continue;
          }
          break;
        case BinOp.Add:
          break;
        case BinOp.EqEqEq:
        case BinOp.NotEqEq:
        case BinOp.EqEq:
        case BinOp.NotEq:
        case BinOp.Lt:
        case BinOp.Le:
        case BinOp.Gt:
        case BinOp.Ge:
        case BinOp.In:
        case BinOp.Instanceof:
          innermost = Primitive.Boolean;
          break outer2;
        default:
          innermost = Primitive.Mixed;
          break outer2;
      }
      outer.push([op, right]);
      expression = left;
    }
    const all = outer.all();
    let left = innermost;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      left = primitiveOfOperator(item[0], left, this.primitive(item[1]));
    }
    return left;
  }

  primitiveOfOperand(this: Pinned<Removable>, expression: ExprId): Primitive {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Null:
        return Primitive.Null;
      case ExprKindTag.True:
      case ExprKindTag.False:
        return Primitive.Boolean;
      case ExprKindTag.Number:
        return Primitive.Number;
      case ExprKindTag.BigInt:
        return Primitive.BigInt;
      case ExprKindTag.String:
      case ExprKindTag.Template:
      case ExprKindTag.JsxText:
        return Primitive.String;
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        return this.primitiveOfEither(branches2.yes, branches2.no);
      }
      case ExprKindTag.Unary: {
        const { op, operand } = kind;
        switch (op) {
          case UnOp.Void:
            return Primitive.Undefined;
          case UnOp.Typeof:
            return Primitive.String;
          case UnOp.Not:
          case UnOp.Delete:
            return Primitive.Boolean;
          case UnOp.Plus:
            return Primitive.Number;
          case UnOp.Minus:
          case UnOp.BitNot: {
            const primitive = this.primitive(operand);
            if (primitive === Primitive.BigInt) return Primitive.BigInt;
            if (primitive === Primitive.Unknown || primitive === Primitive.Mixed) return Primitive.Mixed;
            return Primitive.Number;
          }
          default:
            return Primitive.Mixed;
        }
        break;
      }
      default:
        return Primitive.Unknown;
    }
  }
}
