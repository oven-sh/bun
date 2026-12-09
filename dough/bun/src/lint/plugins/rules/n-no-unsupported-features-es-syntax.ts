"use on demand";
"use among threads";
import { Buf, orderOfTextAndBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiHexDigit, isSame, isText, kept, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, failureOf, holdsFor } from "../../../../rust/core.ts";
import { maxU64 } from "../../../../rust/integers.ts";
import { ThrownUsize, anyFrom, at2 } from "../../../../rust/lists.ts";
import { boxed, defined } from "../../../../rust/pointers.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, isSameList, mappedList, partitionPoint, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, ch, letters, u64, wrapU64 } from "dough";
import { contains, containsChar, indexOf, withoutUtf8Bom } from "../../../bun-core/string/immutable.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32AndU64AndU32AndU64CmpOrd2, u32Cmp } from "../../../common/answers.ts";
import {
  type Class,
  ExportSpec,
  type Func,
  ImportSpec,
  type Key,
  KeyKindTag,
  type Member as AstDeclMember,
  Param,
  Prop,
} from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, body as astBody, endOfTokenBefore, settings } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsFunc, nodeEnclosingClass, nodeEq } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import type { Literal } from "../../literal.ts";
import { objectStrings, optionsGet, optionsObject } from "../../options.ts";
import { Active } from "../n/es-syntax.ts";
import {
  ACCESSOR_PROPERTIES,
  ARBITRARY_MODULE_NAMESPACE_NAMES,
  ARROW_FUNCTIONS,
  ASYNC_FUNCTIONS,
  ASYNC_ITERATION,
  BIGINT,
  BINARY_NUMERIC_LITERALS,
  BLOCK_SCOPED_FUNCTIONS,
  BLOCK_SCOPED_VARIABLES,
  CLASSES,
  CLASS_FIELDS,
  CLASS_STATIC_BLOCK,
  COMPUTED_PROPERTIES,
  DEFAULT_PARAMETERS,
  DESTRUCTURING,
  DYNAMIC_IMPORT,
  ERROR_CAUSE,
  EXPONENTIAL_OPERATORS,
  EXPORT_NS_FROM,
  FOR_OF_LOOPS,
  FUNCTION_DECLARATIONS_IN_IF_STATEMENT_CLAUSES_WITHOUT_BLOCK,
  GENERATORS,
  HASHBANG,
  IMPORT_META,
  INITIALIZERS_IN_FOR_IN,
  JSON_SUPERSET,
  KEYWORD_PROPERTIES,
  LABELLED_FUNCTION_DECLARATIONS,
  LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS,
  LOGICAL_ASSIGNMENT_OPERATORS,
  MALFORMED_TEMPLATE_LITERALS,
  MODULES,
  NEW_TARGET,
  NULLISH_COALESCING_OPERATORS,
  NUMERIC_SEPARATORS,
  OBJECT_SUPER_PROPERTIES,
  OCTAL_NUMERIC_LITERALS,
  OPTIONAL_CATCH_BINDING,
  OPTIONAL_CHAINING,
  PRIVATE_IN,
  PROPERTY_SHORTHANDS,
  REGEXP_D_FLAG,
  REGEXP_LOOKBEHIND_ASSERTIONS,
  REGEXP_NAMED_CAPTURE_GROUPS,
  REGEXP_S_FLAG,
  REGEXP_UNICODE_PROPERTY_ESCAPES,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2019,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2020,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2021,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2022,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2023,
  REGEXP_U_FLAG,
  REGEXP_V_FLAG,
  REGEXP_Y_FLAG,
  RESIZABLE_AND_GROWABLE_ARRAYBUFFERS,
  REST_PARAMETERS,
  REST_SPREAD_PROPERTIES,
  SHADOW_CATCH_PARAM,
  SPREAD_ELEMENTS,
  SUBCLASSING_BUILTINS,
  TEMPLATE_LITERALS,
  TOP_LEVEL_AWAIT,
  TRAILING_COMMAS,
  TRAILING_FUNCTION_COMMAS,
  UNICODE_CODEPOINT_ESCAPES,
  UNICODE_PROPERTIES,
} from "../n/es-syntax-data.ts";
import { DEFAULT_NODE_VERSION, configuredNodeVersionAs, versionRange } from "../n/index.ts";
import { ExpressionTypes } from "../n/object-type.ts";
import { Range } from "../n/semver.ts";
import { type Member as TableMember, TableRootsEsFeatureAsTrace } from "../n/table.ts";
import { ES_SYNTAX_DATA_FEATURES_AT_HAND } from "../tables.ts";
import {
  type EscapeSet,
  type Flags,
  type ModifierFlags,
  type Reference as RegexAstReference,
  ReferenceKind as RegexAstReferenceKind,
} from "../../regex/ast.ts";
import { Handler, Mode, Options, ThrownValidatorSyntaxError, validatePattern } from "../../regex/validator.ts";
import { Kind, Message, Meta, NODE_TAGS_PAT_PROP, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  DeclarationKind,
  Reference as LintSemanticReference,
  type SemanticSymbol,
  declarationKind_586,
  declarationNode as lintSemanticDeclarationNode,
  fileScope,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { REG_EXP_BIT } from "../../tables.ts";
import { TokenKind, comments, skipTrivia, tokens } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getPropertyName, getPropertyName_DeclProp } from "../../utils/eslint-utils/get-property-name.ts";
import { getStringIfConstant } from "../../utils/eslint-utils/get-string-if-constant.ts";
import {
  ReferenceKind as EslintUtilsReferenceTrackerReferenceKind,
  ReferenceTracker,
  TRACE_MAP_EMPTY_Unit,
  TraceMap,
  TraceMapAsTrace,
} from "../../utils/eslint-utils/reference-tracker.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import {
  BinOp,
  Chain,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FnKind,
  MemberKind,
  PropKind,
  VarKind,
} from "../../../sema/hir.ts";
import { type Json, jsonAsBool, jsonGet } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const CAUSE_BIT: u32 = bitOfName("cause");

const ARRAY_BUFFER_OR_SHARED_ARRAY_BUFFER_BITS: Lasting<u32[]> = bitsOfNames(["ArrayBuffer", "SharedArrayBuffer"]);

const LEGACY_ACCESSOR_METHODS: [string, string, string, string] = [
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
];

const MEMBER_EXPRESSION_TABLE: Lasting<string[]> = [
  LEGACY_ACCESSOR_METHODS[0],
  LEGACY_ACCESSOR_METHODS[1],
  LEGACY_ACCESSOR_METHODS[2],
  LEGACY_ACCESSOR_METHODS[3],
];

const NARROW_TABLE: Lasting<usize[]> = [ARROW_FUNCTIONS, ASYNC_FUNCTIONS, ASYNC_ITERATION, GENERATORS, TRAILING_FUNCTION_COMMAS];

const NARROW_TABLE_10: Lasting<usize[]> = [OPTIONAL_CHAINING, KEYWORD_PROPERTIES, CLASS_FIELDS, LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS];

const NARROW_TABLE_11: Lasting<usize[]> = [CLASS_FIELDS, PRIVATE_IN];

const NARROW_TABLE_12: Lasting<usize[]> = [
  BLOCK_SCOPED_FUNCTIONS,
  FUNCTION_DECLARATIONS_IN_IF_STATEMENT_CLAUSES_WITHOUT_BLOCK,
  LABELLED_FUNCTION_DECLARATIONS,
];

const NARROW_TABLE_13: Lasting<usize[]> = [FOR_OF_LOOPS, ASYNC_ITERATION, TOP_LEVEL_AWAIT, DESTRUCTURING, INITIALIZERS_IN_FOR_IN];

const NARROW_TABLE_14: Lasting<usize[]> = [OPTIONAL_CATCH_BINDING, SHADOW_CATCH_PARAM];

const NARROW_TABLE_15: Lasting<usize[]> = [BIGINT, BINARY_NUMERIC_LITERALS, OCTAL_NUMERIC_LITERALS, NUMERIC_SEPARATORS];

const NARROW_TABLE_2: Lasting<usize[]> = [DEFAULT_PARAMETERS, REST_PARAMETERS, DESTRUCTURING];

const NARROW_TABLE_3: Lasting<usize[]> = [TEMPLATE_LITERALS, MALFORMED_TEMPLATE_LITERALS];

const NARROW_TABLE_4: Lasting<usize[]> = [ACCESSOR_PROPERTIES, COMPUTED_PROPERTIES, CLASS_FIELDS, CLASS_STATIC_BLOCK];

const NARROW_TABLE_5: Lasting<usize[]> = [
  ACCESSOR_PROPERTIES,
  COMPUTED_PROPERTIES,
  KEYWORD_PROPERTIES,
  PROPERTY_SHORTHANDS,
  REST_SPREAD_PROPERTIES,
];

const NARROW_TABLE_6: Lasting<usize[]> = [COMPUTED_PROPERTIES, KEYWORD_PROPERTIES, REST_SPREAD_PROPERTIES];

const NARROW_TABLE_7: Lasting<usize[]> = [DESTRUCTURING, TRAILING_COMMAS];

const NARROW_TABLE_8: Lasting<usize[]> = [EXPONENTIAL_OPERATORS, LOGICAL_ASSIGNMENT_OPERATORS, DESTRUCTURING];

const NARROW_TABLE_9: Lasting<usize[]> = [TRAILING_FUNCTION_COMMAS, OPTIONAL_CHAINING];

class NNoUnsupportedFeaturesEsSyntaxPatternAsHandler extends Handler {
  constructor(readonly it: Pinned<Pattern>) {
    super();
  }

  onLiteralEnter(a: u32): void {}

  onLiteralLeave(a: u32, b: u32): void {}

  onRegexpFlags(a: u32, b: u32, c: Flags): void {}

  onPatternEnter(a: u32): void {}

  onPatternLeave(a: u32, b: u32): void {}

  onDisjunctionEnter(a: u32): void {}

  onDisjunctionLeave(a: u32, b: u32): void {}

  onAlternativeEnter(a: u32, b: u32): void {}

  onAlternativeLeave(a: u32, b: u32, c: u32): void {}

  onGroupEnter(a: u32): void {}

  onGroupLeave(a: u32, b: u32): void {}

  onModifiersEnter(a: u32): void {}

  onModifiersLeave(a: u32, b: u32): void {}

  onAddModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onRemoveModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onCapturingGroupEnter(a: u32, b: Bytes | null): void {
    this.it.onCapturingGroupEnter(a, b);
  }

  onCapturingGroupLeave(a: u32, b: u32, c: Bytes | null): void {}

  onQuantifier(a: u32, b: u32, c: u32, d: u32, e: boolean): void {}

  onLookaroundAssertionEnter(a: u32, b: boolean, c: boolean): void {
    this.it.onLookaroundAssertionEnter(a, b, c);
  }

  onLookaroundAssertionLeave(a: u32, b: u32, c: boolean, d: boolean): void {}

  onEdgeAssertion(a: u32, b: u32, c: boolean): void {}

  onWordBoundaryAssertion(a: u32, b: u32, c: boolean): void {}

  onAnyCharacterSet(a: u32, b: u32): void {}

  onEscapeCharacterSet(a: u32, b: u32, c: EscapeSet, d: boolean): void {}

  onUnicodePropertyCharacterSet(a: u32, b: u32, c: Bytes, d: Bytes | null, e: boolean, f: boolean): void {
    this.it.onUnicodePropertyCharacterSet(a, b, c, d, e, f);
  }

  onCharacter(a: u32, b: u32, c: u32): void {}

  onBackreference(a: u32, b: u32, c: RegexAstReference): void {
    this.it.onBackreference(a, b, c);
  }

  onCharacterClassEnter(a: u32, b: boolean, c: boolean): void {}

  onCharacterClassLeave(a: u32, b: u32, c: boolean): void {}

  onCharacterClassRange(a: u32, b: u32, c: u32, d: u32): void {}

  onClassIntersection(a: u32, b: u32): void {}

  onClassSubtraction(a: u32, b: u32): void {}

  onClassStringDisjunctionEnter(a: u32): void {}

  onClassStringDisjunctionLeave(a: u32, b: u32): void {}

  onStringAlternativeEnter(a: u32, b: u32): void {}

  onStringAlternativeLeave(a: u32, b: u32, c: u32): void {}
}

const ON_UNICODE_PROPERTY_CHARACTER_SET_TABLE: Lasting<[Lasting<string[]>, Lasting<string[]>][]> = [
  UNICODE_PROPERTIES[0],
  UNICODE_PROPERTIES[1],
  UNICODE_PROPERTIES[2],
  UNICODE_PROPERTIES[3],
  UNICODE_PROPERTIES[4],
];

const REGEXP_TABLE: Lasting<Bytes[]> = [letters("(?<"), letters("\\k"), letters("\\p"), letters("\\P")];

const REGEXP_TABLE_2: Lasting<usize[]> = [
  REGEXP_UNICODE_PROPERTY_ESCAPES_2019,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2020,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2021,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2022,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2023,
];

/**
 * Disallow unsupported ECMAScript syntax on the specified version.
 *
 * Each feature is detected the way its eslint-plugin-es-x rule detects it.
 */
export class EsSyntax implements Value {
  constructor(
    /** The `version` option as written. */
    readonly version: Pinned<Buf> | null,
    readonly ignores: Inline<Pinned<Vec<Bytes>>>,
    /** Caches what's reported for a version range, keyed by the range's text. `null` if the text isn't a valid range. */
    readonly known: Inline<Lasting<([Bytes, Pinned<Active> | null] | null)[]>, 8>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Node, "no-unsupported-features/es-syntax", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .funcs()
      .params()
      .classes()
      .getMembers()
      .props()
      .withNodes(NODE_TAGS_PAT_PROP)
      .withPats([PatTag.Array, PatTag.Object])
      .withExprs([ExprTag.Array, ExprTag.Object, ExprTag.Assign])
      .withBinaries([BinOp.Pow, BinOp.Nullish])
      .withExprs([ExprTag.ImportCall, ExprTag.ImportMeta, ExprTag.NewTarget, ExprTag.Spread])
      .withExprs([ExprTag.Template, ExprTag.TaggedTemplate, ExprTag.Await, ExprTag.Call, ExprTag.New])
      .withExprs([ExprTag.Dot, ExprTag.Index, ExprTag.PrivateIdentifier, ExprTag.Super, ExprTag.Regex])
      .withStmts([StmtTag.Var, StmtTag.Fn, StmtTag.ForOf, StmtTag.ForIn, StmtTag.Try])
      .withTypes([TypeTag.StringLit])
      .numberLiterals()
      .stringLiterals()
      .finish();
  }

  static new(options: Lasting<Json[]>): EsSyntax {
    const range = versionRange(optionsGet(options, 0));
    const version = range !== null ? range.raw : null;
    const list = pinned(objectStrings(optionsObject(options, 0), "ignores"));
    return new EsSyntax(version, mappedList<string, Bytes>(list.all(), item => bytesNear(item)).moved(), [
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  }

  narrow(this: Pinned<EsSyntax>, file: File): On {
    const found = this.activeIn(file);
    const active = found !== null ? (found[1] ?? this.cached(found[0])) : null;
    if (!(active !== null && active.hasAny())) return On.new();
    // All reports are emitted in `finish`.
    let on: Pinned<On> = On.new().finish();
    const features = NARROW_TABLE;
    if (features.some(x => active.has(x))) on = on.funcs();
    const features2 = NARROW_TABLE_2;
    if (features2.some(x => active.has(x))) on = on.params();
    if (active.has(CLASSES)) on = on.classes();
    const features3 = NARROW_TABLE_3;
    const hasTemplates = features3.some(x => active.has(x));
    let holds = hasTemplates;
    if (!holds) {
      const features = NARROW_TABLE_4;
      holds = features.some(x => active.has(x));
    }
    if (holds) on = on.getMembers();
    let holds2 = hasTemplates;
    if (!holds2) {
      const features = NARROW_TABLE_5;
      holds2 = features.some(x => active.has(x));
    }
    if (holds2) on = on.props();
    let holds3: boolean = hasTemplates;
    if (!holds3) {
      const features = NARROW_TABLE_6;
      holds3 = features.some(x => active.has(x));
    }
    if (holds3) on = on.withNodes(NODE_TAGS_PAT_PROP);
    const features4 = NARROW_TABLE_7;
    if (features4.some(x => active.has(x))) on = on.withPats([PatTag.Array, PatTag.Object]);
    if (active.has(TRAILING_COMMAS)) on = on.withExprs([ExprTag.Array, ExprTag.Object]);
    const features5 = NARROW_TABLE_8;
    if (features5.some(x => active.has(x))) on = on.withExprs([ExprTag.Assign]);
    if (active.has(EXPONENTIAL_OPERATORS)) on = on.withBinaries([BinOp.Pow]);
    if (active.has(NULLISH_COALESCING_OPERATORS)) on = on.withBinaries([BinOp.Nullish]);
    const all: Lasting<[usize, ExprTag][]> = [
      [DYNAMIC_IMPORT, ExprTag.ImportCall],
      [IMPORT_META, ExprTag.ImportMeta],
      [NEW_TARGET, ExprTag.NewTarget],
    ];
    for (const [feature, tag] of all) if (active.has(feature)) on = on.withExprs([tag]);
    if (active.has(SPREAD_ELEMENTS)) on = on.withExprs([ExprTag.Spread]);
    if (hasTemplates) on = on.withExprs([ExprTag.Template, ExprTag.TaggedTemplate]).withTypes([TypeTag.StringLit]);
    if (active.has(TOP_LEVEL_AWAIT)) on = on.withExprs([ExprTag.Await]);
    const features6 = NARROW_TABLE_9;
    if (features6.some(x => active.has(x))) on = on.withExprs([ExprTag.Call, ExprTag.New]);
    const features7 = NARROW_TABLE_10;
    if (features7.some(x => active.has(x)) || active.methodNames.all().some(x => mentionsBit(file, x[1])))
      on = on.withExprs([ExprTag.Dot, ExprTag.Index]);
    const features8 = NARROW_TABLE_11;
    if (features8.some(x => active.has(x))) on = on.withExprs([ExprTag.PrivateIdentifier]);
    if (active.has(OBJECT_SUPER_PROPERTIES)) on = on.withExprs([ExprTag.Super]);
    if (active.hasRegexp()) on = on.withExprs([ExprTag.Regex]);
    if (active.has(BLOCK_SCOPED_VARIABLES)) on = on.withStmts([StmtTag.Var]);
    const features9 = NARROW_TABLE_12;
    if (features9.some(x => active.has(x))) on = on.withStmts([StmtTag.Fn]);
    const features10 = NARROW_TABLE_13;
    if (features10.some(x => active.has(x))) on = on.withStmts([StmtTag.ForOf, StmtTag.ForIn]);
    const features11 = NARROW_TABLE_14;
    if (features11.some(x => active.has(x))) on = on.withStmts([StmtTag.Try]);
    const features12 = NARROW_TABLE_15;
    if (features12.some(x => active.has(x))) on = on.numberLiterals();
    if (active.has(JSON_SUPERSET) && contains(file.hir.text, letters("\xe2\x80"))) on = on.stringLiterals();
    return on.copy();
  }

  start(this: Pinned<EsSyntax>, file: File): Pinned<State> | null {
    const activeIn = this.activeIn(file);
    if (activeIn === null) return null;
    const [known, own] = activeIn;
    const active = own ?? this.cached(known);
    if (active === null) return null;
    const methods = pinned(methodsIn(active, file));
    return new State(
      known,
      own,
      new Vec<Found>(),
      /* isInProgramExit */ false,
      methods.moved(),
      ExpressionTypes.default(),
      /* varDeclarators */ IdMap.default(() => HashMap.default2<u32, Pinned<Vec<VarDecl>>, typeof ManualsOfU32>(ManualsOfU32)),
      /* enclosingFunction */ AncestorMemo.default(),
      /* enclosingNonArrowFunction */ AncestorMemo.default(),
    );
  }

  onExpr(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    switch (e.tag()) {
      case ExprTag.Array:
      case ExprTag.Object:
        if (commaBefore(cx.base.file, (e.span().end - 1) >>> 0) !== null) {
          this.report(cx, TRAILING_COMMAS, e.span());
          return;
        }
        return;
      case ExprTag.Assign:
        this.assign(e, cx);
        return;
      case ExprTag.ImportCall:
      case ExprTag.ImportMeta:
      case ExprTag.NewTarget: {
        const tag = e.tag();
        const feature = tag === ExprTag.ImportCall ? DYNAMIC_IMPORT : tag === ExprTag.ImportMeta ? IMPORT_META : NEW_TARGET;
        this.report(cx, feature, e.span());
        return;
      }
      case ExprTag.Spread:
        this.spread(e, cx);
        return;
      case ExprTag.Template:
      case ExprTag.TaggedTemplate:
        this.template(e, cx);
        return;
      case ExprTag.Await:
        if (!isInFunction({ kind: NodeKind.Expr, value: e }, cx.state.enclosingFunction)) {
          this.report(cx, TOP_LEVEL_AWAIT, e.span());
          return;
        }
        return;
      case ExprTag.Call:
      case ExprTag.New:
        this.withCall(e, cx);
        return;
      case ExprTag.Dot:
      case ExprTag.Index:
        this.memberExpression(e, cx);
        return;
      case ExprTag.PrivateIdentifier:
        this.report(cx, CLASS_FIELDS, e.span());
        this.report(cx, PRIVATE_IN, e.span());
        return;
      case ExprTag.Super:
        this.superKeyword(e, cx);
        return;
      case ExprTag.Regex: {
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Regex) {
          const literal = kind.value;
          this.regexp(cx, e.span(), literal.pattern(), literal.flags());
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  onBinary(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const binaryOp = e.binaryOp();
    if (binaryOp !== null && binaryOp === BinOp.Pow) {
      this.report(cx, EXPONENTIAL_OPERATORS, e.span());
      return;
    }
    if (binaryOp !== null && binaryOp === BinOp.Nullish) {
      const operator = e.operatorSpan();
      if (operator !== null) this.report(cx, NULLISH_COALESCING_OPERATORS, operator);
    }
  }

  onStmt(this: Pinned<EsSyntax>, stmt: Stmt, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    switch (stmt.tag()) {
      case StmtTag.Var: {
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Var) {
          const declarators = kind.value;
          const varDecl = declarators.first(VarDecl);
          const varKind = varDecl !== null ? varDecl.varKind() : null;
          if (varKind !== null && (varKind === VarKind.Let || varKind === VarKind.Const)) {
            this.reportWithStrictMode(cx, BLOCK_SCOPED_VARIABLES, stmt.spanWithoutExport(), { kind: NodeKind.Stmt, value: stmt });
            return;
          }
        }
        return;
      }
      case StmtTag.Fn:
        this.functionDeclaration(stmt, cx);
        return;
      case StmtTag.ForOf:
      case StmtTag.ForIn:
        this.forInOrOf(stmt, cx);
        return;
      case StmtTag.Try:
        this.tryStatement(stmt, cx);
        return;
      default:
        return;
    }
  }

  onTy(this: Pinned<EsSyntax>, ty: TypeNode, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    // `` `a` `` is a `TemplateLiteral` in type position too.
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.StringLit) {
      const value = kind.value;
      const at = ty.span().start;
      if (at < cx.base.file.hir.text.length && cx.base.file.hir.text[at] === ch("`")) {
        this.report(cx, TEMPLATE_LITERALS, ty.span());
        if (value.is("null")) {
          this.report(cx, MALFORMED_TEMPLATE_LITERALS, ty.span());
        }
      }
    }
  }

  onPat(this: Pinned<EsSyntax>, pat: Pat, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    if (commaBefore(cx.base.file, (pat.span().end - 1) >>> 0) !== null) {
      this.report(cx, TRAILING_COMMAS, estreeSpan({ kind: NodeKind.Pat, value: pat }));
    }
    const parent = pat.parent();
    if (parent.kind === NodeKind.VarDecl) {
      const declarator = parent.value;
      const declaratorParent = declarator.parent();
      if (declaratorParent.kind === NodeKind.Stmt && declaratorParent.value.tag() === StmtTag.Var) {
        this.report(cx, DESTRUCTURING, estreeSpan({ kind: NodeKind.Pat, value: pat }));
      }
    }
  }

  onFunc(this: Pinned<EsSyntax>, func: Func, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    if (!isFunction(func)) return;
    const span = func.estreeSpan();
    if (func.isArrow()) this.report(cx, ARROW_FUNCTIONS, span);
    if (func.isAsync()) this.report(cx, ASYNC_FUNCTIONS, span);
    if (func.isGenerator()) {
      this.report(cx, GENERATORS, span);
      if (func.isAsync()) this.report(cx, ASYNC_ITERATION, span);
    }
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    let last: Param | null = null;
    outer: {
      for (let next: Param | null = iterator.nextBack(Param); next !== null; next = iterator.nextBack(Param)) {
        last = next;
        break outer;
      }
      for (let i = all.length - 1; i >= 0; i--) {
        last = all[i];
        break outer;
      }
    }
    if (last !== null) {
      const after = skipTrivia(cx.base.file.hir.text, last.span().end);
      if (after < cx.base.file.hir.text.length && cx.base.file.hir.text[after] === ch(",")) {
        this.report(cx, TRAILING_FUNCTION_COMMAS, Span.new(after, (after + 1) >>> 0));
      }
    }
  }

  onClass(this: Pinned<EsSyntax>, class_: Class, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    this.reportWithStrictMode(cx, CLASSES, class_.estreeSpan(), { kind: NodeKind.Class, value: class_ });
  }

  onMember(this: Pinned<EsSyntax>, member: AstDeclMember, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    this.templateAsKey(member.key(), cx);
    if (member.parent().kind !== NodeKind.Class || (member.flags() & FLAGS_ABSTRACT) !== 0) return;
    const key = member.key();
    const keySpan = key !== null ? key.innerSpan(cx.base.file) : null;
    // An `accessor` only counts if its key is private, like `#a`.
    const isField = (member.flags() & FLAGS_ACCESSOR) !== 0 ? key !== null && key.isPrivate() : (member.flags() & FLAGS_AMBIENT) === 0;
    const kind = member.kind();
    switch (kind) {
      case MemberKind.StaticBlock:
        this.report(cx, CLASS_STATIC_BLOCK, member.span());
        return;
      case MemberKind.Property:
        if (isField) {
          if (keySpan !== null) {
            this.report(cx, CLASS_FIELDS, keySpan);
            return;
          }
          return;
        }
        break;
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter:
        if ((kind as MemberKind) !== MemberKind.Method) this.report(cx, ACCESSOR_PROPERTIES, member.span());
        if (key !== null && key.isComputed()) this.report(cx, COMPUTED_PROPERTIES, member.span());
        if (keySpan !== null && key !== null && key.isPrivate()) {
          this.report(cx, CLASS_FIELDS, keySpan);
          return;
        }
        return;
    }
  }

  onProp(this: Pinned<EsSyntax>, prop: Prop, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    if (prop.isJsxAttribute() || prop.isImportAttribute()) return;
    this.templateAsKey(prop.key(), cx);
    const span = prop.span();
    switch (prop.kind()) {
      case PropKind.Spread:
        this.report(cx, REST_SPREAD_PROPERTIES, span);
        return;
      case PropKind.Getter:
      case PropKind.Setter:
        this.report(cx, ACCESSOR_PROPERTIES, span);
        break;
      case PropKind.Method:
      case PropKind.Shorthand: {
        const parent = prop.parent();
        if (!(parent.kind === NodeKind.Expr && parent.value.isAssignmentTarget())) this.report(cx, PROPERTY_SHORTHANDS, span);
        break;
      }
      default:
        break;
    }
    const key = prop.key();
    const keyKind = key !== null ? key.kind : null;
    if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
      const name = keyKind.value;
      if (isKeyword(name)) {
        this.report(cx, KEYWORD_PROPERTIES, span);
        return;
      }
    }
    if (
      keyKind !== null &&
      (keyKind.kind === KeyKindTag.Computed || keyKind.kind === KeyKindTag.ComputedString || keyKind.kind === KeyKindTag.ComputedNumber)
    ) {
      this.report(cx, COMPUTED_PROPERTIES, span);
    }
  }

  onParam(this: Pinned<EsSyntax>, param: Param, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    if (param.isParameterProperty()) return;
    const func = param.func();
    if (!(func !== null && isFunction(func))) return;
    if (param.default() !== null) {
      this.report(cx, DEFAULT_PARAMETERS, estreeSpan({ kind: NodeKind.Param, value: param }));
    }
    if (param.isRest()) {
      this.report(cx, REST_PARAMETERS, estreeSpan({ kind: NodeKind.Param, value: param }));
    }
    const tag = param.pat().tag();
    if (tag === PatTag.Array || tag === PatTag.Object) {
      this.report(cx, DESTRUCTURING, estreeSpan({ kind: NodeKind.Pat, value: param.pat() }));
    }
  }

  onStringLiteral(this: Pinned<EsSyntax>, literal: Literal, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    this.string(literal, cx);
  }

  onNumberLiteral(this: Pinned<EsSyntax>, literal: Literal, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    this.number(literal, cx);
  }

  onNode(this: Pinned<EsSyntax>, node: Node, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    this.patProp(node, cx);
  }

  finish(this: Pinned<EsSyntax>, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const file = cx.base.file;
    const active = this.active(cx.state);
    if (active === null) return;
    if (active.has(HASHBANG) && startsWithText(withoutUtf8Bom(file.hir.text), "#!")) {
      const comment = comments(file).next();
      if (comment !== null && comment.raw.kind === TokenKind.Shebang) this.report(cx, HASHBANG, comment.span());
    }
    if (active.has(MODULES) || active.has(EXPORT_NS_FROM) || active.has(ARBITRARY_MODULE_NAMESPACE_NAMES)) this.modules(cx);
    if (active.has(UNICODE_CODEPOINT_ESCAPES) && contains(file.hir.text, letters("\\u{"))) this.unicodeCodepointEscapes(cx);
    if (active.has(LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS)) {
      const all: Lasting<string[]> = [
        LEGACY_ACCESSOR_METHODS[0],
        LEGACY_ACCESSOR_METHODS[1],
        LEGACY_ACCESSOR_METHODS[2],
        LEGACY_ACCESSOR_METHODS[3],
      ];
      for (const name of [
        LEGACY_ACCESSOR_METHODS[0],
        LEGACY_ACCESSOR_METHODS[1],
        LEGACY_ACCESSOR_METHODS[2],
        LEGACY_ACCESSOR_METHODS[3],
      ] as const) {
        const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(bytesNear(name)));
        const list = referenceList(file).all.all();
        for (const item of unresolvedNamed) {
          const reference = new LintSemanticReference(file, list[item]);
          this.report(cx, LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS, reference.span());
        }
      }
    }
    cx.state.isInProgramExit = true;
    const tracker = ReferenceTracker.new(file);
    for (const feature of active.globals.all()) {
      if (
        !feature[1]
          .all()
          .some(item => mentionsBit(file, item[0]) && (item[1].length === 0 || item[1].all().some(x => mentionsBit(file, x))))
      )
        continue;
      const feature2 = feature[0];
      const globals: Lasting<TableMember[]> = feature2 < 199 ? ES_SYNTAX_DATA_FEATURES_AT_HAND[feature2].getGlobals() : [];
      for (const item of tracker.iterateGlobalReferences(new TableRootsEsFeatureAsTrace(vecOf<TableMember>(globals.slice()))).all()) {
        this.report(cx, feature2, item.span);
      }
    }
    if (active.hasRegexp() && mentionsBit(file, REG_EXP_BIT)) {
      for (const item of tracker.iterateGlobalReferences(new TraceMapAsTrace(boxed<TraceMap>(REGEXP))).all()) {
        const call = item.getCall();
        if (call === null) continue;
        const span = item.span;
        const at = 0 as usize;
        const expr = call.args().get(at, Expr);
        const cow = expr !== null ? getStringIfConstant(expr, fileScope(file)) : null;
        const bytes = cow !== null ? cowDeref_U8s(cow) : null;
        const at2 = 1 as usize;
        const args = call.args().get(at2, Expr);
        const cow2 = args !== null ? getStringIfConstant(args, fileScope(file)) : null;
        this.regexp(cx, span, bytes, cow2 !== null ? cowDeref_U8s(cow2) : null);
      }
    }
    if (active.has(SUBCLASSING_BUILTINS)) this.subclassingBuiltins(cx, tracker);
    if (active.has(ERROR_CAUSE) && mentionsBit(file, CAUSE_BIT)) this.errorCause(cx, tracker);
    if (active.has(RESIZABLE_AND_GROWABLE_ARRAYBUFFERS) && ARRAY_BUFFER_OR_SHARED_ARRAY_BUFFER_BITS.some(x => mentionsBit(file, x))) {
      for (const item of tracker.iterateGlobalReferences(new TraceMapAsTrace(boxed<TraceMap>(BUFFERS))).all()) {
        const call2 = item.getCall();
        if (call2 === null) continue;
        const expr = item.expr();
        const call = expr !== null && expr.tag() === ExprTag.New ? call2 : null;
        if (call === null) continue;
        const iterator: Pinned<Iter<Expr>> = call.args().iter();
        let found: boolean = false;
        let count = 0;
        while (count < 2) {
          const next: Expr | null = iterator.next(Expr);
          if (next === null) break;
          count++;
          if (next.tag() === ExprTag.Spread) {
            found = true;
            break;
          }
        }
        if (!found) {
          const options = call.args().get(1, Expr);
          if (options !== null) this.report(cx, RESIZABLE_AND_GROWABLE_ARRAYBUFFERS, options.span());
        }
      }
    }
    // Order among reports that start at the same offset: on entering nodes, outer first; on leaving, inner first;
    // at the end of the program, in feature order.
    const found = pinned(cx.state.found.taken());
    sortSliceByKey(
      found.all(),
      (it: Found): [u32, u64, u32, u64] => {
        const depth: u64 = it.rank >> 40n;
        const end = depth === NODE_EXIT ? it.at.end : depth === PROGRAM_EXIT ? 0 : 0xffffffff - it.at.end;
        return [it.at.start, maxU64(depth, INNER), end, it.rank];
      },
      u32AndU64AndU32AndU64CmpOrd2,
    );
    // The linter sorts the longer span first, then the `on_exit` reports with the shorter span first.
    const before = Span.empty(0xffffffff);
    let before2 = before;
    let isOnExit: boolean = false;
    for (const it of found.all()) {
      const at = it.feature;
      if (at >= 199) continue;
      const data = ES_SYNTAX_DATA_FEATURES_AT_HAND[at];
      isOnExit = before2.start === it.at.start && (isOnExit || before2.end < it.at.end);
      before2 = it.at;
      const message = data.getSupported() === null ? NOT_SUPPORTED_YET : NOT_SUPPORTED_TILL;
      const report = it.isPosition ? pinned(cx.reportAt(it.at.start, message)) : pinned(cx.report(it.at, message));
      const report2 = pinned(report.onExit(isOnExit).data("featureName", data.getName()).data("supported", it.supported));
      report2.data<Pinned<Buf>>("version", active.version.raw.clone()).drop();
    }
  }

  /** Returns [`State::known`] and [`State::own`] for the version range `text`, if it's a valid range. */
  withRange(this: Pinned<EsSyntax>, text: Bytes): [usize, Pinned<Active> | null] | null {
    const all = this.known;
    for (let at = 0; at < 8; at++) {
      if (all[at] === null) {
        const turn = beginOnce(addressOfElement(all, at));
        try {
          if (all[at] === null) {
            all[at] = null;
            const bytes = kept(text);
            const parse = Range.parse(text);
            all[at] = [bytes, parse !== null ? pinned(Active.new(parse, this.ignores.all())) : null];
          }
        } finally {
          endOnce(turn);
        }
      }
      catchUp();
      const [range, found] = all[at]!;
      if (isSame(range, text)) return found !== null ? [at, null] : null;
    }
    const parse = Range.parse(text);
    const active: Pinned<Active> | null = parse !== null ? Active.new(parse, this.ignores.all()) : null;
    return active !== null ? [0, active] : null;
  }

  /** Returns [`State::known`] and [`State::own`] for `file`. */
  activeIn(this: Pinned<EsSyntax>, file: File): [usize, Pinned<Active> | null] | null {
    const version = this.version;
    if (version !== null) return this.withRange(version.bytes());
    const configuredNodeVersion = configuredNodeVersionAs(file, text => this.withRange(text));
    return configuredNodeVersion ?? this.withRange(DEFAULT_NODE_VERSION);
  }

  cached(this: Pinned<EsSyntax>, at: usize): Pinned<Active> | null {
    "use inline";
    if (at >= 8) return null;
    const isSet = this.known[at] !== null;
    catchUp();
    if (!isSet) return null;
    return this.known[at]![1];
  }

  active(this: Pinned<EsSyntax>, state: Pinned<State>): Pinned<Active> | null {
    return state.own ?? this.cached(state.known);
  }

  report(this: Pinned<EsSyntax>, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>, feature: usize, at: Span): void {
    this.reportWith(cx, feature, at, null, false, listenerOf(feature));
  }

  /** For a feature that has several listeners. */
  reportFromListener(
    this: Pinned<EsSyntax>,
    cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>,
    feature: usize,
    at: Span,
    listenerRank: u64,
  ): void {
    this.reportWith(cx, feature, at, null, false, listenerRank);
  }

  /** For a feature that was supported in strict mode first. `node`: the reported node. */
  reportWithStrictMode(
    this: Pinned<EsSyntax>,
    cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>,
    feature: usize,
    at: Span,
    node: Node,
  ): void {
    this.reportWith(cx, feature, at, node, false, listenerOf(feature));
  }

  reportWith(
    this: Pinned<EsSyntax>,
    cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>,
    feature: usize,
    at: Span,
    node: Node | null,
    isPosition: boolean,
    listenerRank: u64,
  ): void {
    const active = this.active(cx.state);
    if (!(active !== null && active.has(feature))) return;
    if (feature >= 199) return;
    const data = ES_SYNTAX_DATA_FEATURES_AT_HAND[feature];
    let supported = data.supportedRange();
    const strictMode = data.getStrictMode();
    if (strictMode !== null && node !== null) {
      // `normalizeScope`
      let scope = nodeScope(node);
      for (;;) {
        const upper = scope.parent();
        if (!(upper !== null && nodeEq(scope.node(), node))) break;
        scope = upper;
      }
      if (!scope.isStrict()) {
        supported = strictMode;
      } else {
        const parse = Range.parse(bytesNear(data.supportedRange()));
        if (parse !== null && active.version.isSubsetOf(parse)) return;
      }
    }
    const listenerRank2 = cx.state.isInProgramExit ? listener(PROGRAM_EXIT, 0n, 1n) : listenerRank;
    cx.state.found.push(
      new Found(
        at,
        isPosition,
        feature,
        supported,
        wrapU64(listenerRank2 << 32n) | wrapU64(u64(active.listensFor(feature)) << 16n) | u64(feature),
      ),
    );
  }

  /** `` [`a`] ``, which isn't an expression node here. */
  templateAsKey(this: Pinned<EsSyntax>, key: Key | null, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    if (key !== null) {
      const kind = key.kind;
      if (kind.kind === KeyKindTag.ComputedString) {
        const value = kind.value;
        const span = key.innerSpan(cx.base.file);
        const at = span.start;
        if (at < cx.base.file.hir.text.length && cx.base.file.hir.text[at] === ch("`")) {
          this.report(cx, TEMPLATE_LITERALS, span);
          if (value.is("null")) this.report(cx, MALFORMED_TEMPLATE_LITERALS, span);
        }
      }
    }
  }

  patProp(this: Pinned<EsSyntax>, node: Node, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    if (node.kind !== NodeKind.PatProp) return;
    const prop = node.value;
    this.templateAsKey(prop.key(), cx);
    if (prop.isRest()) {
      this.report(cx, REST_SPREAD_PROPERTIES, prop.span());
      return;
    }
    const key = prop.key();
    const keyKind = key !== null ? key.kind : null;
    if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
      const name = keyKind.value;
      if (isKeyword(name)) {
        this.report(cx, KEYWORD_PROPERTIES, prop.span());
        return;
      }
    }
    if (
      keyKind !== null &&
      (keyKind.kind === KeyKindTag.Computed || keyKind.kind === KeyKindTag.ComputedString || keyKind.kind === KeyKindTag.ComputedNumber)
    ) {
      this.report(cx, COMPUTED_PROPERTIES, prop.span());
    }
  }

  assign(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Assign) return;
    const op = kind.op !== 255 ? (kind.op as BinOp) : null;
    const target = kind.target;
    if (op !== null && op === BinOp.Pow) {
      this.report(cx, EXPONENTIAL_OPERATORS, e.span());
      return;
    }
    if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) {
      // `getTokenAfter(node.left)`, which is the `)` after `(a)`.
      const after = skipTrivia(cx.base.file.hir.text, target.span().end);
      const paren =
        after < cx.base.file.hir.text.length && cx.base.file.hir.text[after] === ch(")") ? Span.new(after, (after + 1) >>> 0) : null;
      const token = paren ?? e.operatorSpan();
      if (token !== null) {
        this.report(cx, LOGICAL_ASSIGNMENT_OPERATORS, token);
        return;
      }
      return;
    }
    if (op === null) {
      const tag = target.tag();
      if ((tag === ExprTag.Array || tag === ExprTag.Object) && !target.isParenthesized() && !e.isAssignmentTarget()) {
        this.report(cx, DESTRUCTURING, target.span());
      }
    }
  }

  spread(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const parent = e.parent();
    let isElement: boolean;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const tag = parent2.tag();
      if (tag === ExprTag.Array) isElement = !parent2.isAssignmentTarget();
      else if (tag === ExprTag.Call || tag === ExprTag.New) isElement = true;
      else isElement = false;
    } else {
      isElement = false;
    }
    if (isElement) this.report(cx, SPREAD_ELEMENTS, e.span());
  }

  template(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Template) {
      this.report(cx, TEMPLATE_LITERALS, e.span());
      return;
    }
    const template = kind.value;
    // The selector is `:not(TaggedTemplateExpression) > TemplateLiteral`, which also excludes a template that's the
    // tag.
    const parent = e.parent();
    if (!(parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate)) this.report(cx, TEMPLATE_LITERALS, e.span());
    // The selector `TemplateElement[value.cooked=null]` compares strings, so the text `null` matches too.
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
    const from = ref.value[0];
    const end = ref.value[1];
    if (
      anyFrom(from, end, i => {
        const cooked = template.cooked(i);
        return cooked === null || cooked.is("null");
      })
    ) {
      this.report(cx, MALFORMED_TEMPLATE_LITERALS, e.span());
    }
  }

  withCall(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
    const call = kind.value;
    if (!call.args().isEmpty(Expr)) {
      const close = call.closeParen();
      const comma = close !== null ? commaBefore(cx.base.file, close) : null;
      if (comma !== null) this.report(cx, TRAILING_FUNCTION_COMMAS, comma);
    }
    if (call.isOptional()) this.report(cx, OPTIONAL_CHAINING, questionDot(cx.base.file, call.callee()));
  }

  memberExpression(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const active = this.active(cx.state);
    if (active === null) return;
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return;
    const { obj: obj2, chain: chain2 } = kind;
    // Fast path: most member accesses aren't candidates.
    let isCandidate: boolean = chain2 === Chain.Start || active.has(LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS);
    if (!isCandidate) {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Dot) {
        const name = kind.name;
        let starts = startsWithText(name.bytes(), "#");
        if (!starts) {
          const name2 = name.name;
          starts = cx.state.methods.all().some(other => other.eq2(name2));
        }
        isCandidate = starts || (active.has(KEYWORD_PROPERTIES) && isKeyword(name.name));
      } else {
        isCandidate = true;
      }
    }
    if (!isCandidate || e.isJsxTagName() || e.isInTypeQuery()) return;
    if (chain2 === Chain.Start) this.report(cx, OPTIONAL_CHAINING, questionDot(cx.base.file, obj2));
    const kind2 = e.kind();
    if (kind2.kind === ExprKindTag.Dot) {
      const name = kind2.name;
      if (startsWithText(name.bytes(), "#")) {
        this.report(cx, CLASS_FIELDS, name.span());
        return;
      }
      if (active.has(KEYWORD_PROPERTIES) && isKeyword(name.name))
        this.reportFromListener(cx, KEYWORD_PROPERTIES, e.span(), listener(NODE, 0n, 1n));
      // Fast path: most names aren't one of the methods.
      const name2 = name.name;
      if (!cx.state.methods.all().some(other => other.eq2(name2)) && !active.has(LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS)) return;
    }
    if (active.has(LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS)) {
      const name = getPropertyName(e, null);
      if (name !== null && MEMBER_EXPRESSION_TABLE.some(x => isText(cowDeref_U8s(name), x))) {
        const kind = e.kind();
        let property: Span;
        if (kind.kind === ExprKindTag.Dot) property = kind.name.span();
        else if (kind.kind === ExprKindTag.Index) property = kind.index.span();
        else return;
        this.report(cx, LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS, property);
      }
    }
    if (cx.state.methods.length === 0) return;
    const name = getPropertyName(e, nodeScope({ kind: NodeKind.Expr, value: e }));
    if (name === null) return;
    const json = jsonGet(settings(cx.base.file), letters("es-x"));
    let x: boolean | null;
    if (json !== null) {
      const f = (it: Json): boolean | null => {
        const json = jsonGet(it, letters("aggressive"));
        if (json === null) return null;
        return jsonAsBool(json);
      };
      x = f(json);
    } else {
      x = null;
    }
    const isAggressive = x === true;
    let objectType: string | null | undefined = undefined;
    let reported: usize = USIZE_MAX;
    for (const method of active.methods.all()) {
      if (!isText(cowDeref_U8s(name), method[0])) continue;
      const [, feature, class_] = method;
      // Each rule reports a member access only once.
      if (feature === reported) continue;
      if (objectType === undefined) objectType = cx.state.types.getType(obj2);
      const found = defined(objectType);
      if (found !== null ? found === class_ : isAggressive) {
        reported = feature;
        this.report(cx, feature, e.span());
      }
    }
  }

  superKeyword(this: Pinned<EsSyntax>, e: Expr, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    // The enclosing function, skipping arrow functions.
    const func = cx.state.enclosingNonArrowFunction.find({ kind: NodeKind.Expr, value: e }, (given, parent) => {
      const it = nodeAsFunc(parent);
      return it !== null && isFunction(it) && !it.isArrow() ? it : null;
    });
    if (func !== null) {
      const owner = func.owner();
      if (owner.kind === NodeKind.Expr) {
        const owner2 = owner.value;
        const parent = owner2.parent();
        if (parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Method) this.report(cx, OBJECT_SUPER_PROPERTIES, e.span());
      }
    }
  }

  functionDeclaration(this: Pinned<EsSyntax>, stmt: Stmt, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Fn) return;
    const func = kind.value;
    const stmtParent = stmt.parent();
    if (stmtParent.kind !== NodeKind.Stmt) return;
    const parent = stmtParent.value;
    if (!func.hasBody()) return;
    const span = stmt.spanWithoutExport();
    switch (parent.tag()) {
      case StmtTag.Block:
        this.reportWithStrictMode(cx, BLOCK_SCOPED_FUNCTIONS, span, { kind: NodeKind.Func, value: func });
        return;
      case StmtTag.If:
        this.report(cx, FUNCTION_DECLARATIONS_IN_IF_STATEMENT_CLAUSES_WITHOUT_BLOCK, span);
        return;
      case StmtTag.Labeled:
        this.report(cx, LABELLED_FUNCTION_DECLARATIONS, parent.span());
        return;
      default:
        return;
    }
  }

  forInOrOf(this: Pinned<EsSyntax>, stmt: Stmt, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const kind = stmt.kind();
    let left: Stmt;
    if (kind.kind === StmtKindTag.ForOf) {
      const { left: left2, isAwait } = kind;
      this.report(cx, FOR_OF_LOOPS, stmt.span());
      if (isAwait) {
        this.reportFromListener(cx, ASYNC_ITERATION, stmt.span(), listener(NODE, 1n, 1n));
        if (!isInFunction({ kind: NodeKind.Stmt, value: stmt }, cx.state.enclosingFunction)) this.report(cx, TOP_LEVEL_AWAIT, stmt.span());
      }
      left = left2;
    } else if (kind.kind === StmtKindTag.ForIn) {
      const left2 = kind.left;
      const kind2 = left2.kind();
      if (kind2.kind === StmtKindTag.Var) {
        const declarators = kind2.value;
        const varDecl = declarators.first(VarDecl);
        const init = varDecl !== null ? varDecl.init() : null;
        if (init !== null) this.report(cx, INITIALIZERS_IN_FOR_IN, init.span());
      }
      left = left2;
    } else {
      return;
    }
    const leftKind = left.kind();
    if (leftKind.kind === StmtKindTag.Expr) {
      const target = leftKind.value;
      const tag = target.tag();
      if ((tag === ExprTag.Array || tag === ExprTag.Object) && !target.isParenthesized()) this.report(cx, DESTRUCTURING, target.span());
    }
  }

  tryStatement(this: Pinned<EsSyntax>, stmt: Stmt, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const stmtKind = stmt.kind();
    if (!(stmtKind.kind === StmtKindTag.Try && stmtKind.handler !== null)) return;
    const param = stmtKind.param;
    const handler = stmtKind.handler;
    if (param === null) {
      const clause = stmt.catchClauseSpan();
      if (clause !== null) this.report(cx, OPTIONAL_CATCH_BINDING, clause);
      return;
    }
    if (this.active(cx.state)?.has(SHADOW_CATCH_PARAM) !== true) return;
    const name = param.pat().asIdent();
    if (name === null) return;
    const shadowing = nodeScope({ kind: NodeKind.Pat, value: param.pat() }).variableScope().getName(name);
    if (shadowing === null) return;
    const declarators = cx.state.varDeclarators.getOrInsertWith(shadowing, () => {
      const file = shadowing.file;
      const variable = shadowing.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const declarators2 = pinned(new Vec<VarDecl>());
      for (const item of all) {
        const declaration = newDeclaration(file, item);
        const declarationNode = lintSemanticDeclarationNode(declaration);
        const varDecl =
          declarationNode !== null &&
          declarationNode.kind === NodeKind.VarDecl &&
          declarationKind_586(declaration) === DeclarationKind.Variable
            ? declarationNode.value
            : null;
        if (varDecl === null) continue;
        if (varDecl.varKind() !== VarKind.Var) continue;
        declarators2.push(varDecl);
      }
      sortSliceByKey(declarators2.all(), it => it.bindingSpan().start, u32Cmp);
      return declarators2;
    });
    const handler2 = handler.span();
    const first = partitionPoint(declarators.room, 0, declarators.length, it => it.bindingSpan().start < handler2.start);
    const all = declarators.all();
    const shadowed = pinned(new Vec<Span>(64));
    for (let i = first; i < all.length; i++) {
      const item = all[i];
      if (!(item.bindingSpan().start < handler2.end)) break;
      if (!handler2.contains(item.bindingSpan())) continue;
      shadowed.push(item.spannedSpan());
    }
    for (const declarator of shadowed.all()) this.report(cx, SHADOW_CATCH_PARAM, declarator);
  }

  number(this: Pinned<EsSyntax>, literal: Literal, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const raw = literal.text();
    const span = literal.span;
    if (containsChar(raw, ch("_"))) this.report(cx, NUMERIC_SEPARATORS, span);
    if (literal.isBigint()) {
      this.report(cx, BIGINT, span);
      return;
    }
    if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("b") || raw[1] === ch("B"))) {
      this.report(cx, BINARY_NUMERIC_LITERALS, span);
      return;
    }
    if (raw.length >= 2 && raw[0] === ch("0") && (raw[1] === ch("o") || raw[1] === ch("O"))) this.report(cx, OCTAL_NUMERIC_LITERALS, span);
  }

  /** U+2028 and U+2029 in a string. */
  string(this: Pinned<EsSyntax>, literal: Literal, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const raw = literal.text();
    let from: usize = 0;
    for (;;) {
      const found = indexOf(cut(raw, from), letters("\xe2\x80"));
      if (found === null) break;
      const at = from + found;
      from = at + 2;
      let count = 0;
      for (let i = at - 1; i >= 0; i--) {
        if (raw[i] !== ch("\\")) break;
        count++;
      }
      const at2 = at + 2;
      if (at2 < raw.length && (raw[at2] === 168 || raw[at2] === 169) && count % 2 === 0) {
        const offset = (literal.span.start + (at >>> 0)) >>> 0;
        this.reportWith(cx, JSON_SUPERSET, Span.empty(offset), null, true, listenerOf(JSON_SUPERSET));
      }
    }
  }

  /** `null` means the pattern or the flags aren't statically known. */
  regexp(
    this: Pinned<EsSyntax>,
    cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>,
    at: Span,
    pattern: Bytes | null,
    flags: Bytes | null,
  ): void {
    const active = this.active(cx.state);
    if (active === null) return;
    const all: Lasting<[usize, u8][]> = [
      [REGEXP_D_FLAG, ch("d")],
      [REGEXP_S_FLAG, ch("s")],
      [REGEXP_U_FLAG, ch("u")],
      [REGEXP_V_FLAG, ch("v")],
      [REGEXP_Y_FLAG, ch("y")],
    ];
    for (const [feature, flag] of all) if (flags !== null && containsChar(flags, flag)) this.report(cx, feature, at);
    // Everything the checks below look for starts with one of these.
    const pattern2 = pattern ?? NOTHING;
    if (!active.hasRegexpPattern() || !REGEXP_TABLE.some(x => contains(pattern2, x))) return;
    const mode = new Mode(flags !== null && containsChar(flags, ch("u")), false);
    const found: Gc<Ref<Pinned<Pattern>>> = new Ref<Pinned<Pattern>>(Pattern.default());
    const result = failureOf(
      () => validatePattern(pattern2, mode, Options.default(), new NNoUnsupportedFeaturesEsSyntaxPatternAsHandler(found.value)),
      ThrownValidatorSyntaxError,
    );
    if (result instanceof ThrownValidatorSyntaxError) return;
    const all2: [[usize, boolean], [usize, boolean], [usize, boolean]] = [
      [REGEXP_LOOKBEHIND_ASSERTIONS, found.value.hasLookbehind],
      [REGEXP_NAMED_CAPTURE_GROUPS, found.value.hasNamedGroup],
      [REGEXP_UNICODE_PROPERTY_ESCAPES, found.value.hasPropertyEscape],
    ];
    const count = Math.min(REGEXP_TABLE_2.length, 5);
    for (const [feature, isFound] of [all2[0], all2[1], all2[2]] as const) if (isFound) this.report(cx, feature, at);
    for (let i = 0; i < count; i++) {
      const feature = REGEXP_TABLE_2[i];
      const isFound = found.value.hasPropertyOfYear[i];
      if (isFound) this.report(cx, feature, at);
    }
  }

  modules(this: Pinned<EsSyntax>, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const bodies = pinned(new Vec<List<Stmt>>(80));
    bodies.push(astBody(cx.base.file));
    while (bodies.length > 0) {
      const body = bodies.pop();
      this.modulesIn(cx, body, bodies);
    }
  }

  /** Appends the bodies of the namespaces in `body` to `namespaces`. */
  modulesIn(
    this: Pinned<EsSyntax>,
    cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>,
    body: List<Stmt>,
    namespaces: Pinned<Vec<List<Stmt>>>,
  ): void {
    for (const stmt of body.each(Stmt)) {
      const names = pinned(new Vec<Span | null>(64));
      const kind = stmt.kind();
      let span: Span | null;
      switch (kind.kind) {
        case StmtKindTag.Import: {
          const import_ = kind.value;
          for (const importSpec of import_.named().each(ImportSpec)) {
            const name = importSpec.imported();
            names.push(name.isString() ? name.span() : null);
          }
          span = stmt.span();
          break;
        }
        case StmtKindTag.ExportNamed: {
          const export_ = kind.value;
          for (const it of export_.items().each(ExportSpec)) {
            const name = it.local();
            const span = name.isString() ? name.span() : null;
            const name2 = it.exported();
            const all: Lasting<(Span | null)[]> = [span, name2.isString() ? name2.span() : null];
            for (const item of all) names.push(item);
          }
          span = stmt.span();
          break;
        }
        case StmtKindTag.ExportStar: {
          const alias = kind.alias;
          if (alias !== null) this.report(cx, EXPORT_NS_FROM, stmt.span());
          names.push(alias !== null ? (alias.isString() ? alias.span() : null) : null);
          span = stmt.span();
          break;
        }
        case StmtKindTag.ExportDefault:
          span = stmt.span();
          break;
        case StmtKindTag.Module: {
          const module = kind.value;
          namespaces.push(module.innermost().body());
          span = stmt.exportSpan();
          break;
        }
        default:
          span = stmt.exportSpan();
      }
      if (span !== null) this.report(cx, MODULES, span);
      for (const name of names.all()) {
        if (name === null) continue;
        this.report(cx, ARBITRARY_MODULE_NAMESPACE_NAMES, name);
      }
    }
  }

  /** `\u{1F600}` in a name, a string or a template. */
  unicodeCodepointEscapes(this: Pinned<EsSyntax>, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>): void {
    const iterator = pinned(tokens(cx.base.file));
    for (let token = iterator.next(); token !== null; token = iterator.next()) {
      const kind = token.raw.kind;
      let isText: boolean;
      switch (kind) {
        case TokenKind.Identifier:
        case TokenKind.Keyword:
        case TokenKind.String:
        case TokenKind.Template:
        case TokenKind.PrivateIdentifier:
          isText = true;
          break;
        default:
          isText = false;
      }
      const text = token.text();
      if (!isText || !contains(text, letters("\\u{"))) continue;
      let from: usize = 0;
      for (;;) {
        const found = indexOf(cut(text, from), letters("\\u{"));
        if (found === null) break;
        const at = from + found;
        from = at + 3;
        let count = 0;
        for (let i = from; i < text.length; i++) {
          if (!isAsciiHexDigit(text[i])) break;
          count++;
        }
        let count2 = 0;
        for (let i = at - 1; i >= 0; i--) {
          if (text[i] !== ch("\\")) break;
          count2++;
        }
        if (count > 0) {
          const at2 = from + count;
          if (at2 < text.length && text[at2] === ch("}") && count2 % 2 === 0) {
            const start = (token.raw.start + (at >>> 0)) >>> 0;
            this.report(cx, UNICODE_CODEPOINT_ESCAPES, Span.new(start, (((start + 4) >>> 0) + (count >>> 0)) >>> 0));
          }
        }
      }
    }
  }

  subclassingBuiltins(this: Pinned<EsSyntax>, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>, tracker: ReferenceTracker): void {
    if (!cx.base.file.hasClasses()) return;
    for (const item of tracker.iterateGlobalReferences(new TraceMapAsTrace(boxed(BUILTINS))).all()) {
      const e = item.expr();
      if (e !== null) {
        const parent = e.parent();
        if (parent.kind === NodeKind.Class && parent.value.extends()?.eq2(e) === true) this.report(cx, SUBCLASSING_BUILTINS, item.span);
      }
    }
  }

  errorCause(this: Pinned<EsSyntax>, cx: Pinned<Cx<Pinned<EsSyntax>, Pinned<State>>>, tracker: ReferenceTracker): void {
    // The `super` calls that pass the option, each with its class.
    const subclasses = pinned(new Vec<[Class, Expr, [boolean, boolean]]>());
    for (const item of cx.base.file.exprsOf(ExprTag.Super)) {
      const e = groupedExpr(cx.base.file, item);
      const parent = e.parent();
      if (parent.kind === NodeKind.Expr) {
        const superCall = parent.value;
        const kind = superCall.kind();
        if (kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          if (call.callee().eq2(e)) {
            const at = 1;
            const iterator: Pinned<Iter<Expr>> = call.args().iter();
            let found: boolean = false;
            let count = 0;
            while (count < at) {
              const next: Expr | null = iterator.next(Expr);
              if (next === null) break;
              count++;
              if (next.tag() === ExprTag.Spread) {
                found = true;
                break;
              }
            }
            let holds: boolean;
            if (found) {
              holds = false;
            } else {
              const args = call.args().get(at, Expr);
              const exprKind = args !== null ? args.kind() : null;
              if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) {
                holds = false;
              } else {
                const properties = exprKind.value;
                let holds2: boolean = false;
                for (const it of properties.each(Prop)) {
                  if (it.kind() !== PropKind.Spread) {
                    const cow = getPropertyName_DeclProp(it, nodeScope({ kind: NodeKind.Prop, value: it }));
                    if (cow !== null && isText(cowDeref_U8s(cow), "cause")) {
                      holds2 = true;
                      break;
                    }
                  }
                }
                holds = holds2;
              }
            }
            const at3 = 2;
            const args: Pinned<Iter<Expr>> = call.args().iter();
            let found2: boolean = false;
            let count2 = 0;
            while (count2 < at3) {
              const next: Expr | null = args.next(Expr);
              if (next === null) break;
              count2++;
              if (next.tag() === ExprTag.Spread) {
                found2 = true;
                break;
              }
            }
            let holds2: boolean;
            if (found2) {
              holds2 = false;
            } else {
              const args = call.args().get(at3, Expr);
              const exprKind = args !== null ? args.kind() : null;
              if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) {
                holds2 = false;
              } else {
                const properties = exprKind.value;
                let holds: boolean = false;
                for (const it of properties.each(Prop)) {
                  if (it.kind() !== PropKind.Spread) {
                    const cow = getPropertyName_DeclProp(it, nodeScope({ kind: NodeKind.Prop, value: it }));
                    if (cow !== null && isText(cowDeref_U8s(cow), "cause")) {
                      holds = true;
                      break;
                    }
                  }
                }
                holds2 = holds;
              }
            }
            if (!(holds === false && holds2 === false)) {
              const class_ = nodeEnclosingClass({ kind: NodeKind.Expr, value: superCall });
              if (class_ !== null && class_.extends() !== null) subclasses.push([class_, superCall, [holds, holds2]]);
            }
          }
        }
      }
    }
    sortSliceByKey(subclasses.all(), it => it[1].span().start, u32Cmp);
    // The first such call per `extends` expression: [for a plain error, for `AggregateError`].
    const firstOfSubclass: [Pinned<IdMap<Expr, Expr>>, Pinned<IdMap<Expr, Expr>>] = [
      pinned(IdMap.default<Expr, Expr>(() => HashMap.default2<u32, Expr, typeof ManualsOfU32>(ManualsOfU32))),
      pinned(IdMap.default<Expr, Expr>(() => HashMap.default2<u32, Expr, typeof ManualsOfU32>(ManualsOfU32))),
    ];
    const classs = subclasses.all();
    for (const [class_, superCall, found] of classs) {
      for (const isAggregateError of [false, true] as const) {
        if (at2(found, bitOf(isAggregateError))) {
          const extended = class_.extends();
          if (extended !== null) at2(firstOfSubclass, bitOf(isAggregateError)).ids.getOrInsertWithVec(extended.id, () => superCall);
        }
      }
    }
    for (const item of tracker.iterateGlobalReferences(new TraceMapAsTrace(boxed(ERRORS))).all()) {
      const node = item.expr();
      if (node === null) continue;
      const isAggregateError = isSameList(item.path.all(), ["AggregateError"], (x, y) => x === y);
      const superCall = at2(firstOfSubclass, bitOf(isAggregateError)).get(node);
      let reported: Expr | null;
      if (superCall !== null) {
        reported = superCall;
      } else {
        let expr: Expr | null | undefined;
        if (item.kind === EslintUtilsReferenceTrackerReferenceKind.Construct || node.tag() === ExprTag.New) {
          const call = item.getCall();
          let call2: Call | null;
          if (call !== null) {
            // `isConstructCallWithCauseOption`, for a `new` expression or a `super` call.
            const at = isAggregateError ? 2 : 1;
            const iterator: Pinned<Iter<Expr>> = call.args().iter();
            let found: boolean = false;
            let count = 0;
            while (count < at) {
              const next: Expr | null = iterator.next(Expr);
              if (next === null) break;
              count++;
              if (next.tag() === ExprTag.Spread) {
                found = true;
                break;
              }
            }
            let holds: boolean;
            if (found) {
              holds = false;
            } else {
              const args = call.args().get(at, Expr);
              const exprKind = args !== null ? args.kind() : null;
              if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) {
                holds = false;
              } else {
                const properties = exprKind.value;
                let holds2: boolean = false;
                for (const it of properties.each(Prop)) {
                  if (it.kind() !== PropKind.Spread) {
                    const cow = getPropertyName_DeclProp(it, nodeScope({ kind: NodeKind.Prop, value: it }));
                    if (cow !== null && isText(cowDeref_U8s(cow), "cause")) {
                      holds2 = true;
                      break;
                    }
                  }
                }
                holds = holds2;
              }
            }
            call2 = holds ? call : null;
          } else {
            call2 = null;
          }
          expr = call2 !== null ? node : null;
        } else {
          expr = undefined;
        }
        reported = expr !== undefined ? expr : null;
      }
      if (reported !== null) this.report(cx, ERROR_CAUSE, reported.span());
    }
  }
}

const NOT_SUPPORTED_TILL: Message = Message.new(
  "not-supported-till",
  "'{{featureName}}' is not supported until Node.js {{supported}}. The configured version range is '{{version}}'.",
);

const NOT_SUPPORTED_YET: Message = Message.new(
  "not-supported-yet",
  "'{{featureName}}' is not supported in Node.js. The configured version range is '{{version}}'.",
);

/** A pending report. All of them are emitted at the end. */
class Found implements Value {
  constructor(
    readonly at: Span,
    readonly isPosition: boolean,
    readonly feature: usize,
    readonly supported: string,
    /** The sort key among reports that start at the same offset. */
    readonly rank: u64,
  ) {}
}

export class State implements Value {
  constructor(
    /** The index in `EsSyntax.known` of the file's version range. */
    readonly known: usize,
    /** Used instead if that cache was full. */
    readonly own: Pinned<Active> | null,
    readonly found: Inline<Pinned<Vec<Found>>>,
    /** Set once the remaining checks are the ones that eslint-plugin-es-x's rules run on `Program:exit`. */
    public isInProgramExit: boolean,
    /** The names in `Active.methods` that the file may mention. */
    readonly methods: Inline<Pinned<Vec<Name>>>,
    readonly types: Inline<Pinned<ExpressionTypes>>,
    /** The `var` declarators of variables that share a name with a `catch` clause's parameter, in source order. */
    readonly varDeclarators: Inline<Pinned<IdMap<SemanticSymbol, Pinned<Vec<VarDecl>>>>>,
    /** Caches for a node's enclosing function and its enclosing non-arrow function. */
    readonly enclosingFunction: Inline<Pinned<AncestorMemo<true>>>,
    readonly enclosingNonArrowFunction: Inline<Pinned<AncestorMemo<Func>>>,
  ) {}

  moved(): State {
    return new State(
      this.known,
      this.own,
      this.found.moved(),
      this.isInProgramExit,
      this.methods.moved(),
      this.types.moved(),
      this.varDeclarators.moved(),
      this.enclosingFunction.moved(),
      this.enclosingNonArrowFunction.moved(),
    );
  }
}

/** ECMAScript 3's reserved words. */
const KEYWORDS: Lasting<string[]> = [
  "abstract",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "double",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "final",
  "finally",
  "float",
  "for",
  "function",
  "goto",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "int",
  "interface",
  "long",
  "native",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "short",
  "static",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "transient",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "volatile",
  "while",
  "with",
];

function isKeyword(name: Name): boolean {
  "use inline";
  return !(searchBy(KEYWORDS, it => orderOfTextAndBytes(it, name.bytes())) instanceof ThrownUsize);
}

/** ESLint's `:function` */
function isFunction(func: Func): boolean {
  let hasBody = func.hasBody();
  if (hasBody) {
    switch (func.kind()) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        hasBody = true;
        break;
      default:
        hasBody = false;
    }
  }
  return hasBody;
}

function isInFunction(node: Node, known: Pinned<AncestorMemo<true>>): boolean {
  return (
    known.find(node, (given, parent) => {
      return parent.kind === NodeKind.Func && isFunction(parent.value) ? true : null;
    }) !== null
  );
}

/** Returns the `,` before the token at `close`, if there is one. */
function commaBefore(file: File, close: u32): Span | null {
  const end = endOfTokenBefore(file, close);
  return end > 0 && holdsFor(end - 1, at => at < file.hir.text.length && file.hir.text[at] === ch(","))
    ? Span.new((end - 1) >>> 0, end)
    : null;
}

/** Returns the `?.` after `before`. */
function questionDot(file: File, before: Expr): Span {
  const start = skipTrivia(file.hir.text, before.outerSpan().end);
  return Span.new(start, (start + 2) >>> 0);
}

/**
 * Encodes a listener as a sort key. ESLint calls an outer node's listeners first. For the same node it orders them by
 * selector specificity: attribute count, then node type count.
 */
function listener(depth: u64, attributes: u64, kinds: u64): u64 {
  "use inline";
  return wrapU64(depth << 8n) | wrapU64(attributes << 4n) | kinds;
}

/** A listener on a node that encloses or precedes the reported one. */
const OUTER: u64 = 0n;

/** A listener on a property, which can have the same span as its value. */
const PROPERTY: u64 = 1n;

const NODE: u64 = 2n;

/** A listener on a node inside the reported one. */
const INNER: u64 = 3n;

const NODE_EXIT: u64 = 4n;

const PROGRAM_EXIT: u64 = 5n;

/**
 * Returns the listener that reports `feature`. Only accurate where it matters, which is when something else can be
 * reported at the same offset.
 */
function listenerOf(feature: usize): u64 {
  switch (feature) {
    case CLASS_FIELDS:
    case SHADOW_CATCH_PARAM:
      return listener(OUTER, 0n, 0n);
    case KEYWORD_PROPERTIES:
      return listener(PROPERTY, 0n, 1n);
    case COMPUTED_PROPERTIES:
      return listener(PROPERTY, 1n, 2n);
    case PROPERTY_SHORTHANDS:
      return listener(PROPERTY, 2n, 3n);
    case ACCESSOR_PROPERTIES:
      return listener(PROPERTY, 4n, 4n);
    case BLOCK_SCOPED_FUNCTIONS:
      return listener(NODE, 0n, 2n);
    case TEMPLATE_LITERALS:
      return listener(NODE, 0n, 3n);
    case MODULES:
    case TRAILING_COMMAS:
      return listener(NODE, 0n, 4n);
    case DESTRUCTURING:
      return listener(NODE, 0n, 8n);
    case ASYNC_FUNCTIONS:
    case GENERATORS:
      return listener(NODE, 1n, 0n);
    case EXPORT_NS_FROM:
    case REGEXP_D_FLAG:
    case REGEXP_LOOKBEHIND_ASSERTIONS:
    case REGEXP_NAMED_CAPTURE_GROUPS:
    case REGEXP_S_FLAG:
    case REGEXP_U_FLAG:
    case REGEXP_UNICODE_PROPERTY_ESCAPES:
    case REGEXP_UNICODE_PROPERTY_ESCAPES_2019:
    case REGEXP_UNICODE_PROPERTY_ESCAPES_2020:
    case REGEXP_UNICODE_PROPERTY_ESCAPES_2021:
    case REGEXP_UNICODE_PROPERTY_ESCAPES_2022:
    case REGEXP_UNICODE_PROPERTY_ESCAPES_2023:
    case REGEXP_V_FLAG:
    case REGEXP_Y_FLAG:
      return listener(NODE, 1n, 1n);
    case TOP_LEVEL_AWAIT:
      return listener(NODE, 1n, 2n);
    case ASYNC_ITERATION:
      return listener(NODE, 2n, 0n);
    case PRIVATE_IN:
      return listener(NODE, 2n, 2n);
    case FUNCTION_DECLARATIONS_IN_IF_STATEMENT_CLAUSES_WITHOUT_BLOCK:
      return listener(NODE, 2n, 4n);
    case INITIALIZERS_IN_FOR_IN:
      return listener(NODE, 3n, 3n);
    case ARBITRARY_MODULE_NAMESPACE_NAMES:
      return listener(NODE, 4n, 8n);
    case MALFORMED_TEMPLATE_LITERALS:
      return listener(INNER, 0n, 0n);
    case ARROW_FUNCTIONS:
      return listener(NODE_EXIT, 0n, 0n);
    default:
      return listener(NODE, 0n, 1n);
  }
}

/** `State.methods` */
function methodsIn(active: Pinned<Active>, file: File): Vec<Name> {
  const all = active.methodNames.all();
  const vec = pinned(new Vec<Name>(96));
  for (const item of all) {
    if (!mentionsBit(file, item[1])) continue;
    vec.push(fileNameOf(file, item[0]));
  }
  return vec.moved();
}

const REGEXP: TraceMap = TraceMap.new([["RegExp", TRACE_MAP_EMPTY_Unit.withCall(true).withConstruct(true)]]);

const BUFFERS: TraceMap = TraceMap.new([
  ["ArrayBuffer", TRACE_MAP_EMPTY_Unit.withConstruct(true)],
  ["SharedArrayBuffer", TRACE_MAP_EMPTY_Unit.withConstruct(true)],
]);

/** The pattern features that the regular expression rules look for. */
class Pattern implements Value {
  constructor(
    public hasLookbehind: boolean,
    public hasNamedGroup: boolean,
    public hasPropertyEscape: boolean,
    /** For each year from 2019 on: true if there's a `\p{..}` with a property added that year. */
    readonly hasPropertyOfYear: Inline<Lasting<boolean[]>, 5>,
  ) {}

  static default(): Pattern {
    "use inline";
    const pair: [boolean, boolean, boolean, boolean, boolean] = [false, false, false, false, false];
    return new Pattern(
      /* hasLookbehind */ false,
      /* hasNamedGroup */ false,
      /* hasPropertyEscape */ false,
      /* hasPropertyOfYear */ [pair[0], pair[1], pair[2], pair[3], pair[4]],
    );
  }

  onLookaroundAssertionEnter(this: Pinned<Pattern>, given: u32, isLookbehind: boolean, given2: boolean): void {
    this.hasLookbehind ||= isLookbehind;
  }

  onCapturingGroupEnter(this: Pinned<Pattern>, given: u32, name: Bytes | null): void {
    this.hasNamedGroup ||= name !== null && name.length !== 0;
  }

  onBackreference(this: Pinned<Pattern>, given: u32, given2: u32, reference: RegexAstReference): void {
    this.hasNamedGroup ||= reference.kind === RegexAstReferenceKind.Name;
  }

  onUnicodePropertyCharacterSet(
    this: Pinned<Pattern>,
    given: u32,
    given2: u32,
    key: Bytes,
    value: Bytes | null,
    given3: boolean,
    given4: boolean,
  ): void {
    this.hasPropertyEscape = true;
    const all = this.hasPropertyOfYear;
    for (let i = 0; i < 5; i++) {
      const [scripts, binary] = ON_UNICODE_PROPERTY_CHARACTER_SET_TABLE[i];
      let holds: boolean;
      if (value !== null && value.length !== 0) {
        holds = isText(key, "Script") || isText(key, "Script_Extensions") || isText(key, "sc") || isText(key, "scx");
        if (holds) holds = !(searchBy(scripts, it => orderOfTextAndBytes(it, value)) instanceof ThrownUsize);
      } else {
        holds = !(searchBy(binary, it => orderOfTextAndBytes(it, key)) instanceof ThrownUsize);
      }
      all[i] ||= holds;
    }
  }
}

const READ: TraceMap = TRACE_MAP_EMPTY_Unit.withRead(true);

const BUILTINS: TraceMap = TraceMap.new([
  ["Array", READ],
  ["Boolean", READ],
  ["Error", READ],
  ["RegExp", READ],
  ["Function", READ],
  ["Map", READ],
  ["Number", READ],
  ["Promise", READ],
  ["Set", READ],
  ["String", READ],
]);

const ERROR: TraceMap = TRACE_MAP_EMPTY_Unit.withConstruct(true).withRead(true);

const ERRORS: TraceMap = TraceMap.new([
  ["Error", ERROR],
  ["EvalError", ERROR],
  ["RangeError", ERROR],
  ["ReferenceError", ERROR],
  ["SyntaxError", ERROR],
  ["TypeError", ERROR],
  ["URIError", ERROR],
  ["AggregateError", ERROR],
]);
