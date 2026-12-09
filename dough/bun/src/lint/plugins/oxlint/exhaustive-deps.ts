"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import {
  Pulled,
  Vec,
  filled,
  isSameList,
  mappedList,
  partitionPoint,
  pinned,
  reversePart,
  searchBy,
  sortPart,
  vecOf,
} from "../../../../rust/vec.ts";
import { bitOf, ch, letters, u64 } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import {
  sortSliceByKey3,
  sortSliceUnstableByKey,
  sortSliceUnstableByKey_UsizeOptionUsizeFn,
  sortSliceUnstable_UsizeAndUsizeAndUsize,
} from "../../../collections/index-sort.ts";
import { optionUsizeCmp, u32Cmp } from "../../../common/answers.ts";
import { OfU32 as ManualsOfU32, OfU32AndMaybeSemanticSymbol, OfU32AndNameName } from "../../../common/manuals.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { type Class, EnumMember, FnBodyKind, type Func, type Module, type Param } from "../../ast/decl.ts";
import { type Call, Expr, type ExprKind, ExprKindTag, getValueOfExprKind_3 } from "../../ast/expr.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeAncestors, nodeAsFunc, nodeParent, nodeSpan } from "../../ast/node.ts";
import { PatElem, PatKindTag, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { Codegen, printExpression } from "../../oxlint/codegen.ts";
import { HashOrder, isFull } from "../../oxlint/hash-order.ts";
import { AREN_T_VALID } from "../literals.ts";
import type { ExhaustiveDeps, State } from "../rules/react-hooks-exhaustive-deps.ts";
import { CURRENT_BIT } from "../tables.ts";
import type { Regex } from "../../regex/index.ts";
import { Message } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  Scope,
  SemanticSymbol,
  declarationIsCatchParameter,
  declarationNameSpan as lintSemanticDeclarationNameSpan,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  nodeScope,
  referenceList,
  scopeTree,
  variables,
} from "../../semantic/index.ts";
import { hashbrownTableOrder as tableOfOxcHashbrownTableOrder } from "../../semantic/table-of-oxc.ts";
import { Variables } from "../../semantic/variables.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";

const MISSING_CALLBACK: Message = Message.new("", "React hook {{hook}} requires an effect callback.");

const DEPENDENCY_ARRAY_REQUIRED: Message = Message.new("", "React Hook {{hook}} does nothing when called with only one argument.");

const UNKNOWN_DEPENDENCIES: Message = Message.new("", "React Hook {{hook}} received a function whose dependencies are unknown.");

const ASYNC_EFFECT: Message = Message.new("", "Effect callbacks are synchronous to prevent race conditions.");

const MISSING_DEPENDENCY: Message = Message.new("", "React Hook {{hook}} has a missing dependency: {{dependencies}}{{mutable}}");

const MISSING_DEPENDENCIES: Message = Message.new("", "React Hook {{hook}} has missing dependencies: {{dependencies}}{{mutable}}");

const INCLUDE_OR_REMOVE: Message = Message.new("", "Either include it or remove the dependency array.");

const UNNECESSARY_DEPENDENCY: Message = Message.new("", "React Hook {{hook}} has unnecessary dependency: {{dependency}}");

const NOT_ARRAY_LITERAL: Message = Message.new(
  "",
  "React Hook {{hook}} was passed a dependency list that is not an array literal. This means we can't statically verify whether you've passed the correct dependencies.",
);

const LITERAL: Message = Message.new("", "The literal is not a valid dependency because it never changes.");

const DUPLICATE: Message = Message.new("", "This dependency is specified more than once in the dependency array.");

const COMPLEX_EXPRESSION: Message = Message.new("", "React Hook {{hook}} has a complex expression in the dependency array.");

const CHANGES_EVERY_RENDER: Message = Message.new("", "React hook {{hook}} depends on `{{dependency}}`, which changes every render");

const MEMOIZE: Message = Message.new("", "Try memoizing this variable with `useRef` or `useCallback`.");

const UNNECESSARY_OUTER_SCOPE: Message = Message.new("", "React Hook {{hook}} has an unnecessary dependency: {{dependency}}.");

const INFINITE_RERENDER: Message = Message.new(
  "",
  "React Hook {{hook}} contains a call to setState. Without a list of dependencies, this can lead to an infinite chain of updates.",
);

const REF_IN_CLEANUP: Message = Message.new("", "The ref's value `.current` is accessed directly in the effect cleanup function.");

const USE_EFFECT_EVENT: Message = Message.new("", "Functions returned from `useEffectEvent` must not be included in the dependency array.");

/** `name.chain[0].chain[1]` */
class Dependency implements Value {
  constructor(
    public span: Span,
    readonly name: Name,
    readonly symbol: SemanticSymbol | null,
    readonly chain: Inline<Pinned<Vec<Name>>>,
  ) {}

  clone(this: Pinned<Dependency>): Dependency {
    return new Dependency(this.span, this.name, this.symbol, this.chain.clone());
  }

  eq(this: Pinned<Dependency>, other: Pinned<Dependency>): boolean {
    "use inline";
    return this.name.eq2(other.name) && isSameList(this.chain.all(), other.chain.all(), (x, y) => x.eq2(y));
  }

  text(this: Pinned<Dependency>): Buf {
    "use inline";
    const text = pinned(Buf.of(this.name.bytes()));
    for (const part of this.chain.all()) {
      text.push(ch("."));
      text.add(part.bytes());
    }
    return text.moved();
  }

  endsInCurrent(this: Pinned<Dependency>): boolean {
    "use inline";
    return this.chain.length > 0 && this.chain.room[this.chain.length - 1].is("current");
  }
}

/** The state of one path `name.chain[0].chain[1]`. */
class Path implements Value {
  constructor(
    /** The path it's a property of. 0 for a variable. */
    readonly base: u32,
    /** True if it's read in the function. */
    readonly isFound: boolean,
    /** True if it or one of its properties is read in the function. */
    readonly isFoundWithin: boolean,
    /** Its index in the dependency array plus 1, or 0 if it isn't there. */
    readonly declared: u32,
    /** True if it's read in the function but missing from the array. */
    readonly isUndeclared: boolean,
  ) {}

  withDeclared(value: u32): Path {
    "use inline";
    return new Path(this.base, this.isFound, this.isFoundWithin, /* declared */ value, this.isUndeclared);
  }

  withIsUndeclared(value: boolean): Path {
    "use inline";
    return new Path(this.base, this.isFound, this.isFoundWithin, this.declared, /* isUndeclared */ value);
  }

  withIsFoundWithin(value: boolean): Path {
    "use inline";
    return new Path(this.base, this.isFound, /* isFoundWithin */ value, this.declared, this.isUndeclared);
  }

  withIsFound(value: boolean): Path {
    "use inline";
    return new Path(this.base, /* isFound */ value, this.isFoundWithin, this.declared, this.isUndeclared);
  }

  static default(): Path {
    return new Path(/* base */ 0, /* isFound */ false, /* isFoundWithin */ false, /* declared */ 0, /* isUndeclared */ false);
  }
}

/** One function's dependencies as a tree, where a property's parent is the path it's a property of. */
class Paths implements Value {
  constructor(
    /** The first entry is the root, the parent of all variables. */
    readonly list: Inline<Pinned<Vec<Path>>>,
    /** Maps a parent path's number and a property name to the property's path number. */
    readonly properties: Inline<Pinned<HashMap<[u32, Name], u32, typeof OfU32AndNameName>>>,
  ) {}

  moved(): Paths {
    return new Paths(this.list.moved(), this.properties.moved());
  }

  static default(): Paths {
    "use inline";
    return new Paths(vecOf([Path.default()]), HashMap.default2(OfU32AndNameName));
  }

  /**
   * Returns `dependency`'s path number. Calls `visit` with each path from the variable down to `dependency`
   * itself.
   */
  numberOf(this: Pinned<Paths>, dependency: Pinned<Dependency>, visit: (a: Ref<Path>) => void): u32 {
    let at: u32 = 0;
    const all: Lasting<Name[]> = [dependency.name];
    const names = dependency.chain.all();
    for (const name of all) {
      at = this.properties.getOrInsertWith([at, name], () => {
        this.list.push(new Path(/* base */ at, /* isFound */ false, /* isFoundWithin */ false, /* declared */ 0, /* isUndeclared */ false));

        return (this.list.length - 1) >>> 0;
      });
      const ref = new Ref<Path>(this.list.room[at]);
      visit(ref);
      this.list.room[at] = ref.value;
    }
    for (const name of names) {
      at = this.properties.getOrInsertWith([at, name], () => {
        this.list.push(new Path(/* base */ at, /* isFound */ false, /* isFoundWithin */ false, /* declared */ 0, /* isUndeclared */ false));

        return (this.list.length - 1) >>> 0;
      });
      const ref = new Ref<Path>(this.list.room[at]);
      visit(ref);
      this.list.room[at] = ref.value;
    }
    return at;
  }

  get(this: Pinned<Paths>, path: u32): Path {
    return this.list.room[path];
  }

  base(this: Pinned<Paths>, path: u32): Path {
    return this.get(this.get(path).base);
  }
}

/** oxc's `getInnerExpression`. Parentheses aren't nodes in our tree. */
function inner(e: Expr): Expr {
  for (;;) {
    const tag = e.tag();
    let holds: boolean;
    switch (tag) {
      case ExprTag.As:
      case ExprTag.AsConst:
      case ExprTag.Satisfies:
      case ExprTag.NonNull:
      case ExprTag.Instantiation:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) break;
    const operand = e.operand();
    if (operand === null) break;
    e = operand;
  }
  return e;
}

/** The opposite of [`inner`]: `e` including the type-only wrappers around it. */
function outer(e: Expr): Expr {
  for (;;) {
    const parent2 = e.parent();
    if (parent2.kind !== NodeKind.Expr) break;
    const parent = parent2.value;
    const tag = parent.tag();
    let holds: boolean;
    switch (tag) {
      case ExprTag.As:
      case ExprTag.AsConst:
      case ExprTag.Satisfies:
      case ExprTag.NonNull:
      case ExprTag.Instantiation:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) break;
    e = parent;
  }
  return e;
}

/** `StaticMemberExpression`, for an expression that's known not to be part of a JSX tag name. */
function asStaticMemberOutsideTags(e: Expr): [Expr, Ident] | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (!startsWithText(name.bytes(), "#") && !e.isInTypeQuery()) return [obj, name];
  }
  return null;
}

/** `StaticMemberExpression` */
function asStaticMember(e: Expr): [Expr, Ident] | null {
  "use inline";
  const staticMemberOutsideTags = asStaticMemberOutsideTags(e);
  return staticMemberOutsideTags !== null && !e.isJsxTagName() ? staticMemberOutsideTags : null;
}

function symbolOf(ident: Expr): SemanticSymbol | null {
  "use inline";
  const reference = ident.reference();
  if (reference === null) return null;
  return reference.symbol();
}

/** `Err` if `e` isn't a property chain. `Ok(None)` if the chain starts at a JSX element. */
function analyzePropertyChain(e: Expr): Pinned<Dependency> | null | undefined {
  const e2 = inner(e);
  if (e2.tag() === ExprTag.Dot && e2.isJsxTagName()) return undefined;
  const chain = pinned(new Vec<Name>(64));
  let object = e2;
  for (;;) {
    const kind = object.kind();
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      reversePart(chain.room, 0, chain.length);
      return new Dependency(e2.span(), name, symbolOf(object), chain.moved());
    }
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      if (jsx.tag() !== null) return null;
    }
    const result = asStaticMemberOutsideTags(object);
    if (result === null) return undefined;
    const [obj, name] = result;
    chain.push(name.name);
    object = inner(obj);
  }
}

/** Returns `useEffect` for both `useEffect` and `React.useEffect`. */
function nameWithoutReactNamespace(callee: Expr): Name | null {
  const name = callee.asIdent();
  if (name !== null) return name;
  const calleeObject = callee.object();
  const expr = calleeObject !== null && inner(calleeObject).isIdent("React") ? calleeObject : null;
  const expr2 = expr !== null ? asStaticMember(callee) : null;
  return expr2 !== null ? expr2[1].name : null;
}

function funcCallWithoutReactNamespace(call: Call): Name | null {
  return nameWithoutReactNamespace(inner(call.callee()));
}

/** The kinds of node that oxc's `symbolDeclaration` returns. */
const enum DeclaredKind {
  Variable,
  Function,
  Class,
  Parameter,
  Other,
}
type Declared =
  | { readonly kind: DeclaredKind.Variable; readonly value: VarDecl }
  | { readonly kind: DeclaredKind.Function; readonly value: Func }
  | { readonly kind: DeclaredKind.Class; readonly value: Class }
  | { readonly kind: DeclaredKind.Parameter; readonly value: Param }
  | { readonly kind: DeclaredKind.Other };

function declarationOf(symbol: SemanticSymbol): Declared | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let declaration: Declaration | null = null;
  for (const decl of decls) {
    declaration = newDeclaration(symbolFile, decl);
    break;
  }
  if (declaration === null) return null;
  switch (declaration.kind) {
    case DeclarationTag.Var:
      if (!declarationIsCatchParameter(declaration)) {
        const declarationNode = lintSemanticDeclarationNode(declaration);
        if (declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
          const declarator = declarationNode.value;
          return { kind: DeclaredKind.Variable, value: declarator };
        }
        return { kind: DeclaredKind.Other };
      }
      break;
    case DeclarationTag.Param: {
      const pat = declaration.value;
      const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
      let param: Param | null = null;
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        const param2 = it.kind === NodeKind.Param ? it.value : null;
        if (param2 !== null) {
          param = param2;
          break;
        }
      }
      return param !== null ? { kind: DeclaredKind.Parameter, value: param } : { kind: DeclaredKind.Other };
    }
    case DeclarationTag.Fn: {
      const func = declaration.value;
      return { kind: DeclaredKind.Function, value: func };
    }
    case DeclarationTag.Class: {
      const class_ = declaration.value;
      return { kind: DeclaredKind.Class, value: class_ };
    }
  }
  return { kind: DeclaredKind.Other };
}

/** The scope that contains the declaring node. For a `var` in a block, that's the block. */
function scopeOfDeclaration(symbol: SemanticSymbol, declared: Declared): Scope {
  switch (declared.kind) {
    case DeclaredKind.Variable: {
      const declarator = declared.value;
      return nodeScope({ kind: NodeKind.VarDecl, value: declarator });
    }
    case DeclaredKind.Function: {
      const func = declared.value;
      return nodeScope(nodeParent(func.owner()));
    }
    case DeclaredKind.Parameter: {
      const param = declared.value;
      const func = param.func();
      return func !== null ? nodeScope({ kind: NodeKind.Func, value: func }) : symbol.scope();
    }
    case DeclaredKind.Class:
    case DeclaredKind.Other:
      return symbol.scope();
  }
}

function isStrictlyInside(scope: Scope, ancestor: Scope): boolean {
  return !scope.eq2(ancestor) && ancestor.contains(scope);
}

/** `const [state, name] = ..` */
function isSecondOfArrayPattern(declarator: VarDecl, name: Name): boolean {
  const kind = declarator.pat().kind();
  if (kind.kind !== PatKindTag.Array) return false;
  const elements = kind.value;
  const it = elements.get(1, PatElem);
  if (it === null) return false;
  if (!(it.default() === null && !it.isRest())) return false;
  const pat = it.pat();
  const name2 = pat !== null ? pat.asIdent() : null;
  return name2 !== null && name2.eq2(name);
}

/** The dependencies that a function reads. */
class Found implements Value {
  constructor(
    /** In source order, each with its number in `paths`. */
    readonly dependencies: Inline<Pinned<Vec<[Pinned<Dependency>, u32]>>>,
    /**
     * Maps a number in `paths` and a variable to the index in `dependencies`. The variable is part of the key because
     * oxlint hashes it: a nested function's parameter is distinct from an outer variable with the same name.
     */
    readonly positions: Inline<Pinned<HashMap<[u32, SemanticSymbol | null], u32, typeof OfU32AndMaybeSemanticSymbol>>>,
    readonly paths: Inline<Pinned<Paths>>,
    /** One entry per `insert` call, including repeats: the index in `dependencies`. */
    readonly inserted: Inline<Pinned<Vec<u32>>>,
    /** True if a setter returned by `useState` or `useReducer` is referenced outside of nested functions. */
    public hasSetStateCall: boolean,
  ) {}

  moved(): Found {
    return new Found(this.dependencies.moved(), this.positions.moved(), this.paths.moved(), this.inserted.moved(), this.hasSetStateCall);
  }

  static default(): Found {
    "use inline";
    return new Found(
      /* dependencies */ new Vec<[Pinned<Dependency>, u32]>(),
      /* positions */ HashMap.default2(OfU32AndMaybeSemanticSymbol),
      Paths.default(),
      /* inserted */ new Vec<u32>(),
      /* hasSetStateCall */ false,
    );
  }

  insert(this: Pinned<Found>, dependency: Pinned<Dependency>): void {
    const number = this.paths.numberOf(dependency, it => {
      it.value = it.value.withIsFoundWithin(true);
    });
    const at = this.positions.getOrInsertWith([number, dependency.symbol], () => {
      this.paths.list.room[number] = this.paths.list.room[number].withIsFound(true);
      this.dependencies.push([dependency, number]);

      return (this.dependencies.length - 1) >>> 0;
    });
    this.inserted.push(at);
  }

  /**
   * The indices into `dependencies` in the iteration order of oxlint's hash table. oxlint lists the missing
   * dependencies in that order and puts the report at the first. Inserting the same hashes into the same kind of
   * table reproduces the order. `symbols` comes from `symbolSortKeys`.
   */
  oxlintReportOrder(this: Pinned<Found>, symbols: Lasting<[u32, u32][]>): Vec<u32> {
    const self = this;
    const all = self.inserted.all();
    return hashbrownTableOrder(
      new Pulled<[Pinned<Dependency>, u32]>(
        [],
        (function* (): Generator<[Pinned<Dependency>, u32]> {
          for (const item of all) {
            const f = (at: u32): [Pinned<Dependency>, u32] | null => {
              if (at >= self.dependencies.length) return null;
              return [self.dependencies.room[at][0], at];
            };
            const dependency = f(item);
            if (dependency === null) continue;
            yield dependency;
          }
        })(),
      ),
      symbols,
    );
  }
}

/** Inserts `inserted` one by one into a model of oxlint's hash table, and returns their numbers in its iteration order. */
function hashbrownTableOrder(inserted: Pulled<[Pinned<Dependency>, u32]>, symbols: Lasting<[u32, u32][]>): Vec<u32> {
  const seen = pinned(HashSet.default2<Hashed, typeof OfExhaustiveDepsHashed>(OfExhaustiveDepsHashed));
  const table = pinned(HashOrder.new<u32>());
  while (!!inserted.has()) {
    const [dependency, at] = inserted.take();
    const dependencySymbol = dependency.symbol;
    const sortKey = dependencySymbol !== null ? symbolSortKey(dependencySymbol) : null;
    // oxc stores the id XORed with `u32::MAX`, so that `u32::MAX` is stored as 0, and hashes the stored value.
    let x: usize | null;
    if (sortKey !== null) {
      const result = searchBy(symbols, x => {
        const x2 = x[0];
        const sortKeyX = sortKey[0];
        const x3 = x[1];
        const x4 = sortKey[1];
        return orderOf(x2, sortKeyX) || orderOf(x3, x4);
      });
      x = !(result instanceof ThrownUsize) ? result : null;
    } else {
      x = null;
    }
    const hashed: Hashed = new Hashed(dependency, x !== null ? (x ^ 0xffffffff) >>> 0 : null);
    const state = fxBuildHasherBuildHasher();
    hashed.hash2(state);
    const hash = state.finish();
    if (seen.insert(hashed)) table.insert(hash, at);
    else table.insertAgain();
  }
  let order: Pinned<Vec<u32>> = tableOfOxcHashbrownTableOrder(table.hashes.all(), table.capacity);
  if (table.wasInsertAgain && isFull(table.items.length, table.capacity)) {
    const moved = mappedList<u32, u32>(order.all(), item => (item < table.hashes.length ? table.hashes.room[item] : 0));
    const grown = pinned(tableOfOxcHashbrownTableOrder(moved.all(), table.items.length + 1));
    const all = grown.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (item >= order.length) continue;
      vec.push(order.room[item]);
    }
    order = vec;
  }
  const all = order.all();
  const moved = pinned(new Vec<u32>());
  for (const item of all) {
    if (item >= table.items.length) continue;
    moved.push(table.items.room[item]);
  }
  return moved.moved();
}

/** The position of each of `declared` in the iteration order of oxlint's hash table. */
function tablePositions(declared: Lasting<[Pinned<Dependency>, u32][]>, file: File, memo: Pinned<Memo>): Vec<usize> {
  if (memo.symbolSortKeys === null) memo.symbolSortKeys = symbolSortKeys(file);
  const symbols = memo.symbolSortKeys;
  const tableRanks = pinned(vecOf<usize>(filled<usize>(declared.length, 0)));
  const list = pinned(
    hashbrownTableOrder(
      new Pulled<[Pinned<Dependency>, u32]>(
        [],
        (function* (): Generator<[Pinned<Dependency>, u32]> {
          for (let i = 0; i < declared.length; i++) yield [declared[i][0], i >>> 0];
        })(),
      ),
      symbols.all(),
    ),
  );
  const all = list.all();
  for (let tableRank = 0; tableRank < all.length; tableRank++) {
    const at = all[tableRank];
    if (at < tableRanks.length) tableRanks.room[at] = tableRank;
  }
  return tableRanks.moved();
}

/** Sorts `positions`, which are indices into `declared`, into the order oxlint visits them. */
function sortInOxlintOrder(
  positions: Lasting<usize[]>,
  declared: Lasting<[Pinned<Dependency>, u32][]>,
  file: File,
  memo: Pinned<Memo>,
): void {
  "use inline";
  if (positions.length > 1) {
    const tableRanks = pinned(tablePositions(declared, file, memo));
    sortSliceUnstableByKey_UsizeOptionUsizeFn(positions, at => (at < tableRanks.length ? tableRanks.room[at] : null));
  }
}

/** A dependency that hashes and compares like oxlint's `Dependency`. */
class Hashed implements Value {
  constructor(
    readonly dependency: Pinned<Dependency>,
    /** oxc's `SymbolId` */
    readonly symbol: u32 | null,
  ) {}

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    writeStr(state, this.dependency.name);
    const symbol2 = this.symbol;
    state.writeIsize(bitOf(symbol2 !== null));
    if (symbol2 !== null) state.writeU32(symbol2);
    state.writeUsize(this.dependency.chain.length);
    for (const part of this.dependency.chain.all()) writeStr(state, part);
  }

  eq(other: Hashed): boolean {
    return this.dependency.eq(other.dependency);
  }
}

/** Hashes `text` the way `str` is hashed. */
function writeStr(state: Pinned<FxHasher>, text: Name): void {
  "use inline";
  state.write(text.bytes());
  state.writeU8(255);
}

/** The start of the node that declares the symbol, and the start of its name. oxc numbers symbols in that order. */
function symbolSortKey(symbol: SemanticSymbol): [u32, u32] | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  let best: [u32, u32] | null = null;
  let top: [u32, u32] | null = null;
  for (const item of all) {
    const f = (declaration: Declaration): [u32, u32] | null => {
      const declarationNameSpan = lintSemanticDeclarationNameSpan(declaration);
      if (declarationNameSpan === null) return null;
      const name = declarationNameSpan.start;
      let node: u32;
      switch (declaration.kind) {
        case DeclarationTag.Var: {
          const astNodeNode = lintSemanticDeclarationNode(declaration);
          if (astNodeNode === null) return null;
          node = nodeSpan(astNodeNode).start;
          break;
        }
        case DeclarationTag.Param: {
          if (symbol.getName().is("this")) return null;
          const pat = declaration.value;
          const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
          let astNodeNode: Node | null = null;
          for (let it = iterator.next(); it !== null; it = iterator.next()) {
            if (it.kind === NodeKind.Param) {
              astNodeNode = it;
              break;
            }
          }
          if (astNodeNode === null) return null;
          node = nodeSpan(astNodeNode).start;
          break;
        }
        case DeclarationTag.Class:
          node = declaration.value.estreeSpan().start;
          break;
        case DeclarationTag.Other:
          // In oxc `this` isn't a parameter.
          return null;
        default:
          node = name;
      }
      return [node, name];
    };
    const f2 = f(newDeclaration(file, item));
    if (f2 === null) continue;
    let holds: boolean;
    if (top === null) {
      holds = true;
    } else {
      const x = f2[0];
      const topX = top[0];
      const x2 = f2[1];
      const x3 = top[1];
      holds = (orderOf(x, topX) || orderOf(x2, x3)) < 0;
    }
    if (holds) {
      best = f2;
      top = f2;
    }
  }
  return best;
}

/** The `symbolSortKey` of every symbol, sorted. ESLint's scopes have a class's and an enum's name twice. */
function symbolSortKeys(file: File): Vec<[u32, u32]> {
  const all = variables(file).list.all();
  const sortKeys = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < all.length; item++) {
    if (Variables.isImplicit(all[item])) continue;
    const sortKey = symbolSortKey(SemanticSymbol.at(file, item >>> 0));
    if (sortKey === null) continue;
    sortKeys.push(sortKey);
  }
  // Add the symbols that ESLint has no variable for: an enum member with a computed name, and the names in `namespace
  // A.B.C`.
  const stmtsOf = file.stmtsOf(StmtTag.Enum);
  const fileStmtsOf = file.stmtsOf(StmtTag.Module);
  for (const item of stmtsOf) {
    const stmt = Stmt.fromRaw(file, item);
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Enum) {
      for (const it of kind.value.members().each(EnumMember)) sortKeys.push([it.span().start, it.span().start]);
    } else if (kind.kind === StmtKindTag.Module) {
      const it = kind.value;
      if (it.nested() !== null) {
        const iterator: Pinned<Successors<Module>> = new Successors<Module>(it, it => it.nested());
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          const it = next.nameSpan().start;
          sortKeys.push([it, it]);
        }
      }
    }
  }
  for (const item of fileStmtsOf) {
    const stmt = Stmt.fromRaw(file, item);
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Enum) {
      for (const it of kind.value.members().each(EnumMember)) sortKeys.push([it.span().start, it.span().start]);
    } else if (kind.kind === StmtKindTag.Module) {
      const it = kind.value;
      if (it.nested() !== null) {
        const iterator: Pinned<Successors<Module>> = new Successors<Module>(it, it => it.nested());
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          const it = next.nameSpan().start;
          sortKeys.push([it, it]);
        }
      }
    }
  }
  sortPart(sortKeys.room, 0, sortKeys.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  sortKeys.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return sortKeys.moved();
}

/** True if visiting `e` doesn't make oxlint reset its "inside a callee" flag. */
function keepsCalleeFlag(e: Expr): boolean {
  switch (inner(e).tag()) {
    case ExprTag.Ident:
    case ExprTag.This:
    case ExprTag.String:
    case ExprTag.Number:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Null:
      return true;
    default:
      return false;
  }
}

/**
 * The value of oxlint's `is_callee_of_call_expr` flag when it visits `member`. It's true if `member` is inside a
 * call's callee, and oxlint hasn't visited a member access, call or function since it entered the callee. `a.b()`
 * reads `a`, and so do `a.b[c]()` and `x[a.b]()`.
 */
function isCalleeOfCall(member: Expr): boolean {
  let child = member;
  for (;;) {
    const childParent = child.parent();
    if (childParent.kind !== NodeKind.Expr) break;
    const parent = childParent.value;
    const kind = parent.kind();
    switch (kind.kind) {
      case ExprKindTag.Call:
        return kind.value.callee().eq2(child);
      case ExprKindTag.Index: {
        const obj = kind.obj;
        if (!(obj.eq2(child) || keepsCalleeFlag(obj))) return false;
        break;
      }
      case ExprKindTag.Binary: {
        const left = kind.left;
        if (!(left.eq2(child) || keepsCalleeFlag(left))) return false;
        break;
      }
      case ExprKindTag.Cond: {
        const { test, yes } = kind;
        if (!(test.eq2(child) || (keepsCalleeFlag(test) && (yes.eq2(child) || keepsCalleeFlag(yes))))) return false;
        break;
      }
      case ExprKindTag.As:
      case ExprKindTag.AsConst:
      case ExprKindTag.Satisfies:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation:
      case ExprKindTag.Unary:
      case ExprKindTag.Await:
        break;
      default:
        return false;
    }
    child = parent;
  }
  return false;
}

/** oxlint's `ExhaustiveDepsVisitor`. With `withParameters` it covers the parameters as well as the body. */
function findDependencies(func: Func, withParameters: boolean): Found {
  const body = func.body();
  let start: u32;
  if (withParameters) {
    start = 0;
  } else if (!withParameters && body.kind === FnBodyKind.Expr) {
    start = body.value.outerSpan().start;
  } else {
    const bodySpan = func.bodySpan();
    start = bodySpan !== null ? bodySpan.start : 0;
  }
  const idents = pinned(new Vec<Expr>());
  const scopes = pinned(vecOf([nodeScope({ kind: NodeKind.Func, value: func })]));
  while (scopes.length > 0) {
    const scope = scopes.pop();
    const all = referenceList(scope.file).inScopes(scope.file, scope.id, scope.id);
    const list = referenceList(scope.file).all.all();
    for (const item of all) {
      const reference = new Reference(scope.file, list[item]);
      if (!reference.isValue()) continue;
      const it = reference.expr();
      if (it === null) continue;
      if (!(it.spannedSpan().start >= start && it.tag() === ExprTag.Ident && !it.isInTypeQuery())) continue;
      idents.push(it);
    }
    const { file, id } = scope;
    const scopes2 = scopeTree(file).scopes;
    const next = (id + 1) >>> 0;
    const last = scope.data().last;
    let next2: u32 = next;
    const next3 = (): Scope | null => {
      while (next2 <= last) {
        const child = next2;
        if (child >= scopes2.length) return null;
        const data = scopes2.room[child];
        next2 = (data.last + 1) >>> 0;
        if (data.parent === id) return Scope.new(file, child);
      }
      return null;
    };
    for (let item = next3(); item !== null; item = next3()) scopes.push(item);
  }
  sortSliceUnstableByKey(idents.all(), it => it.spannedSpan().start, u32Cmp);
  const found = pinned(Found.default());
  const enclosingFunction = pinned(AncestorMemo.default<Func>());
  for (const ident of idents.all()) {
    const name = ident.asIdent();
    if (name === null) continue;
    const source = pinned(new Dependency(ident.span(), name, symbolOf(ident), /* chain */ new Vec<Name>(64)));
    // `member` ends up as the outermost member expression of `ident.a.b` with its property name, and `source` as
    // the chain it's a property of.
    let member: [Expr, Name] | null = null;
    let at = ident;
    const isInTag = ident.isJsxTagName();
    while (!isInTag) {
      const parent2 = outer(at).parent();
      if (parent2.kind !== NodeKind.Expr) break;
      const parent = parent2.value;
      const staticMemberOutsideTags = asStaticMemberOutsideTags(parent);
      if (staticMemberOutsideTags === null) break;
      const [obj, property] = staticMemberOutsideTags;
      if (!obj.eq2(outer(at))) break;
      const old = member;
      member = [parent, property.name];
      if (old !== null) {
        const [before, property] = old;
        source.span = before.span();
        source.chain.push(property);
      }
      at = parent;
    }
    if (member === null) {
      const sourceSymbol = source.symbol;
      const declared = sourceSymbol !== null ? declarationOf(sourceSymbol) : null;
      if (declared !== null && declared.kind === DeclaredKind.Variable) {
        const declarator = declared.value;
        const init = declarator.init();
        if (init !== null && !init.isParenthesized()) {
          const kind = init.kind();
          if (kind.kind === ExprKindTag.Call) {
            const call = kind.value;
            if (
              funcCallWithoutReactNamespace(call)?.isAny(["useState", "useReducer"]) === true &&
              isSecondOfArrayPattern(declarator, name)
            ) {
              if (
                enclosingFunction
                  .find({ kind: NodeKind.Expr, value: ident }, (given: Node, parent: Node): Func | null => nodeAsFunc(parent))
                  ?.eq(func) === true
              )
                found.hasSetStateCall = true;
            }
          }
        }
      }
      found.insert(source);
      continue;
    }
    const [exprMember, property] = member;
    if (isCalleeOfCall(exprMember)) {
      found.insert(source);
      continue;
    }
    if (property.is("current")) found.insert(source.clone());
    source.chain.push(property);
    found.insert(source);
  }
  return found.moved();
}

/**
 * True if `e` is in a function that's returned from inside `callback`: `return () => ..`. `known` is the memo for
 * `callback`.
 */
function isInsideEffectCleanup(e: Expr, callback: Func, known: Pinned<AncestorMemo<boolean>>): boolean {
  const isInside = known.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): boolean | null => {
    if (parent.kind === NodeKind.Func) {
      const func = parent.value;
      if (func.eq(callback)) return false;
    }
    if (parent.kind === NodeKind.Func) {
      const func = parent.value;
      const owner = func.owner();
      if (owner.kind === NodeKind.Expr) {
        const owner2 = owner.value;
        if (!owner2.isParenthesized()) {
          const parent = owner2.parent();
          return parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return ? true : null;
        }
      }
      return null;
    }
    return null;
  });
  return isInside === true;
}

/** Caches shared by all the calls in a file. */
export class Memo implements Value {
  constructor(
    /** True if a component variable's value is the same on every render. */
    readonly isStable: Inline<Pinned<IdMap<SemanticSymbol, boolean>>>,
    /** True if `variable.current` appears on either side of an assignment. */
    readonly isCurrentWritten: Inline<Pinned<IdMap<SemanticSymbol, boolean>>>,
    /** `symbolSortKeys` */
    public symbolSortKeys: Pinned<Vec<[u32, u32]>> | null,
    /** Every `a.current` in the file, in source order. */
    public currents: Pinned<Vec<Expr>> | null,
    /** The enclosing function of a node. */
    readonly enclosingFunctions: Inline<Pinned<AncestorMemo<Func>>>,
  ) {}

  moved(): Memo {
    return new Memo(
      this.isStable.moved(),
      this.isCurrentWritten.moved(),
      this.symbolSortKeys,
      this.currents,
      this.enclosingFunctions.moved(),
    );
  }

  static default(): Memo {
    "use inline";
    return new Memo(
      /* isStable */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      /* isCurrentWritten */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      /* symbolSortKeys */ null,
      /* currents */ null,
      /* enclosingFunctions */ AncestorMemo.default(),
    );
  }
}

class Component implements Value {
  constructor(readonly scope: Scope) {}

  /** `is_identifier_a_dependency` */
  isDependency(dependency: Pinned<Dependency>, memo: Pinned<Memo>): boolean {
    "use inline";
    const it = this.componentVariable(dependency);
    return it !== null && !this.isStableValue(it[0], it[1], memo);
  }

  /**
   * Returns `dependency`'s variable if it's declared in the component, which makes it a dependency unless its value
   * is stable.
   */
  componentVariable(dependency: Pinned<Dependency>): [SemanticSymbol, Declared] | null {
    const dependencySymbol = dependency.symbol;
    if (dependencySymbol === null) return null;
    const declared = declarationOf(dependencySymbol);
    if (declared === null) return null;
    if (!scopeOfDeclaration(dependencySymbol, declared).eq2(this.scope)) return null;
    let span: Span;
    switch (declared.kind) {
      case DeclaredKind.Variable:
        span = declared.value.span();
        break;
      case DeclaredKind.Function:
        span = declared.value.estreeSpan();
        break;
      case DeclaredKind.Class:
        span = declared.value.estreeSpan();
        break;
      case DeclaredKind.Parameter:
        span = declared.value.span();
        break;
      case DeclaredKind.Other:
        span = Span.empty(0);
        break;
    }
    return !span.contains(dependency.span) ? [dependencySymbol, declared] : null;
  }

  static stability(declared: Declared, symbol: SemanticSymbol): Stability {
    if (declared.kind !== DeclaredKind.Variable) {
      if (declared.kind === DeclaredKind.Function) {
        const func = declared.value;
        if (func.hasBody()) return { kind: StabilityKind.OfFunction, first: func, second: null };
      }
      return { kind: StabilityKind.Known, value: false };
    }
    const declarator = declared.value;
    const declaratorInit = declarator.init();
    const init = declaratorInit !== null ? inner(declaratorInit) : null;
    if (init === null) return { kind: StabilityKind.Known, value: false };
    const kind = init.kind();
    let holds: boolean;
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const func = kind.value;
        return { kind: StabilityKind.OfFunction, first: func, second: declarator.pat().asIdent() !== null ? symbol : null };
      }
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
      case ExprKindTag.Number:
      case ExprKindTag.BigInt:
      case ExprKindTag.String:
        holds = declarator.varKind() === VarKind.Const;
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        const hook = funcCallWithoutReactNamespace(call);
        if (hook === null) return { kind: StabilityKind.Known, value: false };
        let isAny = hook.isAny(["useRef", "useEffectEvent"]);
        if (!isAny) {
          let holds: boolean =
            hook.isAny(["useState", "useReducer", "useTransition", "useActionState"]) &&
            isSecondOfArrayPattern(declarator, symbol.getName());
          if (holds) {
            const all = referenceList(symbol.file).ofVariable(symbol.index);
            const list = referenceList(symbol.file).all.all();
            let found: boolean = false;
            for (const item of all) {
              const it: Expr | null = new Reference(symbol.file, list[item]).expr();
              if (it === null) continue;
              const parent = it.parent();
              if (parent.kind === NodeKind.Expr) {
                const parent2 = parent.value;
                const kind = parent2.kind();
                if (kind.kind === ExprKindTag.Assign && kind.target.eq2(it)) {
                  found = true;
                  break;
                }
              }
            }
            holds = !found;
          }
          isAny = holds;
        }
        holds = isAny;
        break;
      }
      default:
        holds = false;
    }
    return { kind: StabilityKind.Known, value: holds };
  }

  /** The component's variables that `func` reads. `null` if it reads `own`, the variable it's assigned to. */
  variablesReadIn(func: Func, own: SemanticSymbol | null): Pinned<Vec<[SemanticSymbol, Declared]>> | null {
    const found = pinned(findDependencies(func, false));
    let holds = own !== null;
    if (holds) {
      holds = found.dependencies.all().some(x => {
        const symbol2 = x[0].symbol;
        return symbol2 === null || own === null ? symbol2 === null && own === null : symbol2.eq(own);
      });
    }
    if (holds) return null;
    const all = found.dependencies.all();
    const vec = pinned(new Vec<[SemanticSymbol, Declared]>());
    for (const item of all) {
      const componentVariable = this.componentVariable(item[0]);
      if (componentVariable === null) continue;
      vec.push(componentVariable);
    }
    return vec;
  }

  /**
   * oxlint's `isStableValue`, which treats a function that it's already visiting as stable. So a variable's value
   * is stable unless an unstable one is reachable from it, following edges from each function to the variables it
   * reads. Functions that read each other are found like strongly connected components (Tarjan's algorithm), so each
   * function is visited once per file.
   */
  isStableValue(symbol: SemanticSymbol, declared: Declared, memo: Pinned<Memo>): boolean {
    const known = memo.isStable.getBoolean(symbol);
    if (known !== null) return known;
    const stack = pinned(new Records<Frame>());
    // The functions that have been entered and from which a function in `stack` is reachable.
    const open = pinned(new Vec<SemanticSymbol>());
    const numbers = pinned(IdMap.default<SemanticSymbol, usize>(() => HashMap.default2<u32, usize, typeof ManualsOfU32>(ManualsOfU32)));
    let entering: [SemanticSymbol, Declared] | null = [symbol, declared];
    for (;;) {
      const old = entering;
      entering = null;
      if (old !== null) {
        const [oldSymbol, declared] = old;
        const stability = Component.stability(declared, oldSymbol);
        let reads: Pinned<Vec<[SemanticSymbol, Declared]>> | null | undefined;
        switch (stability.kind) {
          case StabilityKind.Known:
            if (stability.value) {
              memo.isStable.insert(oldSymbol, true);
              reads = undefined;
              break;
            }
            if (!(stability.value as boolean)) {
              reads = null;
              break;
            }
            unreachable();
          case StabilityKind.OfFunction: {
            const func = stability.first;
            const own = stability.second;
            reads = this.variablesReadIn(func, own);
            break;
          }
        }
        if (reads !== undefined) {
          if (reads !== undefined && reads === null) {
            memo.isStable.insert(oldSymbol, false);
            break;
          }
          if (!(reads !== undefined && reads !== null)) unreachable();
          const reads2 = reads as Pinned<Vec<[SemanticSymbol, Declared]>>;
          const number = numbers.len();
          numbers.insert(oldSymbol, number);
          open.push(oldSymbol);
          stack.push(new Frame(oldSymbol, reads2.moved(), /* next */ 0, number, /* lowest */ number));
        }
      }
      const last = stack.length - 1;
      if (stack.length === 0) return true;
      const top = stack.room[last];
      const at = top.next;
      if (at < top.reads.length) {
        const read = top.reads.room[at];
        top.next++;
        const memoBoolean = memo.isStable.getBoolean(read[0]);
        const number = numbers.get(read[0]);
        if (!(memoBoolean !== null && memoBoolean)) {
          if (memoBoolean !== null && !memoBoolean) break;
          if (memoBoolean === null && number !== null) top.lowest = Math.min(top.lowest, number);
          else entering = read;
        }
        continue;
      }
      const { symbol: symbol2, number, lowest } = top;
      stack.length > 0 ? pinned(stack.pop()) : null;
      if (lowest === number) {
        while (open.length > 0) {
          const stable = open.pop();
          memo.isStable.insert(stable, true);
          if (stable.eq(symbol2)) break;
        }
      }
      const stackLast = stack.length - 1;
      if (stack.length > 0) {
        const below = stack.room[stackLast];
        below.lowest = Math.min(below.lowest, lowest);
      }
    }
    for (const item of open.all()) memo.isStable.insert(item, false);
    return false;
  }
}

/** Tells whether a variable's value is the same on every render. */
const enum StabilityKind {
  Known,
  /**
   * It's stable if everything the function reads is stable. Also holds the variable that the function is assigned
   * to.
   */
  OfFunction,
}
type Stability =
  | { readonly kind: StabilityKind.Known; readonly value: boolean }
  | { readonly kind: StabilityKind.OfFunction; readonly first: Func; readonly second: SemanticSymbol | null };

class Frame implements Value {
  constructor(
    public symbol: SemanticSymbol,
    readonly reads: Inline<Pinned<Vec<[SemanticSymbol, Declared]>>>,
    public next: usize,
    public number: usize,
    /** The lowest number among the functions in `open` that are reachable from it. */
    public lowest: usize,
  ) {}

  moved(): Frame {
    return new Frame(this.symbol, this.reads.moved(), this.next, this.number, this.lowest);
  }

  become(this: Pinned<Frame>, other: Frame): void {
    this.symbol = other.symbol;
    this.reads.become(other.reads);
    this.next = other.next;
    this.number = other.number;
    this.lowest = other.lowest;
  }
}

function isExpressionReferentiallyUnique(e: Expr): boolean {
  const values = pinned(new Vec<Expr>(96));
  values.push(e);
  while (values.length > 0) {
    const value = values.pop();
    const kind = inner(value).kind();
    switch (kind.kind) {
      case ExprKindTag.Array:
      case ExprKindTag.Object:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.New:
      case ExprKindTag.Regex:
      case ExprKindTag.Jsx:
        return true;
      case ExprKindTag.Cond: {
        const { yes, no } = kind;
        values.pushAll(yes, no);
        continue;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          const { left, right } = kind;
          values.pushAll(left, right);
          continue;
        }
        break;
      case ExprKindTag.Assign: {
        const value = kind.value;
        values.push(value);
        continue;
      }
    }
  }
  return false;
}

function isDeclarationReferentiallyUnique(symbol: SemanticSymbol): boolean {
  const declaration = declarationOf(symbol);
  if (declaration !== null && (declaration.kind === DeclaredKind.Class || declaration.kind === DeclaredKind.Function)) return true;
  if (declaration !== null && declaration.kind === DeclaredKind.Variable) {
    const declarator = declaration.value;
    if (declarator.pat().tag() !== PatTag.Ident) return false;
    const init = declarator.init();
    return init !== null && isExpressionReferentiallyUnique(init);
  }
  return false;
}

/**
 * `appendedTo` is the array literal, if oxlint offers to append the missing dependencies to it, and the `isFirst`
 * argument for `replaceArray`.
 */
function reportMissing(
  cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
  given: [Expr, Name],
  missing: Lasting<[Span, Pinned<Buf>][]>,
  array: Span,
  mutable: Bytes | null,
  appendedTo: [Expr, boolean] | null,
): void {
  const [node, hook] = given;
  if (missing.length === 0) return;
  const first = missing[0];
  const names = pinned(new Buf());
  for (let at = 0; at < missing.length; at++) {
    const name = missing[at][1];
    names.add(at === 0 ? letters("'") : at + 1 === missing.length ? letters(", and '") : letters(", '"));
    names.add(name.bytes());
    names.push(ch("'"));
  }
  const mutable2 = mutable !== null ? pinned(concat(letters(". Mutable values like '"), mutable, AREN_T_VALID)) : pinned(new Buf());
  const report = pinned(
    cx
      .report(first[0], missing.length === 1 ? MISSING_DEPENDENCY : MISSING_DEPENDENCIES)
      .calledWith(node)
      .commentsApplyAt(array)
      .data("hook", hook)
      .data("dependencies", names)
      .data("mutable", mutable2)
      .labelsWith(labels => {
        // Only label a single dependency. More label texts would be noise.
        if (missing.length === 1) {
          const name = missing[0][1];
          const hook2 = hook.bytes();
          const name2 = name.bytes();
          labels.first_2(`${asUtf8(hook2)} uses \`${asUtf8(name2)}\` here`);
        }
        for (let i = 1; i < missing.length; i++) {
          const span = missing[i][0];
          labels.push(span, "");
        }
        labels.push(array, "");
      }),
  );
  let reportLives = true;
  try {
    if (appendedTo !== null) {
      const [array, isFirst] = appendedTo;
      reportLives = false;
      report
        .suggestDangerously(INCLUDE_OR_REMOVE, (fixer): Pinned<Fix> =>
          replaceArray(fixer, array, printArray(array, null, missing).bytes(), isFirst),
        )
        .drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/**
 * Replaces `array` with `text`. If several fixes change one array, oxlint applies the first one it reaches and leaves
 * the others to the next pass. We apply the fix that starts first, so every fix but the first keeps the `[` and starts
 * after it.
 */
function replaceArray(fixer: File, array: Expr, text: Bytes, isFirst: boolean): Fix {
  const whole = array.span();
  if (text.length >= 1 && text[0] === ch("[")) {
    const rest = cut(text, 1);
    if (!isFirst) return fixerReplace<Span, Bytes>(fixer, Span.new((whole.start + 1) >>> 0, whole.end), rest);
  }
  return fixerReplace<Span, Bytes>(fixer, whole, text);
}

/**
 * oxlint's replacement for `array`: its elements without the one at `removed`, followed by `appended`. It's printed
 * like oxc prints an array, with each element on its own line if there are more than two, and without comments.
 */
function printArray(array: Expr, removed: Span | null, appended: Lasting<[Span, Pinned<Buf>][]>): Buf {
  const kind = array.kind();
  if (kind.kind !== ExprKindTag.Array) return new Buf();
  const elements = kind.value;
  const remaining = pinned(new Vec<Expr>(96));
  for (const element of elements.each(Expr)) {
    if (!!(removed !== null && removed.equals(element.outerSpan()))) continue;
    remaining.push(element);
  }
  const len = remaining.length + appended.length;
  const isMultiLine = len > 2;
  const codegen = pinned(Codegen.default());
  codegen.code.push(ch("["));
  if (isMultiLine) codegen.getIndent();
  const exprs = remaining.all();
  let count = 0;
  const exprsCount = exprs.length;
  const count2 = exprsCount + appended.length;
  for (let i = 0; i < count2; i++) {
    let item: Expr | ThrownVecU8;
    if (i < exprsCount) {
      try {
        item = exprs[i];
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        item = e;
      }
    } else {
      try {
        throw new ThrownVecU8(appended[i - exprsCount][1]);
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        item = e;
      }
    }
    const i2 = count++;
    if (i2 !== 0) codegen.code.push(ch(","));
    if (isMultiLine) codegen.printSoftNewline();
    else if (i2 !== 0) codegen.code.push(ch(" "));
    if (!(item instanceof ThrownVecU8)) {
      if (item.isMissing()) {
        if (i2 + 1 === len) codegen.code.push(ch(","));
        continue;
      }
    }
    if (!(item instanceof ThrownVecU8)) {
      printElement(codegen, item);
    } else {
      if (!(item instanceof ThrownVecU8)) unreachable();
      const name = item.error;
      codegen.code.add(name.bytes());
    }
  }
  if (isMultiLine) {
    codegen.dedent();
    codegen.printSoftNewline();
  }
  codegen.code.push(ch("]"));
  return codegen.code.moved();
}

function printElement(codegen: Pinned<Codegen>, element: Expr): void {
  const kind = element.kind();
  let element2: Expr;
  if (kind.kind === ExprKindTag.Spread) {
    const argument = kind.value;
    codegen.code.addShort(0x2e2e2en, 3);
    element2 = argument;
  } else {
    element2 = element;
  }
  const isSequence = element2.binaryOp() === BinOp.Comma;
  if (isSequence) codegen.code.push(ch("("));
  printExpression(codegen, element2);
  if (isSequence) codegen.code.push(ch(")"));
}

/** `node` can be any call. `additionalHooks` is the rule's option. */
export function run(
  cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
  node: Expr,
  additionalHooks: Pinned<Regex> | null,
  memo: Pinned<Memo>,
): void {
  const call = node.asCall();
  if (call === null) return;
  const callee = call.callee();
  const hook = nameWithoutReactNamespace(callee);
  if (!(hook !== null && !callee.isParenthesized())) return;
  const name = hook.bytes();
  let callbackIndex: usize;
  if (isText(name, "useEffect") || isText(name, "useLayoutEffect") || isText(name, "useCallback") || isText(name, "useMemo")) {
    callbackIndex = 0;
  } else if (isText(name, "useImperativeHandle")) {
    callbackIndex = 1;
  } else if (additionalHooks !== null && additionalHooks.test(name)) {
    callbackIndex = 0;
  } else {
    return;
  }
  const component = memo.enclosingFunctions.find({ kind: NodeKind.Expr, value: node }, (given: Node, parent: Node): Func | null => {
    const it = nodeAsFunc(parent);
    const func = it !== null ? (it.kind() !== FnKind.StaticBlock ? it : null) : null;
    return func;
  });
  if (component === null) return;
  const component2 = new Component(nodeScope({ kind: NodeKind.Func, value: component }));
  const args = call.args();
  const callbackNode = args.get(callbackIndex, Expr);
  if (callbackNode === null) {
    cx.report(node, MISSING_CALLBACK).calledWith(node).data("hook", hook).drop();
    return;
  }
  const dependenciesNode = args.get(callbackIndex + 1, Expr);
  const isEffect = contains(hook.bytes(), letters("Effect"));
  if (dependenciesNode === null && !isEffect) {
    if (hook.isAny(["useCallback", "useMemo"])) {
      const gone = pinned(
        cx
          .report(node, DEPENDENCY_ARRAY_REQUIRED)
          .calledWith(node)
          .data("hook", hook)
          .fix((fixer: File): Pinned<Fix> => pinned(fixerInsertAfter(fixer, callbackNode.outerSpan(), ", []"))),
      );
      gone.drop();
    }
    return;
  }
  const callbackExpr = inner(callbackNode);
  const kind = callbackExpr.kind();
  let callback: Func;
  if (kind.kind === ExprKindTag.Fn) {
    callback = kind.value;
  } else if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    if (dependenciesNode === null) return;
    // Don't report it if it's listed in the array.
    const kind2 = inner(dependenciesNode).kind();
    if (kind2.kind === ExprKindTag.Array) {
      const elements = kind2.value;
      const found = elements.some(Expr, element => {
        const ident = inner(element).asIdent();
        return ident !== null && ident.eq2(name);
      });
      if (found) return;
    }
    const symbol = symbolOf(callbackExpr);
    if (symbol === null) return;
    const declared = declarationOf(symbol);
    if (declared === null) return;
    if (isStrictlyInside(component2.scope, scopeOfDeclaration(symbol, declared))) return;
    switch (declared.kind) {
      case DeclaredKind.Variable: {
        const declarator = declared.value;
        const it = declarator.init();
        const exprKind: [ExprKind, boolean] | null = it !== null ? [it.kind(), it.isParenthesized()] : null;
        if (exprKind !== null && exprKind[0].kind === ExprKindTag.Fn && !exprKind[1]) {
          const func = getValueOfExprKind_3(exprKind[0]);
          callback = func;
        } else {
          if (exprKind !== null) {
            reportMissing(cx, [node, hook], [[callbackExpr.span(), Buf.of(name.bytes())]], dependenciesNode.outerSpan(), null, null);
            return;
          }
          return;
        }
        break;
      }
      case DeclaredKind.Function:
        callback = declared.value;
        break;
      case DeclaredKind.Parameter:
        reportMissing(cx, [node, hook], [[callbackExpr.span(), Buf.of(name.bytes())]], dependenciesNode.outerSpan(), null, null);
        return;
      default:
        return;
    }
  } else {
    cx.report(callee, UNKNOWN_DEPENDENCIES).calledWith(node).data("hook", hook).drop();
    return;
  }
  if (callback.isAsync() && isEffect) cx.report(callback.estreeSpan(), ASYNC_EFFECT).calledWith(node).drop();
  let expr: Expr | null;
  if (dependenciesNode !== null) {
    const f = (it: Expr): Expr | null => {
      const array = inner(it);
      const kind = array.kind();
      if (kind.kind === ExprKindTag.Array) return array;
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        if (name.is("undefined") && symbolOf(array) === null) return null;
      }
      cx.report(it.outerSpan(), NOT_ARRAY_LITERAL).calledWith(node).data("hook", hook).drop();
      return null;
    };
    expr = f(dependenciesNode);
  } else {
    expr = null;
  }
  const array = expr;
  const found = pinned(findDependencies(callback, true));
  if (isEffect && mentionsBit(cx.base.file, CURRENT_BIT)) reportRefsInCleanups(cx, [node, callback], component2, memo);
  if (array === null) {
    if (isEffect && pinned(findDependencies(callback, false)).hasSetStateCall) {
      cx.report(callee, INFINITE_RERENDER).calledWith(node).data("hook", hook).drop();
    }
    return;
  }
  const arrayKind = array.kind();
  if (arrayKind.kind !== ExprKindTag.Array) return;
  const elements = arrayKind.value;
  // The declared dependencies, each with its number in `found.paths`.
  const declared = pinned(new Vec<[Pinned<Dependency>, u32]>());
  for (const element of elements.each(Expr)) {
    if (element.tag() === ExprTag.Missing) continue;
    if (element.tag() === ExprTag.Spread) {
      cx.report(element, COMPLEX_EXPRESSION).calledWith(node).data("hook", hook).drop();
      continue;
    }
    const element2 = inner(element);
    const dependency = analyzePropertyChain(element2);
    if (!(dependency !== undefined && dependency === null)) {
      if (dependency !== undefined && dependency !== null) {
        const number = found.paths.numberOf(dependency, (given: Ref<Path>): void => {});
        if (found.paths.list.room[number].declared !== 0) {
          cx.report(dependency.span, DUPLICATE).calledWith(node).drop();
        } else {
          declared.push([dependency, number]);
          found.paths.list.room[number] = found.paths.list.room[number].withDeclared(declared.length);
        }
      } else {
        const tag = element2.tag();
        let isLiteral: boolean;
        switch (tag) {
          case ExprTag.True:
          case ExprTag.False:
          case ExprTag.Null:
          case ExprTag.Number:
          case ExprTag.BigInt:
          case ExprTag.Regex:
          case ExprTag.String:
            isLiteral = true;
            break;
          default:
            isLiteral = false;
        }
        if (isLiteral) cx.report(element2, LITERAL).calledWith(node).drop();
        else cx.report(element2, COMPLEX_EXPRESSION).calledWith(node).data("hook", hook).drop();
      }
    }
  }
  // The unnecessary outer-scope dependencies, as indices into `declared`.
  const outer = pinned(new Vec<usize>());
  const all = declared.all();
  for (let at = 0; at < all.length; at++) {
    const dependency = all[at][0];
    const symbol = dependency.symbol;
    if (symbol !== null) {
      const isRefCurrent = dependency.chain.length === 1 && dependency.endsInCurrent() && !component2.isDependency(dependency, memo);
      if (!isStrictlyInside(component2.scope, symbol.scope()) && !isRefCurrent) continue;
    }
    outer.push(at);
  }
  sortInOxlintOrder(outer.all(), declared.all(), cx.base.file, memo);
  const firstOuter = outer.length > 0 ? outer.room[0] : null;
  for (const item of outer.all()) {
    const f = (at: usize): [usize, [Pinned<Dependency>, u32]] | null => {
      if (at >= declared.length) return null;
      return [at, declared.room[at]];
    };
    const f2 = f(item);
    if (f2 === null) continue;
    const at = f2[0];
    const dependency = f2[1][0];
    const gone = pinned(
      cx
        .report(dependency.span, UNNECESSARY_OUTER_SCOPE)
        .calledWith(node)
        .data("hook", hook)
        .data("dependency", dependency.name)
        .fix((fixer: File): Pinned<Fix> => {
          const text = pinned(printArray(array, dependency.span, []));
          return replaceArray(fixer, array, text.bytes(), firstOuter === at);
        }),
    );
    gone.drop();
  }
  // The undeclared dependencies, as indices into `found.dependencies`.
  const dependencys = found.dependencies.all();
  const undeclared = pinned(new Vec<usize>());
  for (let item = 0; item < dependencys.length; item++) {
    const dependency = dependencys[item];
    const number = dependency[1];
    if (found.paths.get(number).declared !== 0) continue;
    const [it, dependencyNumber] = dependency;
    // A read of `foo.current` counts as a read of `foo`.
    const base = found.paths.get(dependencyNumber).base;
    const base2 = it.symbol;
    let endsInCurrent = it.endsInCurrent();
    if (endsInCurrent) {
      const state = fxBuildHasherBuildHasher();
      state.writeU32(base);
      state.writeIsize(bitOf(base2 !== null));
      if (base2 !== null) base2.hash(state);
      endsInCurrent =
        found.positions.rows.places.find(state.finish(), (i: usize): boolean => {
          const key = found.positions.rows.keys.room[i];
          const keySymbol = key[1];
          return key[0] === base && (keySymbol === null || base2 === null ? keySymbol === null && base2 === null : keySymbol.eq(base2));
        }) !== null;
    }
    if (endsInCurrent) continue;
    const number2 = dependency[1];
    const iterator: Pinned<Successors<u32>> = new Successors<u32>(
      found.paths.get(number2).base,
      (it: u32): u32 | null => found.paths.get(it).base,
    );
    let holds: boolean = false;
    for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next === 0) break;
      if (found.paths.get(next).declared !== 0) {
        holds = true;
        break;
      }
    }
    if (holds) continue;
    if (!component2.isDependency(dependency[0], memo)) continue;
    undeclared.push(item);
  }
  if (undeclared.length > 1) {
    if (memo.symbolSortKeys === null) memo.symbolSortKeys = symbolSortKeys(cx.base.file);
    const symbols = memo.symbolSortKeys;
    const ranks = pinned(vecOf<usize>(filled<usize>(found.dependencies.length, 0)));
    const oxlintReportOrder = found.oxlintReportOrder(symbols.all()).all();
    for (let rank = 0; rank < oxlintReportOrder.length; rank++) {
      const at = oxlintReportOrder[rank];
      if (at < ranks.length) ranks.room[at] = rank;
    }
    sortSliceByKey3(undeclared.all(), (at: usize): usize | null => (at < ranks.length ? ranks.room[at] : null), optionUsizeCmp);
  }
  for (const item of undeclared.all()) {
    if (item >= found.dependencies.length) continue;
    const number = found.dependencies.room[item][1];
    found.paths.list.room[number] = found.paths.list.room[number].withIsUndeclared(true);
  }
  const paths = found.paths;
  if (undeclared.length !== 0) {
    const dependency =
      declared.all().find(([it, number]) => {
        return it.endsInCurrent() && paths.base(number).isUndeclared;
      }) ?? null;
    const all = undeclared.all();
    const missing = pinned(new Vec<[Span, Pinned<Buf>]>());
    for (const item of all) {
      if (item >= found.dependencies.length) continue;
      const it = found.dependencies.room[item][0];
      missing.push([it.span, it.text()]);
    }
    const span = array.span();
    const buf: Pinned<Buf> | null = dependency !== null ? dependency[0].text() : null;
    reportMissing(cx, [node, hook], missing.all(), span, buf !== null ? buf.bytes() : null, [array, outer.length === 0]);
  }
  const declaredDependencys = declared.all();
  const effectEvents = pinned(new Vec<usize>());
  for (let item = 0; item < declaredDependencys.length; item++) {
    const [dependency]: [Pinned<Dependency>, u32] = declaredDependencys[item];
    const dependencySymbol = dependency.symbol;
    const declared = dependencySymbol !== null ? declarationOf(dependencySymbol) : null;
    if (declared === null || declared.kind !== DeclaredKind.Variable) continue;
    const declarator = declared.value;
    const init = declarator.init();
    const init2 = init !== null && !init.isParenthesized() ? init : null;
    if (init2 === null) continue;
    const kind = init2.kind();
    if (kind.kind !== ExprKindTag.Call || funcCallWithoutReactNamespace(kind.value)?.is("useEffectEvent") !== true) continue;
    effectEvents.push(item);
  }
  sortInOxlintOrder(effectEvents.all(), declared.all(), cx.base.file, memo);
  for (const effectEvent of effectEvents.all()) {
    if (effectEvent >= declared.length) continue;
    const dependency = declared.room[effectEvent][0];
    cx.report(dependency.span, USE_EFFECT_EVENT).calledWith(node).drop();
  }
  // Effects may have more dependencies than they need.
  if (!isEffect) {
    // The pairs where one dependency is a property of the other: the array indices of the first, of the second, and
    // of the one that's the property.
    const pairs = pinned(new Vec<[usize, usize, usize]>());
    const dependencys = declared.all();
    for (let at = 0; at < dependencys.length; at++) {
      const number = dependencys[at][1];
      const iterator: Pinned<Successors<u32>> = new Successors<u32>(paths.get(number).base, (it: u32): u32 | null => paths.get(it).base);
      for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (next === 0) break;
        const declared = paths.get(next).declared;
        if (declared < 1) continue;
        const other = declared - 1;
        pairs.push([Math.min(at, other), Math.max(at, other), at]);
      }
    }
    // oxlint visits the pairs in its hash table's iteration order.
    if (pairs.length > 1) {
      const tableRanks = pinned(tablePositions(declared.all(), cx.base.file, memo));
      const all = pairs.all();
      for (let i = 0; i < all.length; i++) {
        const at = all[i][0];
        const allAt = all[i][1];
        const first = at < tableRanks.length ? tableRanks.room[at] : 0;
        const second = allAt < tableRanks.length ? tableRanks.room[allAt] : 0;
        const next = Math.max(first, second);
        all[i] = [Math.min(first, second), all[i][1], all[i][2]];
        all[i] = [all[i][0], next, all[i][2]];
      }
    }
    sortSliceUnstable_UsizeAndUsizeAndUsize(pairs.all());
    const all = pairs.all();
    for (const [, , at] of all) {
      if (at >= declared.length) continue;
      const dependency = declared.room[at][0];
      cx.report(array, UNNECESSARY_DEPENDENCY)
        .calledWith(node)
        .data("hook", hook)
        .data<Pinned<Buf>>("dependency", dependency.text())
        .drop();
    }
    const declaredDependencys = declared.all();
    const notNeeded = pinned(new Vec<usize>());
    for (let item = 0; item < declaredDependencys.length; item++) {
      const [, number]: [Pinned<Dependency>, u32] = declaredDependencys[item];
      if (paths.get(number).isFound || paths.get(number).isFoundWithin || paths.get(number).isUndeclared) continue;
      const iterator: Pinned<Successors<u32>> = new Successors<u32>(paths.get(number).base, (it: u32): u32 | null => paths.get(it).base);
      let holds: boolean = false;
      for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (next === 0) break;
        const it = paths.get(next);
        if (it.isUndeclared || it.declared !== 0) {
          holds = true;
          break;
        }
      }
      if (holds) continue;
      notNeeded.push(item);
    }
    sortInOxlintOrder(notNeeded.all(), declared.all(), cx.base.file, memo);
    for (const item of notNeeded.all()) {
      if (item >= declared.length) continue;
      const dependency = declared.room[item][0];
      cx.report(array, UNNECESSARY_DEPENDENCY)
        .calledWith(node)
        .data("hook", hook)
        .data<Pinned<Buf>>("dependency", dependency.text())
        .drop();
    }
  }
  const dependencys2 = declared.all();
  const changing = pinned(new Vec<usize>());
  for (let item = 0; item < dependencys2.length; item++) {
    const [it]: [Pinned<Dependency>, u32] = dependencys2[item];
    if (!(it.chain.length === 0 && it.symbol !== null && isDeclarationReferentiallyUnique(it.symbol))) continue;
    changing.push(item);
  }
  sortInOxlintOrder(changing.all(), declared.all(), cx.base.file, memo);
  const firstChanging = changing.length > 0 && outer.length === 0 && undeclared.length === 0 ? changing.room[0] : null;
  for (const item of changing.all()) {
    const f = (at: usize): [usize, [Pinned<Dependency>, u32]] | null => {
      if (at >= declared.length) return null;
      return [at, declared.room[at]];
    };
    const f2 = f(item);
    if (f2 === null) continue;
    const at = f2[0];
    const dependency = f2[1][0];
    const gone = pinned(
      cx
        .report(dependency.span, CHANGES_EVERY_RENDER)
        .calledWith(node)
        .data("hook", hook)
        .data("dependency", dependency.name)
        .labelsWith((labels: Pinned<Details>): void => {
          const it = dependency.symbol;
          let declaration: Declaration | null;
          if (it !== null) {
            const file = it.file;
            const variable = it.variable();
            const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
            const file2 = it.file;
            const variable2 = it.variable();
            const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
            let declaration2: Declaration | null = null;
            for (const item of decls2) {
              declaration2 = newDeclaration(file2, item);
              break;
            }
            declaration = declaration2;
          } else {
            declaration = null;
          }
          const name = dependency.name.bytes();
          labels.first("it will always cause this hook to re-evaluate");
          const span = declaration !== null ? lintSemanticDeclarationNameSpan(declaration) : null;
          labels.push_2(span ?? Span.default(), `\`${asUtf8(name)}\` is declared here`);
        })
        .suggestDangerously(MEMOIZE, (fixer: File): Pinned<Fix> => {
          const text = pinned(printArray(array, dependency.span, []));
          return replaceArray(fixer, array, text.bytes(), firstChanging === at);
        }),
    );
    gone.drop();
  }
}

function reportRefsInCleanups(
  cx: Pinned<Cx<ExhaustiveDeps, Pinned<State>>>,
  given: [Expr, Func],
  component: Component,
  memo: Pinned<Memo>,
): void {
  const [node, callback] = given;
  const within = callback.estreeSpan();
  if (memo.currents === null) {
    const all = cx.base.file.exprsOf(ExprTag.Dot);
    const currents = pinned(new Vec<Expr>());
    for (const item of all) {
      const it = groupedExpr(cx.base.file, item);
      const staticMember = asStaticMember(it);
      if (!(staticMember !== null && staticMember[1].name.is("current"))) continue;
      currents.push(it);
    }
    sortSliceUnstableByKey(currents.all(), it => it.span().start, u32Cmp);
    memo.currents = currents;
  }
  const currents = memo.currents;
  const first = partitionPoint(currents.room, 0, currents.length, it => it.span().start < within.start);
  const insideEffectCleanup = pinned(AncestorMemo.default<boolean>());
  for (let i = first; i < currents.length; i++) {
    const member = currents.room[i];
    if (!(member.spannedSpan().start < within.end)) break;
    const staticMemberOutsideTags = asStaticMemberOutsideTags(member);
    if (!(staticMemberOutsideTags !== null && within.contains(member.span()))) continue;
    const obj = staticMemberOutsideTags[0];
    if (!isInsideEffectCleanup(member, callback, insideEffectCleanup)) continue;
    const obj2 = inner(obj);
    if (obj2.tag() === ExprTag.Ident) {
      const symbol = symbolOf(obj2);
      if (symbol !== null) {
        // `ref.current` on either side of an assignment.
        const to = memo.isCurrentWritten.ids.getOrInsertWithVec(symbol.index, () => {
          const all = referenceList(symbol.file).ofVariable(symbol.index);
          const list = referenceList(symbol.file).all.all();
          let found: boolean = false;
          for (const item of all) {
            const it: Expr | null = new Reference(symbol.file, list[item]).expr();
            if (it === null) continue;
            const parent = it.parent();
            if (parent.kind === NodeKind.Expr) {
              const parent2 = parent.value;
              if (!it.isParenthesized() && !parent2.isParenthesized()) {
                const staticMember = asStaticMember(parent2);
                if (staticMember !== null && staticMember[1].name.is("current")) {
                  const parent = parent2.parent();
                  if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Assign) {
                    found = true;
                    break;
                  }
                }
              }
            }
          }
          return found;
        });
        const isWritten = aimed<boolean>(to);
        if (isWritten) continue;
        const declared = declarationOf(symbol);
        if (declared !== null && !scopeOfDeclaration(symbol, declared).eq2(component.scope)) continue;
      }
    }
    cx.report(member, REF_IN_CLEANUP).calledWith(node).drop();
  }
}

class OfExhaustiveDepsHashed {
  static hashOne(self: Hashed): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(exhaustiveDepsHashed: Hashed, other: Hashed): boolean {
    "use inline";
    return exhaustiveDepsHashed.eq(other);
  }
}

// From src/lint/plugins/oxlint/exhaustive_deps.rs:
// oxlint 1.87's `react/exhaustive-deps`. It's more a separate rule than a port of `react-hooks/exhaustive-deps`: it
// has different messages, reports each unnecessary dependency separately, and has its own definition of a dependency.
