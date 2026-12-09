"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { Ref, unfailing } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { letters, u64 } from "dough";
import type { Call, Dot } from "../ast/e.ts";
import { DataKind, type Expr } from "../ast/expr.ts";
import type { Arg } from "../ast/g.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import { type AstRef, type ImportKind, LOC_EMPTY, type Loc, RANGE_NONE, refEq, refHash, refInnerIndex, refIsValid } from "../ast/index.ts";
import { LocRef, storeRefAsPtr, storeRefEq } from "../ast/nodes.ts";
import {
  MEMBERS_EMPTY,
  type Members,
  type MembersIter,
  type Scope,
  membersGet,
  membersIter,
  membersIterNext,
  membersPut,
} from "../ast/scope.ts";
import type { Stmt } from "../ast/stmt.ts";
import { type AstSymbol, Kind } from "../ast/symbol.ts";
import type { StringArrayHashMap } from "../collections/array-hash-map.ts";
import { vecAppend } from "../collections/vec-ext.ts";
import { autoHashContextCtxEql_AstRef } from "../collections/zig-hash-map.ts";
import { ThrownJsParserErrorError } from "./error.ts";
import { findSymbol } from "./index.ts";
import {
  addImportRecordByRange,
  currentScope,
  currentScopeMut,
  declareGeneratedSymbol,
  importRecordListItems,
  jsxClassicMemberExpression,
  loadNameFromRef,
  moduleScopeMut,
  newSymbol,
  recordImportPropertyUse,
  recordUsage,
  runtimeIdentifierRef,
} from "./p.ts";
import type { P } from "./parse/index.ts";
import { JSXImport, UsedAs, jsxImportTagName } from "./parser.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { Runtime } from "../options-types/jsx.ts";
import { Host, JsxImportKind, type ReactCompilerState, parentheses, targetsWithDefaults, typeCasts } from "../react-compiler/program.ts";

export class ReactCompilerHostAsHost_5<U extends boolean> extends Host {
  constructor(readonly it: Pinned<ReactCompilerHost<U>>) {
    super();
  }

  symbols(): Lasting<Pinned<AstSymbol>[]> {
    return this.it.symbols();
  }

  moduleScope(): Pinned<Scope> {
    return this.it.moduleScope();
  }

  importRecords(): Lasting<Pinned<ImportRecord>[]> {
    return this.it.importRecords();
  }

  typeCasts(): Lasting<[i32, i32][]> {
    return typeCasts<Pinned<ReactCompilerHost<U>>>(this.it);
  }

  targetsWithDefaults(): Lasting<[i32, i32][]> {
    return targetsWithDefaults<Pinned<ReactCompilerHost<U>>>(this.it);
  }

  parentheses(): Lasting<[i32, i32][]> {
    return parentheses<Pinned<ReactCompilerHost<U>>>(this.it);
  }

  namespaceOfImportItem(a: u64): u64 | null {
    return this.it.namespaceOfImportItem(a);
  }

  isRawTemplate(a: u64): boolean {
    return this.it.isRawTemplate(a);
  }

  isModuleLevel(a: u64): boolean {
    return this.it.isModuleLevel(a);
  }

  refName(a: u64): Bytes {
    return this.it.refName(a);
  }

  scopeForLoc(a: i32): Pinned<Scope> | null {
    return this.it.scopeForLoc(a);
  }

  jsxImport(a: JsxImportKind): u64 {
    return this.it.jsxImport(a);
  }

  jsxImportKind(a: u64): JsxImportKind | null {
    return this.it.jsxImportKind(a);
  }

  isJsxDev(): boolean {
    return this.it.p.options.jsx.development;
  }

  isJsxClassic(): boolean {
    return this.it.isJsxClassic();
  }

  jsxClassicFactory(a: i32): Expr {
    return this.it.jsxClassicFactory(a);
  }

  newGenerated(a: Bytes): u64 {
    return this.it.newGenerated(a);
  }

  newLocal(a: Bytes): u64 {
    return this.it.newLocal(a);
  }

  newImportItem(a: Bytes): u64 {
    return this.it.newImportItem(a);
  }

  runtimeSentinel(a: boolean): u64 {
    return this.it.runtimeSentinel(a);
  }

  globalRef(a: Bytes): u64 {
    return this.it.globalRef(a);
  }

  recordUsage(a: u64): void {
    this.it.recordUsage(a);
  }

  recordImportPropertyUse(a: Expr, b: Bytes): boolean {
    return this.it.recordImportPropertyUse(a, b);
  }

  recordImportPropertyCall(a: u64, b: Bytes): void {
    this.it.recordImportPropertyCall(a, b);
  }

  addImportRecord(a: Bytes, b: ImportKind): [u32, u64] {
    return this.it.addImportRecord(a, b);
  }
}

/** What `P.enterReactCompilerCandidate` decided about a function. */
class ReactCompilerCandidate implements Value {
  constructor(
    readonly prevMayReplaceBody: boolean,
    /** The function is handed to the compiler once its body has been visited. */
    readonly isTaken: boolean,
    /** The binding that names it: its own declaration, or the `A` in `const A = () => {}`. */
    readonly binding: AstRef | null,
    readonly inReactHoc: boolean,
    readonly isTopLevel: boolean,
  ) {}
}

export class ReactCompilerHost<TS extends boolean> implements Value {
  unused: u8 = 0;

  constructor(readonly p: P<TS, false>) {}

  static new<TS extends boolean>(p: P<TS, false>): ReactCompilerHost<TS> {
    return new ReactCompilerHost<TS>(p);
  }

  symbols(this: Pinned<ReactCompilerHost<TS>>): Lasting<Pinned<AstSymbol>[]> {
    return this.p.symbols.all();
  }

  moduleScope(this: Pinned<ReactCompilerHost<TS>>): Pinned<Scope> {
    return storeRefAsPtr<Pinned<Scope>>(this.p.moduleScope)!;
  }

  importRecords(this: Pinned<ReactCompilerHost<TS>>): Lasting<Pinned<ImportRecord>[]> {
    "use inline";
    return importRecordListItems(this.p.importRecords);
  }

  isModuleLevel(this: Pinned<ReactCompilerHost<TS>>, ref_: AstRef): boolean {
    const at = refInnerIndex(ref_);
    if (at >= this.p.symbols.length) return false;
    const symbol = this.p.symbols.room[at];
    const name = symbol.originalName;
    // `currentScope` is the body of the function being compiled, and its parent holds the arguments.
    const parent = currentScope(this.p).parent;
    let outer: Pinned<Scope> | null = parent !== null ? storeRefAsPtr<Pinned<Scope>>(parent)!.parent : null;
    for (;;) {
      if (outer === null) break;
      const member = membersGet(storeRefAsPtr<Pinned<Scope>>(outer)!.members, name);
      if (member !== null && refEq(member.ref_, ref_)) return true;
      outer = storeRefAsPtr<Pinned<Scope>>(outer)!.parent;
    }
    return false;
  }

  namespaceOfImportItem(this: Pinned<ReactCompilerHost<TS>>, ref: AstRef): AstRef | null {
    const at = refInnerIndex(ref);
    if (at >= this.p.symbols.length) return null;
    const symbol = this.p.symbols.room[at];
    const name = symbol.originalName;
    const all = pinned(this.p.importItemsForNamespace.iter());
    let found: u64 | null = null;
    for (let next = all.next(); next !== null; next = all.next()) {
      const f = (given: [AstRef, Pinned<StringArrayHashMap<LocRef>>]): AstRef | null => {
        const namespace = given[0];
        const locRef = given[1].get(name);
        if (locRef === null) return null;
        return refEq(locRef.ref_, ref) ? namespace : null;
      };
      const nextF = f(next);
      if (nextF !== null) {
        found = nextF;
        break;
      }
    }
    return found;
  }

  isRawTemplate(this: Pinned<ReactCompilerHost<TS>>, ref_: AstRef): boolean {
    const astRef = this.p.runtimeImports.at(letters("__rawTemplate"));
    return astRef !== null && refEq(astRef, ref_);
  }

  refName(this: Pinned<ReactCompilerHost<TS>>, ref_: AstRef): Bytes {
    return loadNameFromRef(this.p, ref_);
  }

  scopeForLoc(this: Pinned<ReactCompilerHost<TS>>, loc: Loc): Pinned<Scope> | null {
    "use inline";
    // Post-visit, identifier refs are already resolved; lowering's
    // inline name→symbol resolution is unused.
    return null;
  }

  isJsxClassic(this: Pinned<ReactCompilerHost<TS>>): boolean {
    return this.p.options.jsx.runtime !== Runtime.Automatic;
  }

  jsxClassicFactory(this: Pinned<ReactCompilerHost<TS>>, loc: Loc): Expr {
    "use inline";
    return jsxClassicMemberExpression(this.p, loc, jsx => jsx.factory);
  }

  jsxImportKind(this: Pinned<ReactCompilerHost<TS>>, ref_: AstRef): JsxImportKind | null {
    const tagOf = this.p.jsxImports.tagOf(ref_);
    if (tagOf === null) return null;
    switch (tagOf) {
      case JSXImport.Jsx:
        return JsxImportKind.Jsx;
      case JSXImport.Jsxs:
        return JsxImportKind.Jsxs;
      case JSXImport.JsxDEV:
        return JsxImportKind.JsxDEV;
      case JSXImport.Fragment:
        return JsxImportKind.Fragment;
      default:
        return JsxImportKind.CreateElement;
    }
  }

  jsxImport(this: Pinned<ReactCompilerHost<TS>>, kind: JsxImportKind): AstRef {
    let kind2: JSXImport;
    switch (kind) {
      case JsxImportKind.Jsx:
        kind2 = JSXImport.Jsx;
        break;
      case JsxImportKind.Jsxs:
        kind2 = JSXImport.Jsxs;
        break;
      case JsxImportKind.JsxDEV:
        kind2 = JSXImport.JsxDEV;
        break;
      case JsxImportKind.Fragment:
        kind2 = JSXImport.Fragment;
        break;
      default:
        kind2 = JSXImport.CreateElement;
        break;
    }
    const p = this.p;
    const existing = p.jsxImports.getWithTag(kind2);
    if (existing !== null) return existing;
    const newRef = declareGeneratedSymbol(p, Kind.Other, jsxImportTagName(kind2));
    const locRef = new LocRef(LOC_EMPTY, newRef);
    p.isImportItem.insertTrue(newRef, true, autoHashContextCtxEql_AstRef);
    p.jsxImports.set(kind2, locRef);
    return newRef;
  }

  newGenerated(this: Pinned<ReactCompilerHost<TS>>, name: Bytes): AstRef {
    const p = this.p;
    const name2 = allocSliceCopy2(name);
    const ref_ = newSymbol(p, Kind.Other, name2);
    vecAppend<AstRef>(moduleScopeMut(p).generated, ref_);
    return ref_;
  }

  newLocal(this: Pinned<ReactCompilerHost<TS>>, name: Bytes): AstRef {
    const p = this.p;
    const name2 = allocSliceCopy2(name);
    const ref_ = newSymbol(p, Kind.Other, name2);
    // current_scope is the FunctionBody of the function being compiled.
    vecAppend<AstRef>(currentScopeMut(p).generated, ref_);
    return ref_;
  }

  newImportItem(this: Pinned<ReactCompilerHost<TS>>, name: Bytes): AstRef {
    const p = this.p;
    const name2 = allocSliceCopy2(name);
    const ref_ = newSymbol(p, Kind.Import, name2);
    vecAppend<AstRef>(moduleScopeMut(p).generated, ref_);
    p.isImportItem.insertTrue(ref_, true, autoHashContextCtxEql_AstRef);
    return ref_;
  }

  runtimeSentinel(this: Pinned<ReactCompilerHost<TS>>, early: boolean): AstRef {
    "use inline";
    const p = this.p;
    const name = early ? letters("__EARLY_RETURN_SENTINEL") : letters("__MEMO_CACHE_SENTINEL");
    return runtimeIdentifierRef(p, name);
  }

  globalRef(this: Pinned<ReactCompilerHost<TS>>, name: Bytes): AstRef {
    const p = this.p;
    const name2 = allocSliceCopy2(name);
    // current_scope is the component's FunctionBody here; find_symbol walks
    // up to module scope.
    return unfailing(() => findSymbol(p, LOC_EMPTY, name2), ThrownJsParserErrorError).ref;
  }

  recordUsage(this: Pinned<ReactCompilerHost<TS>>, ref_: AstRef): void {
    recordUsage(this.p, ref_);
  }

  recordImportPropertyUse(this: Pinned<ReactCompilerHost<TS>>, target: Expr, name: Bytes): boolean {
    return recordImportPropertyUse(this.p, target, name, UsedAs.Value);
  }

  recordImportPropertyCall(this: Pinned<ReactCompilerHost<TS>>, import_: AstRef, name: Bytes): void {
    const reads = this.p.importSymbolPropertyUses.getPtrMut(import_, refHash, refEq);
    if (reads !== null) {
      const i = reads.inner.placeOf(name);
      if (i !== null) reads.inner.values.room[i] = reads.inner.values.room[i].withIsCallTarget(true);
    }
  }

  addImportRecord(this: Pinned<ReactCompilerHost<TS>>, path: Bytes, kind: ImportKind): [u32, AstRef] {
    const p = this.p;
    const path2 = allocSliceCopy2(path);
    const index = addImportRecordByRange(p, kind, RANGE_NONE, path2);
    const namespaceRef = newSymbol(p, Kind.Other, path2);
    vecAppend<AstRef>(moduleScopeMut(p).generated, namespaceRef);
    return [index, namespaceRef];
  }
}

/** Drops the replaced body's symbols, or the renamer prints a new local `count` as `count2`. */
export function dropSymbolsOfReplacedFunction<TS extends boolean>(self: P<TS, false>, name: AstRef | null): void {
  const body = self.currentScope;
  const next = MEMBERS_EMPTY();
  storeRefAsPtr<Pinned<Scope>>(body)!.members = next;
  storeRefAsPtr<Pinned<Scope>>(body)!.children.length = 0;
  const args = storeRefAsPtr<Pinned<Scope>>(body)!.parent;
  if (args !== null) {
    // Still printed: `arguments`, and `name` when a function expression declares it here.
    let kept = MEMBERS_EMPTY();
    let iterator = membersIter(storeRefAsPtr<Pinned<Scope>>(args)!.members);
    for (;;) {
      const ref = new Ref<MembersIter>(iterator);
      const result = membersIterNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const [key, member] = result;
      const kind = self.symbols.room[refInnerIndex(member.ref_)].kind;
      if (kind === Kind.Arguments || (name !== null && refEq(name, member.ref_))) {
        const ref = new Ref<Members>(kept);
        membersPut(ref, key, member);
        kept = ref.value;
      }
    }
    storeRefAsPtr<Pinned<Scope>>(args)!.members = kept;
    storeRefAsPtr<Pinned<Scope>>(args)!.children.retain(child => storeRefEq(child, body));
  }
}

/**
 * Call this before visiting any part of a function. Upstream considers every function that isn't a method, isn't in a
 * class, and isn't inside a function it already compiles. The surrounding statement only gives the function its name.
 *
 * Consumes `reactCompilerCandidateName`, so that a function in a default argument can't pick it up, and sets
 * `reactCompilerMayReplaceBody` for the visit.
 */
export function enterReactCompilerCandidate<TS extends boolean>(
  self: P<TS, false>,
  isMethod: boolean,
  isTopLevel: boolean,
  hasReactHooksSuppression: boolean,
  args: Lasting<Pinned<Arg>[]>,
  hasRestArg: boolean,
  body: Lasting<Stmt[]>,
): ReactCompilerCandidate {
  const { reactCompilerMayReplaceBody: prevMayReplaceBody, reactCompilerCandidateName: old } = self;
  self.reactCompilerCandidateName = null;
  const binding = old !== null && refIsValid(old) ? old : null;
  const inReactHoc = self.reactCompilerInReactHoc;
  self.reactCompilerInReactHoc = false;
  let isTaken: boolean = false;
  if (!isMethod && !prevMayReplaceBody && self.enclosingClassKeyword.len === 0) {
    const rc = self.reactCompiler;
    self.reactCompiler = null as ReactCompilerState | null;
    if (rc !== null) {
      const name = binding !== null ? loadNameFromRef(self, binding) : null;
      isTaken = rc.mayCompile(
        new ReactCompilerHostAsHost_5<TS>(pinned(ReactCompilerHost.new(self))),
        name,
        inReactHoc,
        isTopLevel,
        hasReactHooksSuppression,
        args,
        hasRestArg,
        body,
      );
      self.reactCompilerMayReplaceBody = isTaken;
      self.reactCompiler = rc as ReactCompilerState | null;
    }
  }
  return new ReactCompilerCandidate(prevMayReplaceBody, isTaken, binding, inReactHoc, isTopLevel);
}

/**
 * Whether `expr` is a function, or `memo(fn)` / `forwardRef(fn)`, in which case this returns `Some(true)`. Anything
 * else returns `null`, so that a name can't reach an unrelated function somewhere inside `expr`.
 */
export function reactCompilerCandidateExpr<TS extends boolean>(self: P<TS, false>, expr: Expr): boolean | null {
  const data = expr.data;
  if (data.kind === DataKind.EArrow || data.kind === DataKind.EFunction) return false;
  if (data.kind === DataKind.ECall) {
    const call = data.value;
    if (!storeRefAsPtr<Pinned<Call>>(call)!.wasJsxElement && isReactHocCallee(self, storeRefAsPtr<Pinned<Call>>(call)!.target)) {
      const all = storeRefAsPtr<Pinned<Call>>(call)!.args;
      const data = all.length > 0 ? all.room[0].data : null;
      return data !== null && (data.kind === DataKind.EArrow || data.kind === DataKind.EFunction) ? true : null;
    }
  }
  return null;
}

function isReactHocCallee<TS extends boolean>(self: P<TS, false>, target: Expr): boolean {
  const data = target.data;
  let name: Bytes;
  switch (data.kind) {
    case DataKind.EIdentifier:
      name = loadNameFromRef(self, data.value);
      break;
    case DataKind.EImportIdentifier:
      name = loadNameFromRef(self, data.value);
      break;
    case DataKind.EDot: {
      const member = data.value;
      const data2 = storeRefAsPtr<Pinned<Dot>>(member)!.target.data;
      let obj: Bytes;
      if (data2.kind === DataKind.EIdentifier) obj = loadNameFromRef(self, data2.value);
      else if (data2.kind === DataKind.EImportIdentifier) obj = loadNameFromRef(self, data2.value);
      else return false;
      if (!isText(obj, "React")) return false;
      name = storeRefAsPtr<Pinned<Dot>>(member)!.name;
      break;
    }
    default:
      return false;
  }
  return isText(name, "forwardRef") || isText(name, "memo");
}
