"use on demand";
"use among threads";
import { type Bytes, NOTHING, isAsciiUpper, isText, startsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Vec, pinned, reversePart, roomy } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters, u64 } from "dough";
import { type B, BArray, BKind, BObject, Identifier, Missing as AstBMissing, Property as AstBProperty } from "../../ast/b.ts";
import { Binding } from "../../ast/binding.ts";
import {
  Arrow,
  Await,
  BigInt,
  Binary,
  Call as ECall,
  CallKind,
  CallUnwrap,
  Dot,
  EArray,
  EFunction,
  type ENumber,
  EObject,
  ERegExp,
  EString,
  If as AstEIf,
  Import,
  ImportMeta,
  Index,
  Missing as AstEMissing,
  New,
  Null,
  type PrivateIdentifier,
  Spread,
  Super,
  Template as ETemplate,
  TemplateContentsKind,
  TemplatePart,
  TemplateTag,
  This,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
  Unary,
  Yield,
  callKindOf,
  newNumber,
} from "../../ast/e.ts";
import {
  EXPR_EMPTY,
  Expr as AstExprExpr,
  booleanIntoDataStore,
  newTargetIntoDataStore,
  numberIntoDataStore,
  privateIdentifierIntoDataStore,
} from "../../ast/expr.ts";
import {
  Arg,
  Class as AstGClass,
  ClassStaticBlock,
  Decl as GDecl,
  Fn,
  FnBody as GFnBody,
  Property as AstGProperty,
  PropertyKind,
} from "../../ast/g.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  FlagsFunction,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  Property as AstProperty,
  RANGE_NONE,
  REF_NONE,
  RefTag,
  newRef,
} from "../../ast/index.ts";
import {
  ArrayBinding,
  Case as NodesCase,
  Catch,
  Finally,
  ImportItemStatus,
  LocRef,
  OptionalChain,
  storeRefFromBump,
} from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import {
  Block,
  Break,
  Class as AstSClass,
  Continue,
  Debugger,
  Directive,
  DoWhile,
  Enum,
  ExportClause,
  For,
  ForIn,
  ForOf,
  If as AstSIf,
  Kind as AstSKind,
  Label,
  Local,
  LocalOrigin,
  Namespace,
  Return,
  SEmpty,
  SExpr,
  SFunction,
  Switch,
  Throw,
  Try,
  TypeScript,
  While,
  With,
} from "../../ast/s.ts";
import { Stmt } from "../../ast/stmt.ts";
import { AstSymbol, INVALID_CHUNK_INDEX, INVALID_NESTED_SCOPE_SLOT, Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { astAllocVec, astAllocVecWithCapacity } from "../../bun-alloc/index.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { i32Cmp } from "../../common/answers.ts";
import { OfConvertNamedAndNameName, OfUsize } from "../../common/manuals.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import {
  type Class as AstDeclClass,
  FnBodyKind,
  type Func,
  type Key,
  KeyKindTag,
  Member,
  Param,
  Prop,
  jsxNamespaceAndName,
} from "../ast/decl.ts";
import { type Call as AstExprCall, Expr as LintAstExprExpr, ExprKindTag, type Jsx, type Template as AstExprTemplate } from "../ast/expr.ts";
import { type List, slice } from "../ast/index.ts";
import type { Ident, Name } from "../ast/name.ts";
import { nodeAsExpr, nodeEnclosingFunction } from "../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../ast/pat.ts";
import { Case as AstStmtCase, Stmt as LintAstStmtStmt, StmtKindTag, VarDecl } from "../ast/stmt.ts";
import { type Node, NodeKind, walkNode2 } from "../ast/walk.ts";
import { Flavor } from "./compile.ts";
import type { File } from "../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../semantic/index.ts";
import { Span } from "../span.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { type FxHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type VariableBinding, VariableBindingKind } from "../../react-compiler/hir/index.ts";
import type { Decl as SemaBindDecl } from "../../sema/bind/index.ts";
import { BinOp, Chain, FnKind, MemberKind, PropKind, UnOp, VarKind } from "../../sema/hir.ts";

const BINARY_OP_TABLE: Inline<Lasting<Code[]>, 26> = [
  11, 12, 13, 14, 15, 16, 23, 24, 25, 34, 33, 35, 17, 18, 19, 20, 26, 27, 28, 29, 21, 22, 32, 31, 30, 36,
];

const FBT_TAGS: [string, string, string] = ["enum", "plural", "pronoun"];

const NAME_AT_TABLE: Lasting<string[]> = [FBT_TAGS[0], FBT_TAGS[1], FBT_TAGS[2]];

const UNARY_OP_TABLE: Inline<Lasting<Code[]>, 11> = [0, 1, 2, 3, 5, 4, 6, 8, 7, 10, 9];

export function namedEq(self: Named, other: Named): boolean {
  return self === other;
}

/** Why a function couldn't be converted. */
export const enum ConvertError {
  /** Not enough stack left on this thread. */
  TooDeep,
  /**
   * Upstream's lowering throws an error without a location for a `this` parameter, and the
   * ESLint plugin drops it.
   */
  ThisParameter,
  /** `using`, which oxlint's compiler silently skips. */
  Using,
}

export const enum RootKind {
  Function,
  Arrow,
}
export type Root =
  { readonly kind: RootKind.Function; readonly value: Pinned<Fn> } | { readonly kind: RootKind.Arrow; readonly value: Pinned<Arrow> };

export class Converted implements Value {
  constructor(
    readonly root: Root,
    readonly spans: Inline<Pinned<Vec<Span>>>,
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    /** For each of `symbols`: true if it's bound outside the function, or not bound at all. */
    readonly isOutside: Inline<Pinned<Vec<boolean>>>,
    readonly importBindings: Inline<Pinned<Vec<[AstRef, VariableBinding]>>>,
    /** The tag of `<>`. */
    readonly fragment: AstRef,
    readonly recorded: Inline<Pinned<Vec<Recorded>>>,
    /** [`Host.typeCasts`](bun_react_compiler::Host::type_casts) */
    readonly casts: Inline<Pinned<Vec<[Loc, Loc]>>>,
    /** [`Host.targetsWithDefaults`](bun_react_compiler::Host::targets_with_defaults) */
    readonly defaults: Inline<Pinned<Vec<[Loc, Loc]>>>,
    /** [`Host.parentheses`](bun_react_compiler::Host::parentheses) */
    readonly parentheses: Inline<Pinned<Vec<[Loc, Loc]>>>,
    readonly wrappedDefaults: Inline<Pinned<Vec<WrappedDefault>>>,
    /** Each `new Date()` and `Date()`, which the tree has as `Date.now()`. In source order. */
    readonly clockReads: Inline<Pinned<Vec<Span>>>,
  ) {}

  /** The range of the node that was given `Loc { start: index }`. */
  spanOf(this: Pinned<Converted>, index: u32): Span | null {
    "use inline";
    return index < this.spans.length ? this.spans.room[index] : null;
  }
}

/** A default value wrapped in parentheses or a cast. oxc's lowering names it after the outermost wrapper. */
export class WrappedDefault implements Value {
  constructor(
    /** The span that Bun's lowering reports, since it doesn't see the wrappers. */
    readonly inner: Span,
    readonly whole: Span,
    readonly kind: string,
  ) {}
}

/** A diagnostic that the flavor's own lowering records and Bun's doesn't. */
export const enum RecordedKind {
  /** A read of a function's implicit `arguments`. */
  ImplicitArguments,
  /** The `import` in `import(..)`. */
  DynamicImport,
  /**
   * JSX as the default of a parameter or in a pattern. Bun's lowering sees a call, which can be
   * evaluated earlier if its operands can.
   */
  DefaultIsJsx,
  /**
   * An `<fbt>` with more than one `<fbt:plural>` in it, at any depth. Bun's lowering sees JSX as
   * a call and knows nothing about fbt.
   */
  DuplicateFbtTags,
}
export type Recorded =
  | { readonly kind: RecordedKind.ImplicitArguments; readonly value: Span }
  | { readonly kind: RecordedKind.DynamicImport; readonly value: Span }
  | { readonly kind: RecordedKind.DefaultIsJsx; readonly span: Span; readonly isFragment: boolean }
  | { readonly kind: RecordedKind.DuplicateFbtTags; readonly tag: string; readonly name: string; readonly tagSpans: Pinned<Vec<Span>> };

/** The `<fbt:enum>`, `<fbt:plural>` and `<fbt:pronoun>` in an `<fbt>`. */
class FbtTags implements Value {
  constructor(
    readonly file: File,
    readonly tag: string,
    /** Upstream searches for the name, which can also be an attribute's. oxc's fork only checks tags. */
    readonly alsoAttributes: boolean,
    readonly tagSpans: Inline<Lasting<Pinned<Vec<Span>>[]>, 3>,
  ) {}

  nameAt(this: Pinned<FbtTags>, start: u32): void {
    const namespaceAndName = jsxNamespaceAndName(this.file, start);
    if (namespaceAndName !== null) {
      const [namespace, name] = namespaceAndName;
      if (isText(slice(this.file, namespace), this.tag)) {
        const at = positionFrom(0, 3, i => isText(slice(this.file, name), NAME_AT_TABLE[i]));
        if (at !== null) this.tagSpans[at].push(Span.new(namespace.start, name.end));
      }
    }
  }

  enter(this: Pinned<FbtTags>, node: Node): void {
    const expr = nodeAsExpr(node);
    const exprKind = expr !== null ? expr.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Jsx)) return;
    const jsx = exprKind.value;
    const tag = jsx.tag();
    if (tag !== null) this.nameAt(tag.span().start);
    if (this.alsoAttributes) {
      for (const attr of jsx.attrs().each(Prop)) this.nameAt(attr.span().start);
    }
  }
}

export function namedHash_149(self: Named, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum Named {
  Global,
  Label,
  Private,
}

class Converter implements Value {
  constructor(
    readonly file: File,
    readonly flavor: Flavor,
    /** The range of the function being compiled. */
    readonly root: Span,
    readonly spans: Inline<Pinned<Vec<Span>>>,
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    readonly isOutside: Inline<Pinned<Vec<boolean>>>,
    readonly importBindings: Inline<Pinned<Vec<[AstRef, VariableBinding]>>>,
    readonly bySymbol: Inline<Pinned<HashMap<usize, AstRef, typeof OfUsize>>>,
    readonly byName: Inline<Pinned<HashMap<[Named, Name], AstRef, typeof OfConvertNamedAndNameName>>>,
    public createElement: AstRef,
    public fragment: AstRef,
    readonly recorded: Inline<Pinned<Vec<Recorded>>>,
    readonly casts: Inline<Pinned<Vec<[Loc, Loc]>>>,
    readonly defaults: Inline<Pinned<Vec<[Loc, Loc]>>>,
    readonly parentheses: Inline<Pinned<Vec<[Loc, Loc]>>>,
    readonly wrappedDefaults: Inline<Pinned<Vec<WrappedDefault>>>,
    readonly clockReads: Inline<Pinned<Vec<Span>>>,
    readonly stack: StackCheck,
  ) {}

  loc(this: Pinned<Converter>, span: Span): Loc {
    "use inline";
    const index = this.spans.length;
    this.spans.push(span);
    return index;
  }

  /** Calls `then` if there's enough stack left to recurse. */
  nested<T>(this: Pinned<Converter>, then: (a: Pinned<Converter>) => T | ThrownConvertError): T | ThrownConvertError {
    "use inline";
    if (isSafeToRecurse(this.stack)) {
      const result = then(this);
      if (result instanceof ThrownConvertError) return result;
      return result;
    }
    return new ThrownConvertError(ConvertError.TooDeep);
  }

  newSymbol(this: Pinned<Converter>, name: Bytes, kind: AstSymbolKind, isOutside: boolean): AstRef {
    const index = this.symbols.length;
    this.symbols.push(
      new AstSymbol(
        name,
        /* namespaceAlias */ null,
        /* link */ REF_NONE,
        /* useCountEstimate */ 0,
        INVALID_CHUNK_INDEX,
        INVALID_NESTED_SCOPE_SLOT,
        kind,
        ImportItemStatus.None,
        /* flags */ 0,
      ),
    );
    this.isOutside.push(isOutside);
    return newRef(index, 0, RefTag.Symbol);
  }

  refOfName(this: Pinned<Converter>, named: Named, name: Name): AstRef {
    const known = this.byName.lookUp([named, name]);
    if (known !== undefined) {
      return known;
    }
    let kind: AstSymbolKind;
    switch (named) {
      case Named.Global:
        kind = AstSymbolKind.Unbound;
        break;
      case Named.Label:
        kind = AstSymbolKind.Label;
        break;
      default:
        kind = AstSymbolKind.PrivateField;
        break;
    }
    const made = this.newSymbol(name.bytes(), kind, true);
    this.byName.insert([named, name], made);
    return made;
  }

  refOfSymbol(this: Pinned<Converter>, symbol: SemanticSymbol): AstRef {
    const known = this.bySymbol.lookUp(symbol.index);
    if (known !== undefined) {
      return known;
    }
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<SemaBindDecl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const symbolFile = symbol.file;
    const symbolVariable = symbol.variable();
    const decls: Lasting<SemaBindDecl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
    let declaration: Declaration | null = null;
    for (const decl of decls) {
      declaration = newDeclaration(symbolFile, decl);
      break;
    }
    const isOutside =
      !this.root.contains(symbol.scope().span()) ||
      (declaration !== null && declaration.kind === DeclarationTag.Fn && this.treatsOwnNameAsOuter(declaration.value));
    const name = symbol.getName().bytes();
    let import_: VariableBinding | null;
    if (declaration !== null && declaration.kind === DeclarationTag.ImportDefault) {
      const declarationImport = declaration.value;
      import_ = { kind: VariableBindingKind.ImportDefault, name, module: declarationImport.spec().bytes() };
    } else if (declaration !== null && declaration.kind === DeclarationTag.ImportNamespace) {
      const declarationImport = declaration.value;
      import_ = { kind: VariableBindingKind.ImportNamespace, name, module: declarationImport.spec().bytes() };
    } else if (declaration !== null && declaration.kind === DeclarationTag.ImportSpec) {
      const spec = declaration.value;
      const module = spec.import().spec().bytes();
      // oxc's compiler knows that this one is just as incompatible as `useVirtualizer`.
      const imported = spec.imported().bytes();
      const imported2 =
        isText(imported, "useWindowVirtualizer") && this.flavor === Flavor.Oxlint && spec.import().spec().is("@tanstack/react-virtual")
          ? letters("useVirtualizer")
          : imported;
      const is = spec.imported().name.is("default");
      import_ = is
        ? { kind: VariableBindingKind.ImportDefault, name, module }
        : { kind: VariableBindingKind.ImportSpecifier, name, module, imported: imported2 };
    } else {
      import_ = null;
    }
    let kind: AstSymbolKind;
    if (import_ !== null) {
      kind = AstSymbolKind.Import;
    } else if (isOutside) {
      // The lowering only needs to know that it isn't a local.
      kind = AstSymbolKind.Other;
    } else if (declaration !== null && declaration.kind === DeclarationTag.Var && declarationIsCatchParameter(declaration)) {
      kind = AstSymbolKind.CatchIdentifier;
    } else if (declaration !== null && declaration.kind === DeclarationTag.Var) {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
        switch (declarationNode.value.varKind()) {
          case VarKind.Var:
            kind = AstSymbolKind.Hoisted;
            break;
          case VarKind.Let:
            kind = AstSymbolKind.Other;
            break;
          default:
            kind = AstSymbolKind.Constant;
            break;
        }
      } else {
        kind = AstSymbolKind.Other;
      }
    } else if (declaration !== null && declaration.kind === DeclarationTag.Param) {
      kind = AstSymbolKind.Hoisted;
    } else if (declaration !== null && declaration.kind === DeclarationTag.Fn && declaration.value.kind() === FnKind.Decl) {
      const func = declaration.value;
      if (func.isAsync() || func.isGenerator()) kind = AstSymbolKind.GeneratorOrAsyncFunction;
      else kind = AstSymbolKind.HoistedFunction;
    } else if (declaration !== null && declaration.kind === DeclarationTag.Class) {
      kind = AstSymbolKind.Class;
    } else if (declaration !== null && declaration.kind === DeclarationTag.Enum) {
      kind = AstSymbolKind.TsEnum;
    } else if (declaration !== null && declaration.kind === DeclarationTag.Module) {
      kind = AstSymbolKind.TsNamespace;
    } else {
      kind = AstSymbolKind.Other;
    }
    const made = this.newSymbol(symbol.getName().bytes(), kind, isOutside);
    if (import_ !== null) {
      const import2 = import_ as VariableBinding;
      this.importBindings.push([made, import2]);
    }
    this.bySymbol.insert(symbol.index, made);
    return made;
  }

  /** Returns what the identifier `expr`, named `name`, refers to. */
  refOfIdentifier(this: Pinned<Converter>, expr: LintAstExprExpr, name: Name): AstRef {
    const symbol = expr.symbol();
    if (symbol !== null) return this.refOfSymbol(symbol);
    if (name.is("arguments") && this.flavor === Flavor.Oxlint) {
      this.recorded.push({ kind: RecordedKind.ImplicitArguments, value: expr.span() });
    }
    return this.refOfName(Named.Global, name);
  }

  declared(this: Pinned<Converter>, symbol: SemanticSymbol | null, name: Name): AstRef {
    "use inline";
    if (symbol !== null) return this.refOfSymbol(symbol);
    // Nothing refers to it.
    return this.newSymbol(name.bytes(), AstSymbolKind.Other, false);
  }

  /**
   * The parameters, whether the last one is a rest parameter, and statements to put at the start
   * of the body.
   */
  args(this: Pinned<Converter>, func: Func): [Lasting<Pinned<Arg>[]>, boolean, Pinned<Vec<Stmt>>] | ThrownConvertError {
    // A `this` parameter is only a type, and oxc's lowering doesn't see it either. Upstream's rejects it.
    if (this.flavor === Flavor.Eslint && func.thisParam() !== null) return new ThrownConvertError(ConvertError.ThisParameter);
    const params = func.params();
    const args = pinned(astAllocVecWithCapacity<Pinned<Arg>>(params.getLen(Param)));
    let hasRest: boolean = false;
    const first = pinned(astAllocVec<Stmt>());
    for (const param of params.each(Param)) {
      hasRest = param.isRest();
      const result = this.arg(param, first);
      if (result instanceof ThrownConvertError) return result;
      args.push(result);
    }
    return [leak(args), hasRest, first];
  }

  arg(this: Pinned<Converter>, param: Param, first: Pinned<Vec<Stmt>>): Pinned<Arg> | ThrownConvertError {
    const result = this.binding(param.pat());
    if (result instanceof ThrownConvertError) return result;
    let binding = result;
    const default_ = this.default(binding, param.pat(), param.default());
    if (default_ instanceof ThrownConvertError) return default_;
    // oxc's lowering destructures a parameter like a declaration, which supports variables that
    // a nested function assigns. Upstream's only does that for an object's `...rest`, and Bun's
    // never does.
    const flavor = this.flavor;
    const kind = param.pat().kind();
    let isDestructuredInBody: boolean;
    if (flavor === Flavor.Oxlint && (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array)) {
      isDestructuredInBody = isAssigned(param.pat());
    } else if (flavor === Flavor.Eslint && kind.kind === PatKindTag.Object) {
      const props = kind.value;
      isDestructuredInBody = props.every(PatProp, it => it.isRest() || !isAssigned(it.value()));
    } else {
      isDestructuredInBody = false;
    }
    if (isDestructuredInBody && !param.isRest() && isAssigned(param.pat()))
      binding = this.destructureInBody(binding, AstSymbolKind.Hoisted, first);
    return new Arg(/* tsDecorators */ [], binding, default_, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone });
  }

  /**
   * Rewrites `({ a }) => ..` as `(t) => { let { a } = t; .. }`. Returns the `t` and adds the
   * declaration to `first`.
   */
  destructureInBody(this: Pinned<Converter>, binding: Binding, kind: AstSymbolKind, first: Pinned<Vec<Stmt>>): Binding {
    const loc = binding.loc;
    const ref = this.newSymbol(letters("t"), kind, false);
    const decls = pinned(astAllocVecWithCapacity<Pinned<GDecl>>(1));
    decls.push(new GDecl(binding, AstExprExpr.initIdentifier(ref, loc)));
    first.push(Stmt.alloc(pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
    return Binding.alloc(pinned(new Identifier(ref)), loc);
  }

  /**
   * The body, with `first` in front, and whether it's an expression. The lowering uses the
   * body's `Loc` as the function's.
   */
  body(this: Pinned<Converter>, func: Func, loc: Loc, first: Pinned<Vec<Stmt>>): [GFnBody, boolean] | ThrownConvertError {
    const isExpression = first.length === 0 && func.body().kind === FnBodyKind.Expr;
    const funcBody = func.body();
    let stmts: Lasting<Stmt[]>;
    switch (funcBody.kind) {
      case FnBodyKind.None:
        stmts = leak(first);
        break;
      case FnBodyKind.Block: {
        const statements = funcBody.value;
        const result = this.stmtsAfter(first, statements);
        if (result instanceof ThrownConvertError) return result;
        stmts = result;
        break;
      }
      case FnBodyKind.Expr: {
        const value = this.expr(funcBody.value);
        if (value instanceof ThrownConvertError) return value;
        first.push(Stmt.alloc(pinned(new Return(value)), value.loc));
        stmts = leak(first);
        break;
      }
    }
    return [new GFnBody(loc, stmts), isExpression];
  }

  /**
   * Upstream's compiler fails on a function expression that refers to itself by name. oxc's
   * doesn't: it treats the name like one from outside.
   */
  treatsOwnNameAsOuter(this: Pinned<Converter>, func: Func): boolean {
    "use inline";
    return this.flavor === Flavor.Oxlint && func.kind() === FnKind.Expr;
  }

  /**
   * The function being compiled keeps its name, because the name determines what kind of
   * function it is.
   */
  dropsOwnName(this: Pinned<Converter>, func: Func): boolean {
    "use inline";
    return this.treatsOwnNameAsOuter(func) && !func.estreeSpan().equals(this.root);
  }

  function(this: Pinned<Converter>, func: Func): Pinned<Fn> | ThrownConvertError {
    const pinned = this.nested((this_: Pinned<Converter>): Pinned<Fn> | ThrownConvertError => {
      const loc = this_.loc(func.estreeSpan());
      const funcName = func.getName();
      const name =
        funcName !== null && this_.dropsOwnName(func)
          ? null
          : funcName !== null
            ? new LocRef(this_.loc(funcName.span()), this_.declared(func.symbol(), funcName.name))
            : null;
      const args = this_.args(func);
      if (args instanceof ThrownConvertError) return args;
      const [args2, hasRest, first] = args;
      const body2 = this_.body(func, loc, first);
      if (body2 instanceof ThrownConvertError) return body2;
      const body = body2[0];
      let flags: u8 = FUNCTION_NONE;
      if (func.isAsync()) flags = (flags | (1 << FlagsFunction.IsAsync)) & 255;
      if (func.isGenerator()) flags = (flags | (1 << FlagsFunction.IsGenerator)) & 255;
      if (hasRest) flags = (flags | (1 << FlagsFunction.HasRestArg)) & 255;
      return new Fn(name, loc, args2, body, /* argumentsRef */ REF_NONE, flags, /* returnTsMetadata */ { kind: MetadataKind.MNone });
    });
    if (pinned instanceof ThrownConvertError) return pinned;
    return pinned;
  }

  arrow(this: Pinned<Converter>, func: Func): Pinned<Arrow> | ThrownConvertError {
    const pinned = this.nested((this_: Pinned<Converter>): Pinned<Arrow> | ThrownConvertError => {
      const loc = this_.loc(func.estreeSpan());
      const args = this_.args(func);
      if (args instanceof ThrownConvertError) return args;
      const [args2, hasRestArg, first] = args;
      const body2 = this_.body(func, loc, first);
      if (body2 instanceof ThrownConvertError) return body2;
      const [body, preferExpr] = body2;
      return new Arrow(args2, body, func.isAsync(), hasRestArg, preferExpr, /* hasReactHooksSuppression */ false);
    });
    if (pinned instanceof ThrownConvertError) return pinned;
    return pinned;
  }

  /** Converts a function expression, an arrow function, or a method's value, at `span`. */
  functionExpr(this: Pinned<Converter>, func: Func, span: Span): AstExprExpr | ThrownConvertError {
    const loc = this.loc(span);
    if (func.isArrow()) {
      const result = this.arrow(func);
      if (result instanceof ThrownConvertError) return result;
      return AstExprExpr.init(result, loc, ownIntoDataStore);
    }
    const result = this.function(func);
    if (result instanceof ThrownConvertError) return result;
    return AstExprExpr.init(pinned(new EFunction(result.moved())), loc, ownIntoDataStore);
  }

  default(this: Pinned<Converter>, binding: Binding, target: Pat, value: LintAstExprExpr | null): AstExprExpr | null | ThrownConvertError {
    if (value === null) return null;
    const whole = this.loc(Span.new(target.span().start, value.span().end));
    this.defaults.push([binding.loc, whole]);
    const kind2 = value.skipTypeWrappers().kind();
    if (kind2.kind === ExprKindTag.Jsx) {
      const jsx = kind2.value;
      this.recorded.push({ kind: RecordedKind.DefaultIsJsx, span: value.span(), isFragment: jsx.isFragment() });
    }
    const converted = this.expr(value);
    if (converted instanceof ThrownConvertError) return converted;
    const kind3 = value.kind();
    let kind: string | null;
    matched: {
      if (this.flavor !== Flavor.Oxlint) {
        kind = null;
        break matched;
      }
      if (value.isParenthesized()) {
        kind = "ParenthesizedExpression";
        break matched;
      }
      switch (kind3.kind) {
        case ExprKindTag.As:
        case ExprKindTag.AsConst:
          if (value.isAngleBracketAssertion()) {
            kind = "TSTypeAssertion";
            break matched;
          }
          kind = "TSAsExpression";
          break matched;
        case ExprKindTag.Satisfies:
          kind = "TSSatisfiesExpression";
          break matched;
        case ExprKindTag.NonNull:
          kind = "TSNonNullExpression";
          break matched;
        case ExprKindTag.Instantiation:
          kind = "TSInstantiationExpression";
          break matched;
      }
      kind = null;
    }
    if (kind !== null) {
      const inner = converted.loc >= 0 ? (converted.loc < this.spans.length ? this.spans.room[converted.loc] : null) : null;
      if (inner !== null) this.wrappedDefaults.push(new WrappedDefault(inner, value.outerSpan(), kind));
    }
    return converted;
  }

  binding(this: Pinned<Converter>, pat: Pat): Binding | ThrownConvertError {
    const result = this.nested((this_: Pinned<Converter>): Binding | ThrownConvertError => {
      const loc = this_.loc(pat.span());
      const kind = pat.kind();
      let binding2: Binding;
      switch (kind.kind) {
        case PatKindTag.Missing:
          binding2 = new Binding(loc, { kind: BKind.BMissing, value: new AstBMissing() });
          break;
        case PatKindTag.Ident: {
          const name = kind.value;
          const ref = this_.declared(pat.symbol(), name);
          binding2 = Binding.alloc(pinned(new Identifier(ref)), loc);
          break;
        }
        case PatKindTag.Array: {
          const elements = kind.value;
          const list = pinned(astAllocVecWithCapacity<Pinned<ArrayBinding>>(elements.getLen(PatElem)));
          let hasSpread: boolean = false;
          for (const element of elements.each(PatElem)) {
            hasSpread = element.isRest();
            const pat = element.pat();
            let binding: Binding;
            let defaultValue: AstExprExpr | null;
            if (pat !== null) {
              const binding2 = this_.binding(pat);
              if (binding2 instanceof ThrownConvertError) return binding2;
              const defaultValue2 = this_.default(binding2, pat, element.default());
              if (defaultValue2 instanceof ThrownConvertError) return defaultValue2;
              binding = binding2;
              defaultValue = defaultValue2;
            } else {
              const loc = this_.loc(element.span());
              const data: B = { kind: BKind.BMissing, value: new AstBMissing() };
              binding = new Binding(loc, data);
              defaultValue = null;
            }
            list.push(new ArrayBinding(binding, defaultValue));
          }
          const array = pinned(new BArray(leak(list), hasSpread, false));
          binding2 = Binding.alloc(array, loc);
          break;
        }
        case PatKindTag.Object: {
          const props = kind.value;
          const properties = pinned(astAllocVecWithCapacity<Pinned<AstBProperty>>(props.getLen(PatProp)));
          for (const prop of props.each(PatProp)) {
            const propKey = prop.key();
            let key: AstExprExpr;
            let flags: u8;
            if (propKey !== null) {
              const result = this_.key(propKey, null);
              if (result instanceof ThrownConvertError) return result;
              key = result[0];
              flags = result[1];
            } else {
              key = EXPR_EMPTY;
              flags = PROPERTY_NONE;
            }
            let flags2: u8 = flags;
            if (prop.isRest()) flags2 = (flags2 | (1 << AstProperty.IsSpread)) & 255;
            const value = this_.binding(prop.value());
            if (value instanceof ThrownConvertError) return value;
            const defaultValue = this_.default(value, prop.value(), prop.default());
            if (defaultValue instanceof ThrownConvertError) return defaultValue;
            properties.push(new AstBProperty(flags2, key, value, defaultValue));
          }
          const object = pinned(new BObject(leak(properties), false, LOC_EMPTY));
          binding2 = Binding.alloc(object, loc);
          break;
        }
      }
      return binding2;
    });
    if (result instanceof ThrownConvertError) return result;
    return result;
  }

  string(this: Pinned<Converter>, value: Bytes, span: Span): AstExprExpr | ThrownConvertError {
    "use inline";
    return AstExprExpr.init(pinned(EString.init(value)), this.loc(span), ownIntoDataStore);
  }

  /** `at` overrides the span of a key that isn't computed. */
  key(this: Pinned<Converter>, key: Key, at: Span | null): [AstExprExpr, u8] | ThrownConvertError {
    const span = at ?? key.innerSpan(this.file);
    const computed = (1 << AstProperty.IsComputed) & 255;
    const kind = key.kind;
    let name: Name;
    switch (kind.kind) {
      case KeyKindTag.Ident:
        name = kind.value;
        break;
      case KeyKindTag.String:
        name = kind.value;
        break;
      case KeyKindTag.Number: {
        const name = kind.value;
        const f = (name: Name): number | null => {
          const bytes = name.bytes();
          if (!isUtf8(bytes)) return null;
          return floatIn(latin1(bytes));
        };
        const value = f(name);
        if (value !== null) return [AstExprExpr.init<ENumber>(newNumber(value), this.loc(span), numberIntoDataStore), PROPERTY_NONE];
        const result = this.string(name.bytes(), span);
        if (result instanceof ThrownConvertError) return result;
        return [result, PROPERTY_NONE];
      }
      case KeyKindTag.Private: {
        const name = kind.value;
        const ref_ = this.refOfName(Named.Private, name);
        return [AstExprExpr.init<PrivateIdentifier>(ref_, this.loc(span), privateIdentifierIntoDataStore), PROPERTY_NONE];
      }
      case KeyKindTag.ComputedString: {
        const name = kind.value;
        const span = key.innerSpan(this.file);
        // oxc's lowering treats it as a non-computed key. Upstream's can't destructure by it.
        const flags = this.flavor === Flavor.Oxlint ? PROPERTY_NONE : computed;
        const result = this.string(name.bytes(), span);
        if (result instanceof ThrownConvertError) return result;
        return [result, flags];
      }
      case KeyKindTag.ComputedNumber: {
        const name = kind.value;
        const span = key.innerSpan(this.file);
        const f = (name: Name): number | null => {
          const bytes = name.bytes();
          if (!isUtf8(bytes)) return null;
          return floatIn(latin1(bytes));
        };
        const value = f(name);
        if (value !== null) return [AstExprExpr.init<ENumber>(newNumber(value), this.loc(span), numberIntoDataStore), computed];
        const result = this.string(name.bytes(), span);
        if (result instanceof ThrownConvertError) return result;
        return [result, computed];
      }
      case KeyKindTag.Computed: {
        const expr = kind.value;
        const result = this.expr(expr);
        if (result instanceof ThrownConvertError) return result;
        return [result, computed];
      }
    }
    const result = this.string(name.bytes(), span);
    if (result instanceof ThrownConvertError) return result;
    return [result, PROPERTY_NONE];
  }

  property(this: Pinned<Converter>, prop: Prop): Pinned<AstGProperty> | ThrownConvertError {
    const kind = prop.kind();
    if (kind === PropKind.Spread) {
      const it = prop.value();
      let expr: AstExprExpr | null;
      if (it !== null) {
        const result = this.expr(it);
        if (result instanceof ThrownConvertError) return result;
        expr = result;
      } else {
        expr = null;
      }
      return new AstGProperty(
        /* initializer */ null,
        PropertyKind.Spread,
        /* flags */ PROPERTY_NONE,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        /* key */ null,
        /* value */ expr,
        { kind: MetadataKind.MNone },
      );
    }
    const propKind = kind as PropKind;
    const isFunction = propKind === PropKind.Method || propKind === PropKind.Getter || propKind === PropKind.Setter;
    // Upstream uses the whole method's span where the lowering has the key's and the function's.
    let key: AstExprExpr | null;
    const propKey = prop.key();
    let flags: u8;
    if (propKey !== null) {
      const result = this.key(propKey, isFunction ? prop.span() : null);
      if (result instanceof ThrownConvertError) return result;
      const [key2, flags2] = result;
      key = key2;
      flags = flags2;
    } else {
      key = null;
      flags = PROPERTY_NONE;
    }
    let flags2: u8 = flags;
    const func = prop.func();
    let value: AstExprExpr | null;
    if (isFunction && func !== null) {
      const functionExpr = this.functionExpr(func, prop.span());
      if (functionExpr instanceof ThrownConvertError) return functionExpr;
      value = functionExpr;
    } else {
      const it = prop.value();
      if (it !== null) {
        const expr = this.expr(it);
        if (expr instanceof ThrownConvertError) return expr;
        value = expr;
      } else {
        value = null;
      }
    }
    const propKind2 = kind as PropKind;
    if (propKind2 === PropKind.Method) flags2 = (flags2 | (1 << AstProperty.IsMethod)) & 255;
    else if (propKind2 === PropKind.Shorthand) flags2 = (flags2 | (1 << AstProperty.WasShorthand)) & 255;
    const propKind3 = kind as PropKind;
    return new AstGProperty(
      /* initializer */ null,
      propKind3 === PropKind.Getter ? PropertyKind.Get : propKind3 === PropKind.Setter ? PropertyKind.Set : PropertyKind.Normal,
      flags2,
      /* classStaticBlock */ null,
      /* tsDecorators */ [],
      key,
      value,
      { kind: MetadataKind.MNone },
    );
  }

  properties(this: Pinned<Converter>, props: List<Prop>): Pinned<Vec<Pinned<AstGProperty>>> | ThrownConvertError {
    const properties = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(props.getLen(Prop)));
    for (const prop of props.each(Prop)) {
      const result = this.property(prop);
      if (result instanceof ThrownConvertError) return result;
      properties.push(result);
    }
    return properties;
  }

  /** The compiler rejects a class, but still looks inside for what it references. */
  class(this: Pinned<Converter>, class_: AstDeclClass): Pinned<AstGClass> | ThrownConvertError {
    const result = this.nested((this_: Pinned<Converter>): Pinned<AstGClass> | ThrownConvertError => {
      const name = class_.getName();
      const className = name !== null ? new LocRef(this_.loc(name.span()), this_.declared(class_.symbol(), name.name)) : null;
      const it = class_.extends();
      let expr: AstExprExpr | null;
      if (it !== null) {
        const result = this_.expr(it);
        if (result instanceof ThrownConvertError) return result;
        expr = result;
      } else {
        expr = null;
      }
      const properties = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(class_.members().getLen(Member)));
      for (const member of class_.members().each(Member)) {
        const property = this_.member(member);
        if (property instanceof ThrownConvertError) return property;
        if (property !== null) properties.push(property.copy());
      }
      const properties2 = leak(properties);
      return new AstGClass(
        /* classKeyword */ RANGE_NONE,
        /* tsDecorators */ [],
        className,
        expr,
        /* bodyLoc */ LOC_EMPTY,
        /* closeBraceLoc */ LOC_EMPTY,
        properties2,
        /* hasDecorators */ false,
        /* shouldLowerStandardDecorators */ false,
        /* assignsFieldsInConstructor */ false,
        /* innerClassRef */ REF_NONE,
      );
    });
    const pinned2 = result;
    if (pinned2 instanceof ThrownConvertError) return pinned2;
    return pinned2;
  }

  /** `null` if the member only exists for types. */
  member(this: Pinned<Converter>, member: Member): Pinned<AstGProperty> | null | ThrownConvertError {
    if (member.isSignature()) return null;
    if (member.kind() === MemberKind.StaticBlock) {
      const func = member.func();
      const fnBody = func !== null ? func.body() : null;
      if (!(fnBody !== null && fnBody.kind === FnBodyKind.Block)) return null;
      const statements = fnBody.value;
      const loc = this.loc(member.span());
      const stmts = pinned(astAllocVecWithCapacity<Stmt>(statements.getLen(LintAstStmtStmt)));
      for (const statement of statements.each(LintAstStmtStmt)) {
        const result = this.stmt(statement);
        if (result instanceof ThrownConvertError) return result;
        stmts.push(result);
      }
      const block = alloc<Pinned<ClassStaticBlock>>(new ClassStaticBlock(stmts.moved(), loc));
      const classStaticBlock = storeRefFromBump<Pinned<ClassStaticBlock>>(block);
      return new AstGProperty(
        /* initializer */ null,
        PropertyKind.ClassStaticBlock,
        /* flags */ PROPERTY_NONE,
        classStaticBlock,
        /* tsDecorators */ [],
        /* key */ null,
        /* value */ null,
        { kind: MetadataKind.MNone },
      );
    }
    const memberKey = member.key();
    let key: AstExprExpr | null;
    let flags: u8;
    if (memberKey !== null) {
      const result = this.key(memberKey, null);
      if (result instanceof ThrownConvertError) return result;
      const [key2, flags2] = result;
      key = key2;
      flags = flags2;
    } else {
      const string2 = this.string(letters("constructor"), member.span());
      if (string2 instanceof ThrownConvertError) return string2;
      key = string2;
      flags = PROPERTY_NONE;
    }
    let flags2: u8 = flags;
    if (member.isStatic()) flags2 = (flags2 | (1 << AstProperty.IsStatic)) & 255;
    const property = pinned(
      new AstGProperty(
        /* initializer */ null,
        PropertyKind.Normal,
        /* flags */ PROPERTY_NONE,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        key,
        /* value */ null,
        { kind: MetadataKind.MNone },
      ),
    );
    const func = member.func();
    if (func !== null && func.hasBody()) {
      flags2 = (flags2 | (1 << AstProperty.IsMethod)) & 255;
      const kind = func.kind();
      property.kind = kind === FnKind.Getter ? PropertyKind.Get : kind === FnKind.Setter ? PropertyKind.Set : PropertyKind.Normal;
      const functionExpr = this.functionExpr(func, func.estreeSpan());
      if (functionExpr instanceof ThrownConvertError) return functionExpr;
      property.value = functionExpr;
    } else {
      const it = member.init();
      let expr: AstExprExpr | null;
      if (it !== null) {
        const expr2 = this.expr(it);
        if (expr2 instanceof ThrownConvertError) return expr2;
        expr = expr2;
      } else {
        expr = null;
      }
      property.initializer = expr;
    }
    property.flags = flags2;
    return property.copy();
  }

  exprs(this: Pinned<Converter>, list: List<LintAstExprExpr>): Pinned<Vec<AstExprExpr>> | ThrownConvertError {
    const converted = pinned(astAllocVecWithCapacity<AstExprExpr>(list.getLen(LintAstExprExpr)));
    for (const expr of list.each(LintAstExprExpr)) {
      const result = this.expr(expr);
      if (result instanceof ThrownConvertError) return result;
      converted.push(result);
    }
    return converted;
  }

  static chain(chain: Chain): OptionalChain | null {
    "use inline";
    switch (chain) {
      case Chain.No:
        return null;
      case Chain.Start:
        return OptionalChain.Start;
      default:
        return OptionalChain.Continuation;
    }
  }

  expr(this: Pinned<Converter>, expr: LintAstExprExpr): AstExprExpr | ThrownConvertError {
    const result = this.nested((this_): AstExprExpr | ThrownConvertError => {
      const exprAt = this_.exprAt(expr, expr.span());
      if (exprAt instanceof ThrownConvertError) return exprAt;
      return exprAt;
    });
    if (result instanceof ThrownConvertError) return result;
    if (this.flavor === Flavor.Oxlint && expr.isParenthesized()) {
      const whole = this.loc(expr.outerSpan());
      this.parentheses.push([result.loc, whole]);
    }
    return result;
  }

  exprAt(this: Pinned<Converter>, expr: LintAstExprExpr, span: Span): AstExprExpr | ThrownConvertError {
    // Type-only syntax has no node in this tree.
    const kind = expr.kind();
    if (kind.kind === ExprKindTag.NonNull || kind.kind === ExprKindTag.Instantiation) {
      const inner = kind.kind === ExprKindTag.NonNull ? kind.value : kind.kind === ExprKindTag.Instantiation ? kind.expr : unreachable();
      const operand = this.expr(inner);
      if (operand instanceof ThrownConvertError) return operand;
      return operand;
    }
    const exprKind = expr.kind();
    if (exprKind.kind === ExprKindTag.As || exprKind.kind === ExprKindTag.Satisfies || exprKind.kind === ExprKindTag.AsConst) {
      const inner =
        exprKind.kind === ExprKindTag.As
          ? exprKind.expr
          : exprKind.kind === ExprKindTag.Satisfies
            ? exprKind.expr
            : exprKind.kind === ExprKindTag.AsConst
              ? exprKind.value
              : unreachable();
      const cast = this.loc(span);
      const operand = this.expr(inner);
      if (operand instanceof ThrownConvertError) return operand;
      this.casts.push([operand.loc, cast]);
      return operand;
    }
    const kind2 = expr.kind();
    if (kind2.kind === ExprKindTag.Fn) {
      const func = kind2.value;
      const result = this.functionExpr(func, span);
      if (result instanceof ThrownConvertError) return result;
      return result;
    }
    const loc = this.loc(span);
    const kind3 = expr.kind();
    let expr2: AstExprExpr;
    switch (kind3.kind) {
      case ExprKindTag.Missing:
        expr2 = AstExprExpr.init(new AstEMissing(), loc, ownIntoDataStore);
        break;
      case ExprKindTag.Ident: {
        const name = kind3.value;
        expr2 = AstExprExpr.initIdentifier(this.refOfIdentifier(expr, name), loc);
        break;
      }
      case ExprKindTag.PrivateIdentifier: {
        const name = kind3.value;
        const ref_ = this.refOfName(Named.Private, name);
        expr2 = AstExprExpr.init<PrivateIdentifier>(ref_, loc, privateIdentifierIntoDataStore);
        break;
      }
      case ExprKindTag.This:
        expr2 = AstExprExpr.init(new This(), loc, ownIntoDataStore);
        break;
      case ExprKindTag.Super:
        expr2 = AstExprExpr.init(new Super(), loc, ownIntoDataStore);
        break;
      case ExprKindTag.Null:
        expr2 = AstExprExpr.init(new Null(), loc, ownIntoDataStore);
        break;
      case ExprKindTag.True:
        expr2 = AstExprExpr.init<boolean>(true, loc, booleanIntoDataStore);
        break;
      case ExprKindTag.False:
        expr2 = AstExprExpr.init<boolean>(false, loc, booleanIntoDataStore);
        break;
      case ExprKindTag.Number:
        expr2 = AstExprExpr.init<ENumber>(newNumber(kind3.value), loc, numberIntoDataStore);
        break;
      case ExprKindTag.String:
        expr2 = AstExprExpr.init(pinned(EString.init(kind3.value.bytes())), loc, ownIntoDataStore);
        break;
      case ExprKindTag.BigInt:
        if (this.flavor === Flavor.Oxlint) {
          // oxc's lowering supports them. The compiler treats all primitives alike, so a number will do.
          expr2 = AstExprExpr.init<ENumber>(newNumber(0), loc, numberIntoDataStore);
          break;
        }
        expr2 = AstExprExpr.init(pinned(new BigInt(kind3.value.bytes())), loc, ownIntoDataStore);
        break;
      case ExprKindTag.Regex: {
        const regex = kind3.value;
        const text = expr.text();
        const y = regex.flags().length;
        const flagsOffset: usize | null = text.length >= y ? text.length - y : null;
        const x: usize | null = flagsOffset !== null && regex.flags().length !== 0 ? flagsOffset : null;
        expr2 = AstExprExpr.init(pinned(new ERegExp(text, x !== null ? (x <= 0xffff ? x : null) : null)), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Template: {
        const template = kind3.value;
        const result = this.template(template, null);
        if (result instanceof ThrownConvertError) return result;
        expr2 = AstExprExpr.init(result, loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind3.value;
        const target = this.expr(call.callee());
        if (target instanceof ThrownConvertError) return target;
        const template = call.template();
        const exprKind = template !== null ? template.kind() : null;
        if (
          exprKind !== null &&
          exprKind.kind === ExprKindTag.Template &&
          this.flavor === Flavor.Oxlint &&
          !exprKind.value.getExprs().isEmpty(LintAstExprExpr)
        ) {
          const template = exprKind.value;
          // oxc's lowering treats the tag and the substitutions as operands, like a call's.
          const kind = callKindOf(target);
          const exprs = this.exprs(template.getExprs());
          if (exprs instanceof ThrownConvertError) return exprs;
          expr2 = AstExprExpr.init(
            pinned(
              new ECall(
                target,
                /* args */ exprs.moved(),
                /* optionalChain */ null,
                kind,
                /* closeParenLoc */ LOC_EMPTY,
                /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* wasJsxElement */ false,
              ),
            ),
            loc,
            ownIntoDataStore,
          );
        } else if (exprKind !== null && exprKind.kind === ExprKindTag.Template) {
          const template = exprKind.value;
          const template2 = this.template(template, target);
          if (template2 instanceof ThrownConvertError) return template2;
          expr2 = AstExprExpr.init(template2, loc, ownIntoDataStore);
        } else {
          expr2 = AstExprExpr.init(new AstEMissing(), loc, ownIntoDataStore);
        }
        break;
      }
      case ExprKindTag.Array: {
        const result = this.exprs(kind3.value);
        if (result instanceof ThrownConvertError) return result;
        expr2 = AstExprExpr.init(
          new EArray(
            /* items */ result.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBracketLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        );
        break;
      }
      case ExprKindTag.Object: {
        const props = kind3.value;
        const result = this.properties(props);
        if (result instanceof ThrownConvertError) return result;
        expr2 = AstExprExpr.init(
          new EObject(
            /* properties */ result.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        );
        break;
      }
      case ExprKindTag.Class: {
        const class_ = kind3.value;
        const result = this.class(class_);
        if (result instanceof ThrownConvertError) return result;
        expr2 = AstExprExpr.init(result, loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Dot: {
        const result = this.dot(kind3.obj, kind3.name, kind3.chain, loc);
        if (result instanceof ThrownConvertError) return result;
        expr2 = result;
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index, chain } = kind3;
        const target = this.expr(obj);
        if (target instanceof ThrownConvertError) return target;
        const expr = this.expr(index);
        if (expr instanceof ThrownConvertError) return expr;
        expr2 = AstExprExpr.init(
          pinned(new Index(/* index */ expr, target, Converter.chain(chain), /* isImportPropertyUse */ false)),
          loc,
          ownIntoDataStore,
        );
        break;
      }
      case ExprKindTag.Call: {
        const call = kind3.value;
        if (this.flavor === Flavor.Oxlint && isClockRead(call)) {
          this.clockReads.push(span);
          const target2 = this.expr(call.callee());
          if (target2 instanceof ThrownConvertError) return target2;
          const now = pinned(
            new Dot(
              target2,
              /* name */ letters("now"),
              target2.loc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          );
          const target = AstExprExpr.init(now, target2.loc, ownIntoDataStore);
          expr2 = AstExprExpr.init(
            pinned(
              new ECall(
                target,
                /* args */ astAllocVec<AstExprExpr>(),
                /* optionalChain */ null,
                CallKind.AsPrinted,
                /* closeParenLoc */ LOC_EMPTY,
                /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* wasJsxElement */ false,
              ),
            ),
            loc,
            ownIntoDataStore,
          );
          break;
        }
        const call2 = kind3.value;
        const target = this.expr(call2.callee());
        if (target instanceof ThrownConvertError) return target;
        const kind = callKindOf(target);
        const exprs = this.exprs(call2.args());
        if (exprs instanceof ThrownConvertError) return exprs;
        const optionalChain2 = Converter.chain(call2.chain());
        expr2 = AstExprExpr.init(
          pinned(
            new ECall(
              target,
              /* args */ exprs.moved(),
              optionalChain2,
              kind,
              /* closeParenLoc */ LOC_EMPTY,
              /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* wasJsxElement */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        break;
      }
      case ExprKindTag.New: {
        const call = kind3.value;
        if ((this.flavor as Flavor) === Flavor.Oxlint && isClockRead(call)) {
          this.clockReads.push(span);
          const target2 = this.expr(call.callee());
          if (target2 instanceof ThrownConvertError) return target2;
          const now = pinned(
            new Dot(
              target2,
              /* name */ letters("now"),
              target2.loc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          );
          const target = AstExprExpr.init(now, target2.loc, ownIntoDataStore);
          expr2 = AstExprExpr.init(
            pinned(
              new ECall(
                target,
                /* args */ astAllocVec<AstExprExpr>(),
                /* optionalChain */ null,
                CallKind.AsPrinted,
                /* closeParenLoc */ LOC_EMPTY,
                /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* wasJsxElement */ false,
              ),
            ),
            loc,
            ownIntoDataStore,
          );
          break;
        }
        const call2 = kind3.value;
        const target = this.expr(call2.callee());
        if (target instanceof ThrownConvertError) return target;
        const exprs = this.exprs(call2.args());
        if (exprs instanceof ThrownConvertError) return exprs;
        expr2 = AstExprExpr.init(
          pinned(
            new New(
              target,
              /* args */ exprs.moved(),
              /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* closeParensLoc */ LOC_EMPTY,
              /* isInTailPosition */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        break;
      }
      case ExprKindTag.Unary: {
        const op = kind3.op;
        const operand = kind3.operand;
        const value = this.expr(operand);
        if (value instanceof ThrownConvertError) return value;
        const kind = operand.skipTypeWrappers().kind();
        const flags =
          op === UnOp.Delete && (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)
            ? UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS
            : op === UnOp.Typeof && kind.kind === ExprKindTag.Ident
              ? UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER
              : 0;
        expr2 = AstExprExpr.init(pinned(new Unary(unaryOp(op), value, flags)), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Binary: {
        const op = kind3.op;
        const { left, right } = kind3;
        const result = this.expr(left);
        if (result instanceof ThrownConvertError) return result;
        const expr = this.expr(right);
        if (expr instanceof ThrownConvertError) return expr;
        expr2 = AstExprExpr.init(pinned(new Binary(result, expr, binaryOp(op))), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Assign: {
        const op = kind3.op !== 255 ? (kind3.op as BinOp) : null;
        const { target, value } = kind3;
        const recorded = this.recorded.length;
        const left = this.expr(target);
        if (left instanceof ThrownConvertError) return left;
        const right = this.expr(value);
        if (right instanceof ThrownConvertError) return right;
        // No lowering supports these, and none looks inside them.
        if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) this.recorded.truncate(recorded);
        const op2 = assignOp(op);
        expr2 = AstExprExpr.init(pinned(new Binary(left, right, op2)), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind3;
        const expr = this.expr(test) as AstExprExpr | ThrownConvertError;
        if (expr instanceof ThrownConvertError) return expr;
        const expr3 = this.expr(yes);
        if (expr3 instanceof ThrownConvertError) return expr3;
        const expr4 = this.expr(no);
        if (expr4 instanceof ThrownConvertError) return expr4;
        expr2 = AstExprExpr.init(pinned(new AstEIf(expr, expr3, expr4)), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Spread: {
        const expr = this.expr(kind3.value);
        if (expr instanceof ThrownConvertError) return expr;
        expr2 = AstExprExpr.init(pinned(new Spread(expr)), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Await: {
        const expr = this.expr(kind3.value);
        if (expr instanceof ThrownConvertError) return expr;
        expr2 = AstExprExpr.init(pinned(new Await(expr)), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Yield: {
        const value = kind3.value;
        const star = kind3.star;
        let expr: AstExprExpr | null;
        if (value !== null) {
          const expr2 = this.expr(value);
          if (expr2 instanceof ThrownConvertError) return expr2;
          expr = expr2;
        } else {
          expr = null;
        }
        expr2 = AstExprExpr.init(pinned(new Yield(expr, star)), loc, ownIntoDataStore);
        break;
      }
      case ExprKindTag.Jsx: {
        const jsx = kind3.value;
        const jsx2 = this.jsx(jsx, expr, loc);
        if (jsx2 instanceof ThrownConvertError) return jsx2;
        expr2 = jsx2;
        break;
      }
      case ExprKindTag.ImportCall: {
        const args = kind3.args;
        const keyword = Span.new(span.start, (span.start + ("import".length >>> 0)) >>> 0);
        this.recorded.push({ kind: RecordedKind.DynamicImport, value: keyword });
        const missing = AstExprExpr.init(new AstEMissing(), loc, ownIntoDataStore);
        const it = args.get(0, LintAstExprExpr);
        let expr: AstExprExpr;
        if (it !== null) {
          const expr2 = this.expr(it);
          if (expr2 instanceof ThrownConvertError) return expr2;
          expr = expr2;
        } else {
          if (missing instanceof ThrownConvertError) return missing;
          expr = missing;
        }
        const argsIt = args.get(1, LintAstExprExpr);
        let options: AstExprExpr;
        if (argsIt !== null) {
          const expr = this.expr(argsIt);
          if (expr instanceof ThrownConvertError) return expr;
          options = expr;
        } else {
          if (missing instanceof ThrownConvertError) return missing;
          options = missing;
        }
        expr2 = AstExprExpr.init(
          pinned(new Import(expr, options, /* importRecordIndex */ 0xffffffff, /* namespaceRef */ REF_NONE)),
          loc,
          ownIntoDataStore,
        );
        break;
      }
      case ExprKindTag.ImportMeta:
        expr2 = AstExprExpr.init(new ImportMeta(), loc, ownIntoDataStore);
        break;
      case ExprKindTag.NewTarget:
        expr2 = AstExprExpr.init(RANGE_NONE, loc, newTargetIntoDataStore);
        break;
      case ExprKindTag.Fn:
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation:
        // Handled above.
        expr2 = AstExprExpr.init(new AstEMissing(), loc, ownIntoDataStore);
        break;
    }
    return expr2;
  }

  dot(this: Pinned<Converter>, obj: LintAstExprExpr, name: Ident, chain: Chain, loc: Loc): AstExprExpr | ThrownConvertError {
    const target = this.expr(obj);
    if (target instanceof ThrownConvertError) return target;
    const nameLoc = this.loc(name.span());
    const optionalChain2 = Converter.chain(chain);
    if (startsWithText(name.bytes(), "#")) {
      const ref_ = this.refOfName(Named.Private, name.name);
      return AstExprExpr.init(
        pinned(
          new Index(
            /* index */ AstExprExpr.init<PrivateIdentifier>(ref_, nameLoc, privateIdentifierIntoDataStore),
            target,
            optionalChain2,
            /* isImportPropertyUse */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    const name2 = name.bytes();
    return AstExprExpr.init(
      pinned(
        new Dot(
          target,
          name2,
          nameLoc,
          optionalChain2,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
  }

  /**
   * A tagged template keeps its raw text, unless the text has an escape. Bun's lowering rejects
   * a template when it sees the `\`, and oxc's doesn't, so for oxlint the text is dropped. It
   * plays no part in the analysis.
   */
  template(this: Pinned<Converter>, template: AstExprTemplate, tag: AstExprExpr | null): Pinned<ETemplate> | ThrownConvertError {
    const isOxlint = this.flavor === Flavor.Oxlint;
    const parts = pinned(astAllocVecWithCapacity<Pinned<TemplatePart>>(template.getExprs().getLen(LintAstExprExpr)));
    let count = 0;
    for (const value of template.getExprs().each(LintAstExprExpr)) {
      const i = count++;
      const result = this.expr(value);
      if (result instanceof ThrownConvertError) return result;
      const tailLoc = this.loc(template.quasiSpan(i + 1));
      const i2 = i + 1;
      const x = tag !== null;
      const cooked = template.cooked(i2);
      parts.push(
        new TemplatePart(
          result,
          tailLoc,
          !x && cooked !== null
            ? { kind: TemplateContentsKind.Cooked, value: pinned(EString.init(cooked.bytes())) }
            : x && isOxlint && containsChar(template.raw(i2), ch("\\"))
              ? { kind: TemplateContentsKind.Raw, value: NOTHING }
              : { kind: TemplateContentsKind.Raw, value: template.raw(i2) },
        ),
      );
    }
    const templateTag: Pinned<TemplateTag> | null = tag !== null ? TemplateTag.new(tag) : null;
    const templateParts = leak(parts);
    const i = 0 as usize;
    const x = tag !== null;
    const cooked = template.cooked(i);
    return new ETemplate(
      templateTag,
      templateParts,
      !x && cooked !== null
        ? { kind: TemplateContentsKind.Cooked, value: pinned(EString.init(cooked.bytes())) }
        : x && isOxlint && containsChar(template.raw(i), ch("\\"))
          ? { kind: TemplateContentsKind.Raw, value: NOTHING }
          : { kind: TemplateContentsKind.Raw, value: template.raw(i) },
    );
  }

  jsxTag(this: Pinned<Converter>, tag: LintAstExprExpr): AstExprExpr | ThrownConvertError {
    const kind = tag.kind();
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      const all = name.bytes();
      if (!(all.length > 0 && isAsciiUpper(all[0]))) {
        // A name that starts with a lowercase letter is a host element.
        const result = this.string(name.bytes(), tag.span());
        if (result instanceof ThrownConvertError) return result;
        return result;
      }
    }
    const result = this.expr(tag);
    if (result instanceof ThrownConvertError) return result;
    return result;
  }

  jsx(this: Pinned<Converter>, jsx: Jsx, whole: LintAstExprExpr, loc: Loc): AstExprExpr | ThrownConvertError {
    const jsxTag = jsx.tag();
    const name = jsxTag !== null ? slice(this.file, jsxTag.span()) : null;
    let tag2: string | null = null;
    for (const item of ["fbt", "fbs"] as const) {
      if (name !== null && isText(name, item)) {
        tag2 = item;
        break;
      }
    }
    if (tag2 !== null) {
      const spans: [Pinned<Vec<Span>>, Pinned<Vec<Span>>, Pinned<Vec<Span>>] = [
        pinned(new Vec<Span>()),
        pinned(new Vec<Span>()),
        pinned(new Vec<Span>()),
      ];
      const visitor = pinned(
        new FbtTags(this.file, tag2, /* alsoAttributes */ this.flavor === Flavor.Eslint, [spans[0], spans[1], spans[2]]),
      );
      walkNode2({ kind: NodeKind.Expr, value: whole }, visitor);
      const all: Lasting<string[]> = [FBT_TAGS[0], FBT_TAGS[1], FBT_TAGS[2]];
      let duplicate: [string, Pinned<Vec<Span>>] | null = null;
      for (let i = 0; i < 3; i++) {
        const item = all[i];
        const tagSpan = visitor.tagSpans[i];
        if (tagSpan.length > 1) {
          duplicate = [item, tagSpan];
          break;
        }
      }
      if (duplicate !== null) {
        const [name, tagSpans] = duplicate;
        this.recorded.push({ kind: RecordedKind.DuplicateFbtTags, tag: tag2, name, tagSpans });
      }
    }
    const children = jsx.children();
    const args = pinned(astAllocVecWithCapacity<AstExprExpr>(children.getLen(LintAstExprExpr) + 2));
    const tag = jsx.tag();
    let expr: AstExprExpr;
    if (tag !== null) {
      const jsxTag = this.jsxTag(tag);
      if (jsxTag instanceof ThrownConvertError) return jsxTag;
      expr = jsxTag;
    } else {
      expr = AstExprExpr.initIdentifier(this.fragment, this.loc(jsx.openingSpan()));
    }
    args.push(expr);
    const attrs = jsx.attrs();
    const propsLoc = this.loc(jsx.openingSpan());
    const isEmpty = attrs.isEmpty(Prop);
    let expr2: AstExprExpr;
    if (isEmpty) {
      expr2 = AstExprExpr.init(new Null(), propsLoc, ownIntoDataStore);
    } else {
      const properties = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(attrs.getLen(Prop)));
      for (const attr of attrs.each(Prop)) {
        const property = this.property(attr);
        if (property instanceof ThrownConvertError) return property;
        if (property.kind !== PropertyKind.Spread && property.value === null) {
          const loc = this.loc(attr.span());
          property.value = AstExprExpr.init<boolean>(true, loc, booleanIntoDataStore);
        }
        properties.push(property.copy());
      }
      expr2 = AstExprExpr.init(
        new EObject(
          properties.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ false,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBraceLoc */ LOC_EMPTY,
        ),
        propsLoc,
        ownIntoDataStore,
      );
    }
    args.push(expr2);
    for (const child of children.each(LintAstExprExpr)) {
      if (!child.isMissing()) {
        const expr = this.expr(child);
        if (expr instanceof ThrownConvertError) return expr;
        args.push(expr);
      }
    }
    const span = jsx.closingSpan();
    const closeParenLoc = span !== null ? this.loc(span) : LOC_EMPTY;
    return AstExprExpr.init(
      pinned(
        new ECall(
          /* target */ AstExprExpr.initIdentifier(this.createElement, LOC_EMPTY),
          args.moved(),
          /* optionalChain */ null,
          CallKind.AsPrinted,
          closeParenLoc,
          /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* wasJsxElement */ true,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
  }

  stmts(this: Pinned<Converter>, list: List<LintAstStmtStmt>): Lasting<Stmt[]> | ThrownConvertError {
    "use inline";
    const result = this.stmtsAfter(astAllocVec<Stmt>(), list);
    if (result instanceof ThrownConvertError) return result;
    return result;
  }

  stmtsAfter(this: Pinned<Converter>, first: Pinned<Vec<Stmt>>, list: List<LintAstStmtStmt>): Lasting<Stmt[]> | ThrownConvertError {
    first.reserve(list.getLen(LintAstStmtStmt));
    for (const stmt of list.each(LintAstStmtStmt)) {
      const result = this.stmt(stmt);
      if (result instanceof ThrownConvertError) return result;
      first.push(result);
    }
    return leak(first);
  }

  /** The statements of `stmt`, which is a block. */
  block(this: Pinned<Converter>, stmt: LintAstStmtStmt): Lasting<Stmt[]> | ThrownConvertError {
    const statements = stmt.asBlock();
    if (statements !== null) {
      const result = this.stmts(statements);
      if (result instanceof ThrownConvertError) return result;
      return result;
    }
    return [];
  }

  label(this: Pinned<Converter>, stmt: LintAstStmtStmt): LocRef | null {
    const stmtLabel = stmt.label();
    return stmtLabel !== null ? new LocRef(this.loc(stmtLabel.span()), this.refOfName(Named.Label, stmtLabel.name)) : null;
  }

  local(this: Pinned<Converter>, decls: List<VarDecl>, loc: Loc): Stmt | ThrownConvertError {
    const varDecl = decls.first(VarDecl);
    const varKind = varDecl !== null ? varDecl.varKind() : null;
    let kind: AstSKind;
    if ((varKind !== null && varKind === VarKind.Var) || varKind === null) kind = AstSKind.KVar;
    else if (varKind !== null && varKind === VarKind.Let) kind = AstSKind.KLet;
    else if (varKind !== null && varKind === VarKind.Const) kind = AstSKind.KConst;
    else return new ThrownConvertError(ConvertError.Using);
    const converted = pinned(astAllocVecWithCapacity<Pinned<GDecl>>(decls.getLen(VarDecl)));
    for (const decl of decls.each(VarDecl)) {
      const binding = this.binding(decl.pat());
      if (binding instanceof ThrownConvertError) return binding;
      const it = decl.init();
      let expr: AstExprExpr | null;
      if (it !== null) {
        const expr2 = this.expr(it);
        if (expr2 instanceof ThrownConvertError) return expr2;
        expr = expr2;
      } else {
        expr = null;
      }
      converted.push(new GDecl(binding, expr));
    }
    return Stmt.alloc(pinned(new Local(kind, /* decls */ converted.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
  }

  stmt(this: Pinned<Converter>, stmt: LintAstStmtStmt): Stmt | ThrownConvertError {
    const result = this.nested((this_): Stmt | ThrownConvertError => {
      const result2 = converterStmtHere(this_, stmt);
      if (result2 instanceof ThrownConvertError) return result2;
      return result2;
    });
    if (result instanceof ThrownConvertError) return result;
    return result;
  }
}

/** `func` must have a body. The caller must have entered an AST allocator scope that outlives the result. */
export function convert(file: File, func: Func, flavor: Flavor): Pinned<Converted> | ThrownConvertError {
  const stack = init();
  const converter = pinned(
    new Converter(
      file,
      flavor,
      /* root */ func.estreeSpan(),
      roomy<Span>(0x100),
      roomy<Pinned<AstSymbol>>(32),
      /* isOutside */ roomy<boolean>(32),
      /* importBindings */ new Vec<[u64, VariableBinding]>(),
      /* bySymbol */ HashMap.default2(OfUsize),
      /* byName */ HashMap.default2(OfConvertNamedAndNameName),
      /* createElement */ REF_NONE,
      /* fragment */ REF_NONE,
      new Vec<Recorded>(),
      /* casts */ new Vec<[i32, i32]>(),
      /* defaults */ new Vec<[i32, i32]>(),
      /* parentheses */ new Vec<[i32, i32]>(),
      new Vec<WrappedDefault>(),
      /* clockReads */ new Vec<Span>(),
      stack,
    ),
  );
  converter.createElement = converter.newSymbol(letters("createElement"), AstSymbolKind.Unbound, true);
  converter.fragment = converter.newSymbol(letters("Fragment"), AstSymbolKind.Unbound, true);
  const isArrow = func.isArrow();
  let root: Root;
  if (isArrow) {
    const result = converter.arrow(func);
    if (result instanceof ThrownConvertError) return result;
    root = { kind: RootKind.Arrow, value: result };
  } else {
    const result = converter.function(func);
    if (result instanceof ThrownConvertError) return result;
    root = { kind: RootKind.Function, value: result };
  }
  // `(x as A) as B` is recorded twice with the same start. Keep the outer cast, which was pushed later.
  const casts = pinned(converter.casts.moved());
  reversePart(casts.room, 0, casts.length);
  sortSliceByKey<[Loc, Loc], i32>(casts.all(), it => it[0], i32Cmp);
  casts.dedup((x, y) => x[0] === y[0]);
  const defaults = pinned(converter.defaults.moved());
  sortSliceByKey<[Loc, Loc], i32>(defaults.all(), it => it[0], i32Cmp);
  // Same for `((x) as A)`.
  const parentheses = pinned(converter.parentheses.moved());
  reversePart(parentheses.room, 0, parentheses.length);
  sortSliceByKey<[Loc, Loc], i32>(parentheses.all(), it => it[0], i32Cmp);
  parentheses.dedup((x, y) => x[0] === y[0]);
  return new Converted(
    root,
    converter.spans.moved(),
    converter.symbols.moved(),
    converter.isOutside.moved(),
    converter.importBindings.moved(),
    converter.fragment,
    converter.recorded.moved(),
    casts.moved(),
    defaults.moved(),
    parentheses.moved(),
    converter.wrappedDefaults.moved(),
    converter.clockReads.moved(),
  );
}

function leak<T>(list: Pinned<Vec<T>>): Lasting<T[]> {
  return list.all();
}

function converterStmtHere(self: Pinned<Converter>, stmt: LintAstStmtStmt): Stmt | ThrownConvertError {
  "use alone";
  "use among threads";
  const loc = self.loc(stmt.span());
  const value = stmt.directive();
  if (value !== null) return Stmt.alloc(new Directive(value), loc);
  const kind = stmt.kind();
  let stmt2: Stmt;
  switch (kind.kind) {
    case StmtKindTag.Empty:
      stmt2 = Stmt.alloc(new SEmpty(), loc);
      break;
    case StmtKindTag.Debugger:
      stmt2 = Stmt.alloc(new Debugger(), loc);
      break;
    case StmtKindTag.Expr: {
      const result = self.expr(kind.value);
      if (result instanceof ThrownConvertError) return result;
      stmt2 = Stmt.alloc(pinned(new SExpr(result, false)), loc);
      break;
    }
    case StmtKindTag.Var: {
      const decls = kind.value;
      const result = self.local(decls, loc);
      if (result instanceof ThrownConvertError) return result;
      stmt2 = result;
      break;
    }
    case StmtKindTag.Fn: {
      const func = kind.value;
      if (func.hasBody()) {
        const result = self.function(func);
        if (result instanceof ThrownConvertError) return result;
        stmt2 = Stmt.alloc(pinned(new SFunction(result.moved())), loc);
        break;
      }
      // Type-only declarations.
      stmt2 = Stmt.alloc(TypeScript.default(), loc);
      break;
    }
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
      stmt2 = Stmt.alloc(TypeScript.default(), loc);
      break;
    case StmtKindTag.Class: {
      const class_ = kind.value;
      const result = self.class(class_);
      if (result instanceof ThrownConvertError) return result;
      stmt2 = Stmt.alloc(pinned(new AstSClass(result.moved(), false)), loc);
      break;
    }
    case StmtKindTag.Enum:
      // The compiler doesn't look at enums or namespaces.
      stmt2 = Stmt.alloc(
        pinned(
          new Enum(new LocRef(self.loc(kind.value.getName().span()), REF_NONE), /* arg */ REF_NONE, /* values */ [], /* isExport */ false),
        ),
        loc,
      );
      break;
    case StmtKindTag.Module:
      stmt2 = Stmt.alloc(
        pinned(
          new Namespace(new LocRef(self.loc(kind.value.nameSpan()), REF_NONE), /* arg */ REF_NONE, /* stmts */ [], /* isExport */ false),
        ),
        loc,
      );
      break;
    case StmtKindTag.Return: {
      const value = kind.value;
      let expr: AstExprExpr | null;
      if (value !== null) {
        const result = self.expr(value);
        if (result instanceof ThrownConvertError) return result;
        expr = result;
      } else {
        expr = null;
      }
      stmt2 = Stmt.alloc(pinned(new Return(expr)), loc);
      break;
    }
    case StmtKindTag.If: {
      const { test, yes } = kind;
      const no = kind.no;
      const result = self.expr(test);
      if (result instanceof ThrownConvertError) return result;
      const stmt = self.stmt(yes);
      if (stmt instanceof ThrownConvertError) return stmt;
      let stmt3: Stmt | null;
      if (no !== null) {
        const stmt = self.stmt(no);
        if (stmt instanceof ThrownConvertError) return stmt;
        stmt3 = stmt;
      } else {
        stmt3 = null;
      }
      stmt2 = Stmt.alloc(pinned(new AstSIf(/* test */ result, /* yes */ stmt, /* no */ stmt3, /* elseLoc */ LOC_EMPTY)), loc);
      break;
    }
    case StmtKindTag.For: {
      const init = kind.init;
      const test = kind.test;
      const update = kind.update;
      const body = kind.body;
      let stmt: Stmt | null;
      if (init !== null) {
        const result = self.stmt(init);
        if (result instanceof ThrownConvertError) return result;
        stmt = result;
      } else {
        stmt = null;
      }
      const flavor = self.flavor;
      let expr: AstExprExpr | null;
      if (test !== null) {
        const result = self.expr(test);
        if (result instanceof ThrownConvertError) return result;
        expr = result;
      } else if (test === null && flavor === Flavor.Oxlint) {
        // Both lowerings continue as for `while (true)`. Upstream's also records a Todo.
        expr = AstExprExpr.init<boolean>(true, loc, booleanIntoDataStore);
      } else {
        expr = null;
      }
      let expr2: AstExprExpr | null;
      if (update !== null) {
        const result = self.expr(update);
        if (result instanceof ThrownConvertError) return result;
        expr2 = result;
      } else {
        expr2 = null;
      }
      const result = self.stmt(body);
      if (result instanceof ThrownConvertError) return result;
      stmt2 = Stmt.alloc(pinned(new For(/* init */ stmt, /* test */ expr, /* update */ expr2, /* body */ result)), loc);
      break;
    }
    case StmtKindTag.ForIn: {
      const { left, expr, body } = kind;
      const init = self.stmt(left);
      if (init instanceof ThrownConvertError) return init;
      const expr2 = self.expr(expr);
      if (expr2 instanceof ThrownConvertError) return expr2;
      const stmt = self.stmt(body);
      if (stmt instanceof ThrownConvertError) return stmt;
      stmt2 = Stmt.alloc(pinned(new ForIn(init, expr2, stmt)), loc);
      break;
    }
    case StmtKindTag.ForOf: {
      const { left, expr, body, isAwait } = kind;
      const init = self.stmt(left);
      if (init instanceof ThrownConvertError) return init;
      const expr2 = self.expr(expr);
      if (expr2 instanceof ThrownConvertError) return expr2;
      const stmt = self.stmt(body);
      if (stmt instanceof ThrownConvertError) return stmt;
      stmt2 = Stmt.alloc(pinned(new ForOf(isAwait, init, /* value */ expr2, /* body */ stmt)), loc);
      break;
    }
    case StmtKindTag.While: {
      const { test, body } = kind;
      const result = self.expr(test);
      if (result instanceof ThrownConvertError) return result;
      const stmt = self.stmt(body);
      if (stmt instanceof ThrownConvertError) return stmt;
      stmt2 = Stmt.alloc(pinned(new While(result, stmt)), loc);
      break;
    }
    case StmtKindTag.DoWhile: {
      const { body, test } = kind;
      const result = self.stmt(body);
      if (result instanceof ThrownConvertError) return result;
      const expr = self.expr(test);
      if (expr instanceof ThrownConvertError) return expr;
      stmt2 = Stmt.alloc(pinned(new DoWhile(result, expr)), loc);
      break;
    }
    case StmtKindTag.Block: {
      const statements = kind.value;
      const stmts = self.stmts(statements);
      if (stmts instanceof ThrownConvertError) return stmts;
      stmt2 = Stmt.alloc(pinned(new Block(stmts, LOC_EMPTY)), loc);
      break;
    }
    case StmtKindTag.With: {
      const { object, body } = kind;
      const result = self.expr(object);
      if (result instanceof ThrownConvertError) return result;
      const stmt = self.stmt(body);
      if (stmt instanceof ThrownConvertError) return stmt;
      stmt2 = Stmt.alloc(pinned(new With(result, stmt, loc)), loc);
      break;
    }
    case StmtKindTag.Switch: {
      const { expr, cases } = kind;
      const test = self.expr(expr);
      if (test instanceof ThrownConvertError) return test;
      const converted = pinned(astAllocVecWithCapacity<Pinned<NodesCase>>(cases.getLen(AstStmtCase)));
      for (const case_ of cases.each(AstStmtCase)) {
        const loc = self.loc(case_.span());
        const it = case_.test();
        let expr: AstExprExpr | null;
        if (it !== null) {
          const expr2 = self.expr(it);
          if (expr2 instanceof ThrownConvertError) return expr2;
          expr = expr2;
        } else {
          expr = null;
        }
        const body = self.stmts(case_.body());
        if (body instanceof ThrownConvertError) return body;
        converted.push(new NodesCase(loc, expr, body));
      }
      stmt2 = Stmt.alloc(pinned(new Switch(test, loc, leak(converted))), loc);
      break;
    }
    case StmtKindTag.Try: {
      const block = kind.block;
      const param = kind.param;
      const handler = kind.handler;
      const finalizer = kind.finalizer;
      const bodyLoc = self.loc(block.span());
      const body = self.block(block);
      if (body instanceof ThrownConvertError) return body;
      let catch_: Pinned<Catch> | null;
      if (handler !== null) {
        const loc = self.loc(stmt.catchClauseSpan() ?? handler.span());
        let binding2: Binding | null;
        if (param !== null) {
          const binding = self.binding(param.pat());
          if (binding instanceof ThrownConvertError) return binding;
          binding2 = binding;
        } else {
          binding2 = null;
        }
        let binding = binding2;
        const first = pinned(astAllocVec<Stmt>());
        // Upstream's compiler fails on a `catch` parameter that a nested function
        // refers to. oxc's doesn't.
        if (self.flavor === Flavor.Oxlint && param !== null && isCapturedPattern(param.pat(), stmt)) {
          binding = binding !== null ? self.destructureInBody(binding, AstSymbolKind.CatchIdentifier, first) : null;
        }
        const bodyLoc = self.loc(handler.span());
        const statements = handler.asBlock();
        let body: Lasting<Stmt[]>;
        if (statements !== null) {
          const stmtsAfter = self.stmtsAfter(first, statements);
          if (stmtsAfter instanceof ThrownConvertError) return stmtsAfter;
          body = stmtsAfter;
        } else {
          body = leak(first);
        }
        catch_ = new Catch(loc, binding, body, bodyLoc);
      } else {
        catch_ = null;
      }
      let finally_: Pinned<Finally> | null;
      if (finalizer !== null) {
        const loc = self.loc(finalizer.span());
        const stmts = self.block(finalizer);
        if (stmts instanceof ThrownConvertError) return stmts;
        finally_ = new Finally(loc, stmts, loc);
      } else {
        finally_ = null;
      }
      stmt2 = Stmt.alloc(pinned(new Try(bodyLoc, body, catch_, finally_)), loc);
      break;
    }
    case StmtKindTag.Throw: {
      const result = self.expr(kind.value);
      if (result instanceof ThrownConvertError) return result;
      stmt2 = Stmt.alloc(pinned(new Throw(result)), loc);
      break;
    }
    case StmtKindTag.Break:
      stmt2 = Stmt.alloc(pinned(new Break(self.label(stmt))), loc);
      break;
    case StmtKindTag.Continue:
      stmt2 = Stmt.alloc(pinned(new Continue(self.label(stmt))), loc);
      break;
    case StmtKindTag.Labeled: {
      const { label, body } = kind;
      const name = self.label(stmt) ?? new LocRef(loc, self.refOfName(Named.Label, label));
      const result = self.stmt(body);
      if (result instanceof ThrownConvertError) return result;
      stmt2 = Stmt.alloc(pinned(new Label(name, result)), loc);
      break;
    }
    case StmtKindTag.Import:
    case StmtKindTag.ImportEquals:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
      // None of these can appear in a function. The compiler reports that for an `ExportClause`.
      stmt2 = Stmt.alloc(pinned(ExportClause.default()), loc);
      break;
  }
  return stmt2;
}

/** True if the pattern binds a variable that's reassigned somewhere. */
function isAssigned(pat: Pat): boolean {
  let isAssigned2: boolean = false;
  pat.forEachBinding(name => {
    const nameSymbol = name.symbol();
    const all: Lasting<SemanticSymbol[]> = nameSymbol !== null ? [nameSymbol] : [];
    let found: boolean = false;
    outer: for (const part of all) {
      const ofVariable = referenceList(part.file).ofVariable(part.index);
      const list = referenceList(part.file).all.all();
      for (const item of ofVariable) {
        const it = new Reference(part.file, list[item]);
        if (it.isWrite() && !it.isInit()) {
          found = true;
          break outer;
        }
      }
    }
    isAssigned2 ||= found;
  });
  return isAssigned2;
}

/** True if `pat`, a pattern in `stmt`, binds a variable that a function nested in `stmt` refers to. */
function isCapturedPattern(pat: Pat, stmt: LintAstStmtStmt): boolean {
  const func = nodeEnclosingFunction({ kind: NodeKind.Stmt, value: stmt });
  const enclosingFnSpan = func !== null ? func.span() : null;
  let isCaptured: boolean = false;
  pat.forEachBinding(name => {
    const nameSymbol = name.symbol();
    const all: Lasting<SemanticSymbol[]> = nameSymbol !== null ? [nameSymbol] : [];
    let found: boolean = false;
    outer: for (const part of all) {
      const ofVariable = referenceList(part.file).ofVariable(part.index);
      const list = referenceList(part.file).all.all();
      for (const item of ofVariable) {
        const func = nodeEnclosingFunction(new Reference(part.file, list[item]).node());
        const span = func !== null ? func.span() : null;
        if (!(span === null || enclosingFnSpan === null ? span === null && enclosingFnSpan === null : span.equals(enclosingFnSpan))) {
          found = true;
          break outer;
        }
      }
    }
    isCaptured ||= found;
  });
  return isCaptured;
}

/**
 * `new Date()` or `Date()`. oxlint's compiler treats it as impure like `Date.now()`, which is the
 * only one Bun's knows.
 */
function isClockRead(call: AstExprCall): boolean {
  const callee = call.callee();
  return call.args().isEmpty(LintAstExprExpr) && call.chain() === Chain.No && callee.isIdent("Date") && callee.symbol() === null;
}

function unaryOp(op: UnOp): Code {
  return UNARY_OP_TABLE[op];
}

function binaryOp(op: BinOp): Code {
  return BINARY_OP_TABLE[op];
}

/** `op` is the operator in `a op= b`. */
function assignOp(op: BinOp | null): Code {
  if (op !== null && op === BinOp.Add) return Code.BinAddAssign;
  if (op !== null && op === BinOp.Sub) return Code.BinSubAssign;
  if (op !== null && op === BinOp.Mul) return Code.BinMulAssign;
  if (op !== null && op === BinOp.Div) return Code.BinDivAssign;
  if (op !== null && op === BinOp.Rem) return Code.BinRemAssign;
  if (op !== null && op === BinOp.Pow) return Code.BinPowAssign;
  if (op !== null && op === BinOp.Shl) return Code.BinShlAssign;
  if (op !== null && op === BinOp.Shr) return Code.BinShrAssign;
  if (op !== null && op === BinOp.UShr) return Code.BinUShrAssign;
  if (op !== null && op === BinOp.BitAnd) return Code.BinBitwiseAndAssign;
  if (op !== null && op === BinOp.BitOr) return Code.BinBitwiseOrAssign;
  if (op !== null && op === BinOp.BitXor) return Code.BinBitwiseXorAssign;
  if (op !== null && op === BinOp.And) return Code.BinLogicalAndAssign;
  if (op !== null && op === BinOp.Or) return Code.BinLogicalOrAssign;
  if (op !== null && op === BinOp.Nullish) return Code.BinNullishCoalescingAssign;
  // No other operator can come before a `=`.
  return Code.BinAssign;
}

export class ThrownConvertError implements Value {
  constructor(readonly error: ConvertError) {}
}
