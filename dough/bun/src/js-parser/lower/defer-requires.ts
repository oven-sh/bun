"use on demand";
import { Buf, orderOfBytes, stripPrefix, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Vec, filled, pinned, reversePart, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { BKind, type BObject, Identifier } from "../../ast/b.ts";
import { Binding } from "../../ast/binding.ts";
import {
  Arrow,
  type Binary,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  EArray,
  type EFunction,
  type EObject,
  EString,
  Index,
  type New,
  ToRightOfBinary,
  ToTargetOfCall,
  ToTargetOfDot,
  type Unary,
  Undefined,
} from "../../ast/e.ts";
import {
  DataKind as AstExprDataKind,
  Expr,
  booleanIntoDataStore,
  getValueOfData_10,
  getValueOfData_3,
  getValueOfData_5,
} from "../../ast/expr.ts";
import { Arg, Decl, FnBody, type Property as AstGProperty, PropertyKind } from "../../ast/g.ts";
import { FLAGS_IS_UNUSED } from "../../ast/import-record.ts";
import {
  type AstRef,
  FlagsFunction,
  ImportKind,
  LOC_EMPTY,
  type Loc,
  Property as AstProperty,
  refEq,
  refInnerIndex,
} from "../../ast/index.ts";
import { type Part, StrictModeKind, storeRefAsPtr } from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import { type Block, Comment, type If, type Local, Return, type SExpr, kindIsUsing } from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../../ast/stmt.ts";
import { Kind } from "../../ast/symbol.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { isAllAscii } from "../../bun-core/index.ts";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import { vecFromSlice, vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { importRecordListItems, moduleScope, newExpr, newSymbol, pS, valueForRequire } from "../p.ts";
import type { P } from "../parse/index.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillIter2 } from "../../model/alloc/mimalloc-arena.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import { packageOf } from "../../paths/index.ts";

const KNOWN_PACKAGES_TABLE: Lasting<Bytes[]> = [
  letters("@babel/eslint-parser"),
  letters("@babel/helper-compilation-targets"),
  letters("@eslint-community/eslint-plugin-eslint-comments"),
  letters("@eslint-community/eslint-utils"),
  letters("@eslint/config-array"),
  letters("@eslint/eslintrc"),
  letters("@eslint/js"),
  letters("@eslint/plugin-kit"),
  letters("@next/eslint-plugin-next"),
  letters("ajv"),
  letters("array-includes"),
  letters("array.prototype.findlast"),
  letters("array.prototype.findlastindex"),
  letters("array.prototype.flat"),
  letters("array.prototype.flatmap"),
  letters("array.prototype.tosorted"),
  letters("browserslist"),
  letters("call-bind-apply-helpers"),
  letters("caniuse-lite"),
  letters("core-js-compat"),
  letters("es-abstract"),
  letters("es-iterator-helpers"),
  letters("eslint"),
  letters("eslint-config-next"),
  letters("eslint-import-resolver-node"),
  letters("eslint-module-utils"),
  letters("eslint-plugin-compat"),
  letters("eslint-plugin-es-x"),
  letters("eslint-plugin-flowtype"),
  letters("eslint-plugin-import"),
  letters("eslint-plugin-jest"),
  letters("eslint-plugin-jsx-a11y"),
  letters("eslint-plugin-promise"),
  letters("eslint-plugin-react"),
  letters("eslint-plugin-react-hooks"),
  letters("eslint-plugin-sonarjs"),
  letters("eslint-plugin-unicorn"),
  letters("eslint-plugin-vue"),
  letters("espree"),
  letters("get-intrinsic"),
  letters("jsx-ast-utils"),
  letters("object.entries"),
  letters("object.fromentries"),
  letters("object.values"),
  letters("parse-json"),
  letters("postcss-selector-parser"),
  letters("prop-types"),
  letters("resolve"),
  letters("semver"),
  letters("tsconfig-paths"),
  letters("typescript-eslint"),
  letters("vue-eslint-parser"),
];

export class WhileLoading implements Value {
  constructor(
    /** How many functions are around what is visited, not counting those that are called where they are written. */
    public functionsAround: u32,
    /** The function that the call which is being visited calls. */
    public called: Loc | null,
    /** By symbol */
    readonly reads: Inline<Pinned<Vec<u32>>>,
    /** Import records */
    readonly requires: Inline<Pinned<Vec<u32>>>,
    /** Those that are deferred, sorted, each with its letter for `LOADS` */
    readonly deferred: Inline<Pinned<Vec<[u32, u8]>>>,
  ) {}

  static default(): WhileLoading {
    "use inline";
    return new WhileLoading(
      /* functionsAround */ 0,
      /* called */ null,
      /* reads */ new Vec<u32>(),
      /* requires */ new Vec<u32>(),
      /* deferred */ new Vec<[u32, u8]>(),
    );
  }

  noteRead(this: Pinned<WhileLoading>, symbol: AstRef): void {
    "use inline";
    const at = refInnerIndex(symbol);
    if (this.reads.length <= at) this.reads.resize(at + 1, 0);
    this.reads.room[at] = (this.reads.room[at] + 1) >>> 0;
  }

  /** Returns what to take off `functionsAround` after the function at `loc`. */
  enterFunction(this: Pinned<WhileLoading>, loc: Loc): u32 {
    "use inline";
    const old = this.called;
    this.called = null;
    const counts = bitOf(old !== loc);
    this.functionsAround = (this.functionsAround + counts) >>> 0;
    return counts;
  }
}

/** Where the function is that `call` calls, and its body, if that is written in place and runs to its end. */
export function functionCalledInPlace(call: Pinned<Call>): [Loc, Lasting<Stmt[]>] | null {
  const data = call.target.data;
  let target: Expr;
  done: {
    if (data.kind === AstExprDataKind.EDot) {
      const dot = data.value;
      const name = storeRefAsPtr<Pinned<Dot>>(dot)!.name;
      if (isText(name, "call") || isText(name, "apply")) {
        target = storeRefAsPtr<Pinned<Dot>>(dot)!.target;
        break done;
      }
    }
    target = call.target;
  }
  // One with a name can call itself.
  const targetData = target.data;
  if (targetData.kind === AstExprDataKind.EFunction) {
    const it = targetData.value;
    if (storeRefAsPtr<Pinned<EFunction>>(it)!.func.name === null) {
      const function_ = storeRefAsPtr<Pinned<EFunction>>(it)!;
      if ((function_.func.flags & (1 << FlagsFunction.IsAsync)) === 0) {
        const function_2 = storeRefAsPtr<Pinned<EFunction>>(it)!;
        if ((function_2.func.flags & (1 << FlagsFunction.IsGenerator)) === 0)
          return [target.loc, storeRefAsPtr<Pinned<EFunction>>(it)!.func.body.stmts];
      }
    }
  }
  if (targetData.kind === AstExprDataKind.EArrow) {
    const it = targetData.value;
    if (!storeRefAsPtr<Pinned<Arrow>>(it)!.isAsync) return [target.loc, storeRefAsPtr<Pinned<Arrow>>(it)!.body.stmts];
  }
  return null;
}

/**
 * While what these require loads, it changes no other module, as the modules of `postcss` and `@babel/types` do, which
 * register themselves. Sorted.
 */
const KNOWN_PACKAGES: Lasting<Bytes[]> = KNOWN_PACKAGES_TABLE;

export function isInKnownPackage(path: Bytes): boolean {
  "use inline";
  const it = packageOf(path);
  return (
    it !== null &&
    (startsWithText(it.bytes(), "@typescript-eslint/") ||
      !(searchBy(KNOWN_PACKAGES, x => orderOfBytes(x, it.bytes())) instanceof ThrownUsize))
  );
}

/** What compilers wrap a `require` in that has been an `import`. */
function isInteropHelper(name: Bytes): boolean {
  if (
    isText(name, "__importDefault") ||
    isText(name, "__importStar") ||
    isText(name, "__toESM") ||
    isText(name, "_interopRequireDefault") ||
    isText(name, "_interopRequireWildcard") ||
    isText(name, "_interop_require_default") ||
    isText(name, "_interop_require_wildcard") ||
    isText(name, "_interopDefault") ||
    isText(name, "_interopDefaultCompat") ||
    isText(name, "_interopDefaultLegacy") ||
    isText(name, "_interopNamespace") ||
    isText(name, "_interopNamespaceCompat") ||
    isText(name, "_interopNamespaceDefault") ||
    isText(name, "getDefaultExportFromCjs")
  )
    return true;
  return false;
}

/** To call what these export makes a value and changes nothing, but for `hasEffect`. */
function onlyMakesValues(specifier: Bytes): boolean {
  "use inline";
  if (isText(specifier, "debug") || isText(specifier, "zod") || isText(specifier, "zod/v3") || isText(specifier, "zod/v4")) return true;
  return false;
}

function hasEffect(method: Bytes): boolean {
  if (
    isText(method, "add") ||
    isText(method, "clear") ||
    isText(method, "config") ||
    isText(method, "disable") ||
    isText(method, "enable") ||
    isText(method, "load") ||
    isText(method, "log") ||
    isText(method, "parse") ||
    isText(method, "parseAsync") ||
    isText(method, "register") ||
    isText(method, "remove") ||
    isText(method, "save") ||
    isText(method, "setErrorMap")
  )
    return true;
  return false;
}

const enum Origin {
  Unknown,
  Module,
  /** See `onlyMakesValues` */
  MakerOfValues,
}

const enum PlaceKind {
  Declaration,
  Property,
  /** `exports.name = ..` */
  Export,
}
type Place =
  | { readonly kind: PlaceKind.Declaration; readonly first: Pinned<Local>; readonly second: usize }
  | { readonly kind: PlaceKind.Property; readonly first: EObject; readonly second: usize }
  | { readonly kind: PlaceKind.Export; readonly first: Pinned<Binary>; readonly second: Pinned<SExpr> };

class Candidate implements Value {
  constructor(
    readonly place: Place,
    /** The `require` in the initializer. Without one it is made of other candidates. */
    readonly record: u32 | null,
    readonly loads: boolean,
    readonly bindings: Inline<Pinned<Vec<AstRef>>>,
    /** What the initializer reads */
    readonly reads: Inline<Pinned<Vec<AstRef>>>,
    public isDeferred: boolean,
  ) {}
}

class Found implements Value {
  constructor(
    readonly candidates: Inline<Pinned<Vec<Pinned<Candidate>>>>,
    /** Each with what it reads */
    readonly unusedValues: Inline<Pinned<Vec<[Pinned<SExpr>, Pinned<Vec<AstRef>>]>>>,
    /** By symbol */
    readonly origins: Inline<Pinned<Vec<Origin>>>,
    /** By symbol */
    readonly isDeclaredAgain: Inline<Pinned<Vec<boolean>>>,
    /** By symbol: to read a property reads it */
    readonly isHandedOn: Inline<Pinned<Vec<boolean>>>,
    /** By symbol: `requireName()` of Rollup, `require_name()` of esbuild */
    readonly loadsBundledModule: Inline<Pinned<Vec<boolean>>>,
    /** It has statements left over that only make a schema, and schemas of `enum`s, which are assigned to. */
    readonly hasReactCompiler: boolean,
    /** The number of statements of the longest body, and how many functions that are called in place it is in */
    public longestBody: usize,
    public depth: u32,
  ) {}
}

class Initializer implements Value {
  constructor(
    public record: u32 | null,
    readonly reads: Inline<Pinned<Vec<AstRef>>>,
    public makesValue: boolean,
    public loadsBundledModule: boolean,
  ) {}

  static default(): Initializer {
    return new Initializer(/* record */ null, /* reads */ new Vec<u64>(), /* makesValue */ false, /* loadsBundledModule */ false);
  }
}

class Names implements Value {
  constructor(
    readonly defer: AstRef,
    readonly lazy: AstRef,
    readonly it: AstRef,
  ) {}
}

/**
 * The last line of a module, or of the function around it: this, a digit for how many functions most of the module is in,
 * and, each after a tab, what it imports (`i`) or requires (`r`) while it loads, what it requires once a property is read
 * (`p`), which is often soon, and what it requires once a function is called (`f`).
 */
const LOADS: Bytes = bytesOf("//#bun-loads ");

/** More is deferred in the module at `path`. */
export function hasReactCompiler(path: Bytes): boolean {
  "use inline";
  const buf = packageOf(path);
  return buf !== null && isText(buf.bytes(), "eslint-plugin-react-hooks");
}

/** Returns how many functions that are called in place most of the module is in. */
export function deferRequires<TS extends boolean>(self: P<TS, false>, parts: Lasting<Pinned<Part>[]>): u32 {
  const x = pinned(vecOf<Origin>(filled<Origin>(self.symbols.length, Origin.Unknown)));
  const x2 = pinned(vecOf<boolean>(filled<boolean>(self.symbols.length, false)));
  const x3 = pinned(vecOf<boolean>(filled<boolean>(self.symbols.length, false)));
  const loaders = pinned(loadersOfBundledModules(self));
  const reactCompiler = hasReactCompiler(self.source.path.text);
  let longestBody: usize = 0;
  for (const part of parts) longestBody += part.stmts.length;
  const found = pinned(
    new Found(
      new Vec<Pinned<Candidate>>(),
      /* unusedValues */ new Vec<[Pinned<SExpr>, Pinned<Vec<u64>>]>(),
      /* origins */ x.moved(),
      /* isDeclaredAgain */ x2.moved(),
      /* isHandedOn */ x3.moved(),
      /* loadsBundledModule */ loaders.moved(),
      reactCompiler,
      longestBody,
      /* depth */ 0,
    ),
  );
  if (found.hasReactCompiler) {
    const all = self.symbols.all();
    const origins = found.origins.all();
    const count = Math.min(all.length, origins.length);
    for (let i = 0; i < count; i++) {
      const symbol = all[i];
      const originalName = symbol.originalName;
      if (isText(originalName, "parseEnvironmentConfig") || isText(originalName, "withLoc")) origins[i] = Origin.MakerOfValues as Origin;
    }
  }
  for (const symbol of self.symbols.all()) {
    if (!symbol.hasLink()) continue;
    const target = refInnerIndex(symbol.link);
    if (target < found.isDeclaredAgain.length) found.isDeclaredAgain.room[target] = true;
  }
  for (const part of parts) findCandidates(self, part.stmts, true, 0, found);
  if (moduleScope(self).containsDirectEval) return found.depth;
  const reads = pinned(self.whileLoading.reads.taken());
  reads.resize(self.symbols.length, 0);
  for (const [unused, itsReads] of found.unusedValues.drainFrom(0)) {
    const next = newExpr(self, new Undefined(), storeRefAsPtr<Pinned<SExpr>>(unused)!.value.loc, ownIntoDataStore);
    storeRefAsPtr<Pinned<SExpr>>(unused)!.value = next;
    for (const read of itsReads.all()) {
      const at = refInnerIndex(read);
      reads.room[at] = Math.max(reads.room[at] - 1, 0);
    }
  }
  for (const part of found.candidates.all()) {
    for (const read of part.reads.all()) {
      const at = refInnerIndex(read);
      reads.room[at] = Math.max(reads.room[at] - 1, 0);
    }
  }
  const records = importRecordListItems(self.importRecords);
  // `const { method } = require("a")` may precede `require("a").method = ..`.
  let loadedNow: Pinned<Vec<Bytes>> = new Vec<Bytes>();
  for (const candidate of found.candidates.all()) candidate.isDeferred = true;
  for (;;) {
    // An initializer only reads earlier candidates.
    const candidates = found.candidates.all();
    for (let i = candidates.length - 1; i >= 0; i--) {
      const candidate = candidates[i];
      if (!candidate.isDeferred) continue;
      const bindings = candidate.bindings;
      const isReadNow = bindings.all().some(x => reads.room[refInnerIndex(x)] > 0);
      const isUsed = bindings.all().some(x => self.symbols.room[refInnerIndex(x)].useCountEstimate > 0);
      // It is required for what loading it does.
      const isForEffect = !isUsed && candidate.loads && bindings.length !== 0;
      const record = candidate.record;
      let isLoadedNow: boolean;
      if (record !== null) {
        const key = records[record].path.text;
        isLoadedNow = !(searchBy(loadedNow.all(), x => orderOfBytes(x, key)) instanceof ThrownUsize);
      } else {
        isLoadedNow = false;
      }
      candidate.isDeferred = !isReadNow && !isForEffect && !isLoadedNow;
      if (!candidate.isDeferred) {
        for (const read of candidate.reads.all()) {
          const at = refInnerIndex(read);
          reads.room[at] = (reads.room[at] + 1) >>> 0;
        }
      }
    }
    const foundCandidates = found.candidates.all();
    const deferred = pinned(new Vec<u32>());
    for (const foundCandidate of foundCandidates) {
      if (!foundCandidate.isDeferred) continue;
      const record = foundCandidate.record;
      if (record === null) continue;
      deferred.push(record);
    }
    sortPart(deferred.room, 0, deferred.length, (x, y) => orderOf(x, y));
    const before = loadedNow.length;
    const all = self.whileLoading.requires.all();
    const vec = pinned(new Vec<Bytes>());
    for (const item of all) {
      if (!(searchBy(deferred.all(), x => orderOf(x, item)) instanceof ThrownUsize)) continue;
      vec.push(records[item].path.text);
    }
    loadedNow = vec;
    if (loadedNow.length === before) break;
    sortPart(loadedNow.room, 0, loadedNow.length, (x, y) => orderOfBytes(x, y));
  }
  // A property has nothing to wait for if the module is loaded by then.
  const candidates = found.candidates.all();
  const isDeferred = pinned(vecOf<boolean>(filled<boolean>(self.symbols.length, false)));
  for (const part of candidates) {
    if (!part.isDeferred) continue;
    for (const binding of part.bindings.all()) isDeferred.room[refInnerIndex(binding)] = true;
  }
  found.candidates.retain(it => {
    return it.isDeferred && (it.loads || it.bindings.length !== 0 || it.reads.all().some(x => isDeferred.room[refInnerIndex(x)]));
  });
  if (found.candidates.length === 0) return found.depth;
  self.hasDeferredRequires = true;
  const names = new Names(
    newSymbol(self, Kind.Unbound, letters("$Bun_defer")),
    newSymbol(self, Kind.Unbound, letters("$Bun_lazy")),
    newSymbol(self, Kind.Other, letters("$Bun_it")),
  );
  // Backwards, so that the indices of the other declarations of a statement hold.
  const foundCandidates = found.candidates.all();
  for (let i = foundCandidates.length - 1; i >= 0; i--) {
    const candidate = foundCandidates[i];
    rewrite(self, candidate, names);
    const handedOn = found.isHandedOn;
    const isForProperty =
      candidate.place.kind !== PlaceKind.Declaration || candidate.bindings.all().some(x => handedOn.room[refInnerIndex(x)]);
    for (const it of candidate.reads.all()) {
      if (!isForProperty) continue;
      handedOn.room[refInnerIndex(it)] = true;
    }
    const kind = isForProperty ? ch("p") : ch("f");
    const record = candidate.record;
    if (record !== null) self.whileLoading.deferred.push([record, kind]);
  }
  sortPart(self.whileLoading.deferred.room, 0, self.whileLoading.deferred.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  return found.depth;
}

/** `isBody`: each of the statements runs, in turn. */
function findCandidates<TS extends boolean>(
  self: P<TS, false>,
  stmts: Lasting<Stmt[]>,
  isBody: boolean,
  depth: u32,
  found: Pinned<Found>,
): void {
  if (!isSafeToRecurse(self.stackCheck)) return;
  for (const stmt of stmts) {
    const data = stmt.data;
    switch (data.kind) {
      case AstStmtDataKind.SLocal: {
        const local = data.value;
        if (isBody && !storeRefAsPtr<Pinned<Local>>(local)!.isExport && !kindIsUsing(storeRefAsPtr<Pinned<Local>>(local)!.kind)) {
          const end = storeRefAsPtr<Pinned<Local>>(local)!.decls.length;
          for (let decl = 0; decl < end; decl++) {
            const candidate = pCandidate(self, local, decl, found);
            if (candidate !== null) {
              found.candidates.push(candidate);
            } else {
              const value = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)[decl].value;
              if (value !== null) findProperties(self, value, null, found);
            }
          }
          continue;
        }
        break;
      }
      case AstStmtDataKind.SBlock: {
        const block = data.value;
        findCandidates(self, storeRefAsPtr<Pinned<Block>>(block)!.stmts, false, depth, found);
        continue;
      }
      case AstStmtDataKind.SIf: {
        const it = data.value;
        findCandidates(self, [storeRefAsPtr<Pinned<If>>(it)!.yes], false, depth, found);
        const if_ = storeRefAsPtr<Pinned<If>>(it)!;
        const no = if_.no;
        findCandidates(self, no !== null ? [no] : [], false, depth, found);
        continue;
      }
      case AstStmtDataKind.SExpr: {
        const statement = data.value;
        const into = pinned(Initializer.default());
        if (found.hasReactCompiler && isMereValue(self, storeRefAsPtr<Pinned<SExpr>>(statement)!.value, found, into) && into.makesValue) {
          found.unusedValues.push([statement, into.reads]);
          continue;
        }
        if (isBody) findProperties(self, storeRefAsPtr<Pinned<SExpr>>(statement)!.value, statement, found);
        const module = moduleExportedFrom(self, storeRefAsPtr<Pinned<SExpr>>(statement)!.value);
        if (module !== null) found.isHandedOn.room[refInnerIndex(module)] = true;
        const data2 = storeRefAsPtr<Pinned<SExpr>>(statement)!.value.data;
        const value =
          data2.kind === AstExprDataKind.EUnary
            ? storeRefAsPtr<Pinned<Unary>>(data2.value)!.value
            : storeRefAsPtr<Pinned<SExpr>>(statement)!.value;
        const data3 = value.data;
        if (data3.kind === AstExprDataKind.ECall) {
          const call = data3.value;
          const functionCalled = functionCalledInPlace(storeRefAsPtr<Pinned<Call>>(call)!);
          if (functionCalled !== null) {
            const body = functionCalled[1];
            if (body.length > found.longestBody) {
              found.longestBody = body.length;
              found.depth = (depth + 1) >>> 0;
            }
            findCandidates(self, body, true, (depth + 1) >>> 0, found);
          }
        }
        continue;
      }
    }
  }
}

/** `statement`: the one that is nothing but `value` */
function findProperties<TS extends boolean>(self: P<TS, false>, value: Expr, statement: Pinned<SExpr> | null, found: Pinned<Found>): void {
  if (!isSafeToRecurse(self.stackCheck)) return;
  const data = value.data;
  if (data.kind === AstExprDataKind.EBinary) {
    const it = data.value;
    if (storeRefAsPtr<Pinned<Binary>>(it)!.op === Code.BinAssign) {
      const data = storeRefAsPtr<Pinned<Binary>>(it)!.left.data;
      if (data.kind === AstExprDataKind.EDot && statement !== null) {
        if (isExports(self, storeRefAsPtr<Pinned<Dot>>(data.value)!.target)) {
          const place: Place = { kind: PlaceKind.Export, first: it, second: statement };
          const value = storeRefAsPtr<Pinned<Binary>>(it)!.right;
          const initializer = pinned(Initializer.default());
          if (originOfChain(self, value, found, initializer) !== Origin.Module) {
            findProperties(self, value, null, found);
          } else {
            found.candidates.push(
              new Candidate(
                place,
                initializer.record,
                initializer.record !== null || initializer.loadsBundledModule,
                /* bindings */ new Vec<u64>(),
                initializer.reads.moved(),
                /* isDeferred */ false,
              ),
            );
          }
          return;
        }
      }
      findProperties(self, storeRefAsPtr<Pinned<Binary>>(it)!.right, null, found);
      return;
    }
  }
  if (data.kind === AstExprDataKind.EObject) {
    const object = data.value;
    const keys = pinned(roomy<Pinned<Buf>>(storeRefAsPtr<EObject>(object)!.properties.length));
    for (const it of vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(object)!.properties)) {
      const key = it.key;
      const data = key !== null ? key.data : null;
      if (
        data !== null &&
        data.kind === AstExprDataKind.EString &&
        storeRefAsPtr<Pinned<EString>>(data.value)!.isUtf8() &&
        (it.flags & (1 << AstProperty.IsComputed)) === 0
      ) {
        const key = data.value;
        keys.push(Buf.of(storeRefAsPtr<Pinned<EString>>(key)!.slice8()));
      } else {
        // It could replace another property.
        return;
      }
    }
    keys.push(Buf.ofText("__proto__"));
    sortPart(keys.room, 0, keys.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    const bufs = keys.all();
    const keysBufs = keys.all();
    const count = Math.min(bufs.length, keysBufs.length - 1);
    if (anyFrom(0, count, i => isSame(bufs[i].bytes(), keysBufs[1 + i].bytes()))) return;
    const all = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(object)!.properties);
    for (let at = 0; at < all.length; at++) {
      const it = all[at];
      const { kind: x, value } = it;
      if (x === PropertyKind.Normal && value !== null) {
        const place: Place = { kind: PlaceKind.Property, first: object, second: at };
        const initializer = pinned(Initializer.default());
        if (originOfChain(self, value, found, initializer) !== Origin.Module) {
          findProperties(self, value, null, found);
        } else {
          found.candidates.push(
            new Candidate(
              place,
              initializer.record,
              initializer.record !== null || initializer.loadsBundledModule,
              /* bindings */ new Vec<u64>(),
              initializer.reads.moved(),
              /* isDeferred */ false,
            ),
          );
        }
      }
    }
  }
}

/** `Object.defineProperty(exports, "name", { get: function () { return module.name; } })` */
function moduleExportedFrom<TS extends boolean>(self: P<TS, false>, value: Expr): AstRef | null {
  const data = value.data;
  if (data.kind !== AstExprDataKind.ECall) return null;
  const call = data.value;
  const exprs = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(call)!.args);
  if (exprs.length !== 3) return null;
  const object = exprs[0];
  const descriptor = exprs[2];
  const exports = isExports(self, object);
  const descriptorData = descriptor.data;
  if (!(exports && descriptorData.kind === AstExprDataKind.EObject)) return null;
  const descriptorDataDescriptor = descriptorData.value;
  const all = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(descriptorDataDescriptor)!.properties);
  let found: u64 | null = null;
  for (const item of all) {
    const expr = item.value;
    if (expr === null) continue;
    const f = (it: Expr): AstRef | null => {
      const data = it.data;
      if (data.kind !== AstExprDataKind.EFunction) return null;
      const getter = data.value;
      const stmts = storeRefAsPtr<Pinned<EFunction>>(getter)!.func.body.stmts;
      if (stmts.length === 0) return null;
      const stmtsData = stmts[0].data;
      if (stmtsData.kind !== AstStmtDataKind.SReturn) return null;
      const returned = stmtsData.value;
      const expr = storeRefAsPtr<Pinned<Return>>(returned)!.value;
      if (expr === null) return null;
      const exprData = expr.data;
      if (exprData.kind !== AstExprDataKind.EDot) return null;
      const member = exprData.value;
      const data2 = storeRefAsPtr<Pinned<Dot>>(member)!.target.data;
      if (data2.kind === AstExprDataKind.EIdentifier) return data2.value;
      return null;
    };
    const ref = f(expr);
    if (ref !== null) {
      found = ref;
      break;
    }
  }
  return found;
}

function isExports<TS extends boolean>(self: P<TS, false>, value: Expr): boolean {
  const data = value.data;
  if (data.kind === AstExprDataKind.EIdentifier) return refEq(data.value, self.exportsRef);
  if (data.kind === AstExprDataKind.EDot) {
    const it = data.value;
    if (!isText(storeRefAsPtr<Pinned<Dot>>(it)!.name, "exports")) return false;
    const data2 = storeRefAsPtr<Pinned<Dot>>(it)!.target.data;
    return data2.kind === AstExprDataKind.EIdentifier && refEq(data2.value, self.moduleRef);
  }
  return false;
}

function pCandidate<TS extends boolean>(
  self: P<TS, false>,
  local: Pinned<Local>,
  decl: usize,
  found: Pinned<Found>,
): Pinned<Candidate> | null {
  const all = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls);
  if (decl >= all.length) return null;
  const item = all[decl];
  const { binding, value } = item;
  const initializer = pinned(Initializer.default());
  if (value === null) return null;
  const origin = originOf(self, value, found, initializer);
  if (origin === null) return null;
  const bindings = pinned(new Vec<u64>());
  const data = binding.data;
  if (data.kind === BKind.BIdentifier) {
    bindings.push(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref);
  } else if (data.kind === BKind.BObject) {
    const object = data.value;
    for (const property of storeRefAsPtr<Pinned<BObject>>(object)!.properties) {
      const data = property.key.data;
      const propertyData = property.value.data;
      if (!(data.kind === AstExprDataKind.EString && propertyData.kind === BKind.BIdentifier)) return null;
      const key = data.value;
      const id = propertyData.value;
      if (
        property.defaultValue !== null ||
        !storeRefAsPtr<Pinned<EString>>(key)!.isUtf8() ||
        (property.flags & (1 << AstProperty.IsComputed)) !== 0 ||
        (property.flags & (1 << AstProperty.IsSpread)) !== 0
      )
        return null;
      bindings.push(storeRefAsPtr<Pinned<Identifier>>(id)!.ref);
    }
  } else {
    return null;
  }
  const ofWrapper = self.exportsRef;
  const ofWrapper2 = self.requireRef;
  const ofWrapper3 = self.moduleRef;
  const ofWrapper4 = self.filenameRef;
  const ofWrapper5 = self.dirnameRef;
  let holds = bindings.length === 0;
  if (!holds) {
    holds = !bindings.all().every(x => {
      const symbol = self.symbols.room[refInnerIndex(x)];
      const kind = symbol.kind;
      return (
        (kind === Kind.Hoisted || kind === Kind.Constant || kind === Kind.Other) &&
        !symbol.hasLink() &&
        !symbol.hasBeenAssignedTo() &&
        !found.isDeclaredAgain.room[refInnerIndex(x)] &&
        !(refEq(x, ofWrapper) || refEq(x, ofWrapper2) || refEq(x, ofWrapper3) || refEq(x, ofWrapper4) || refEq(x, ofWrapper5))
      );
    });
  }
  if (holds) return null;
  for (const it of bindings.all()) found.origins.room[refInnerIndex(it)] = origin;
  return new Candidate(
    { kind: PlaceKind.Declaration, first: local, second: decl },
    initializer.record,
    initializer.record !== null || initializer.loadsBundledModule,
    bindings.moved(),
    initializer.reads.moved(),
    /* isDeferred */ false,
  );
}

/** `null` unless all that evaluating `value` does is to load a module. */
function originOf<TS extends boolean>(self: P<TS, false>, value: Expr, found: Pinned<Found>, into: Pinned<Initializer>): Origin | null {
  const data = value.data;
  if (data.kind === AstExprDataKind.EIdentifier || data.kind === AstExprDataKind.EDot) {
    // `const before = module.method` may precede `module.method = ..`.
    const origin = originOfChain(self, value, found, into);
    if (origin === null) return null;
    const loads = into.record !== null || into.loadsBundledModule;
    return loads || origin === Origin.MakerOfValues ? origin : null;
  }
  if (data.kind === AstExprDataKind.EObject) return isMereValue(self, value, found, into) && into.makesValue ? Origin.Unknown : null;
  return originOfChain(self, value, found, into);
}

function originOfChain<TS extends boolean>(
  self: P<TS, false>,
  value: Expr,
  found: Pinned<Found>,
  into: Pinned<Initializer>,
): Origin | null {
  if (!isSafeToRecurse(self.stackCheck)) return null;
  const data = value.data;
  switch (data.kind) {
    case AstExprDataKind.ERequireString: {
      const it = data.value;
      if (into.record === null) {
        into.record = it.importRecordIndex;
        const record = importRecordListItems(self.importRecords)[it.importRecordIndex];
        return onlyMakesValues(record.path.text) ? Origin.MakerOfValues : Origin.Module;
      }
      break;
    }
    case AstExprDataKind.EIdentifier: {
      const astRef = data.value;
      const at = refInnerIndex(astRef);
      if (at >= found.origins.length) return null;
      const origin = found.origins.room[at];
      into.reads.push(astRef);
      // `(0, module.default)`
      return origin !== Origin.Unknown ? origin : null;
    }
    case AstExprDataKind.EDot: {
      const it = data.value;
      if (storeRefAsPtr<Pinned<Dot>>(it)!.optionalChain === null)
        return originOfChain(self, storeRefAsPtr<Pinned<Dot>>(it)!.target, found, into);
      break;
    }
    case AstExprDataKind.EBinary: {
      const it = data.value;
      const holds =
        storeRefAsPtr<Pinned<Binary>>(it)!.op === Code.BinComma &&
        storeRefAsPtr<Pinned<Binary>>(it)!.left.data.kind === AstExprDataKind.ENumber;
      if (holds) return originOfChain(self, storeRefAsPtr<Pinned<Binary>>(it)!.right, found, into);
      break;
    }
    case AstExprDataKind.ECall: {
      if (isRequireOfBundledModule(storeRefAsPtr<Pinned<Call>>(data.value)!, found)) {
        into.loadsBundledModule = true;
        return Origin.Module;
      }
      const it = data.value;
      if (storeRefAsPtr<Pinned<Call>>(it)!.optionalChain === null) {
        if (isCallOfInteropHelper(self, storeRefAsPtr<Pinned<Call>>(it)!)) {
          const all = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(it)!.args);
          if (all.length === 0) return null;
          const first = all[0];
          const rest = subarray(all, 1);
          const data = first.data;
          let isWhole: boolean;
          switch (data.kind) {
            case AstExprDataKind.ECall:
              isWhole = isRequireOfBundledModule(storeRefAsPtr<Pinned<Call>>(data.value)!, found);
              break;
            case AstExprDataKind.ERequireString:
            case AstExprDataKind.EIdentifier:
              isWhole = true;
              break;
            case AstExprDataKind.EDot: {
              const it = data.value;
              isWhole =
                isText(storeRefAsPtr<Pinned<Dot>>(it)!.name, "default") &&
                storeRefAsPtr<Pinned<Dot>>(it)!.target.data.kind === AstExprDataKind.EIdentifier;
              break;
            }
            default:
              isWhole = false;
          }
          const origin =
            isWhole &&
            rest.every(x => {
              const data = x.data;
              return data.kind === AstExprDataKind.ENumber || data.kind === AstExprDataKind.EBoolean;
            })
              ? originOfChain(self, first, found, into)
              : undefined;
          if (origin === undefined) return null;
          return origin;
        }
        const data = storeRefAsPtr<Pinned<Call>>(it)!.target.data;
        if (data.kind === AstExprDataKind.EDot && hasEffect(storeRefAsPtr<Pinned<Dot>>(data.value)!.name)) return null;
        const origin = originOfChain(self, storeRefAsPtr<Pinned<Call>>(it)!.target, found, into);
        if (origin === null) return null;
        into.makesValue = true;
        const holds =
          origin === Origin.MakerOfValues &&
          vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(it)!.args).every(x => isMereValue(self, x, found, into));
        return holds ? origin : null;
      }
      break;
    }
  }
  return null;
}

function loadersOfBundledModules<TS extends boolean>(self: P<TS, false>): Vec<boolean> {
  const isByEsbuild = self.symbols.all().some(x => {
    const it = x.originalName;
    return isText(it, "__commonJS") || isText(it, "__commonJSMin");
  });
  const symbols = self.symbols.all();
  const byRollup = pinned(new Vec<Bytes>());
  for (const symbol2 of symbols) {
    const rest = stripPrefix(symbol2.originalName, "hasRequired");
    if (rest === null) continue;
    byRollup.push(rest);
  }
  sortPart(byRollup.room, 0, byRollup.length, (x, y) => orderOfBytes(x, y));
  const symbols2 = self.symbols.all();
  const vec = pinned(new Vec<boolean>());
  vec.reserve(symbols2.length);
  for (const item of symbols2) {
    const name = stripPrefix(item.originalName, "require");
    vec.push(
      item.kind !== Kind.Unbound &&
        ((name !== null && name.length >= 1 && name[0] === ch("_") && isByEsbuild) ||
          (name !== null && !(searchBy(byRollup.all(), x => orderOfBytes(x, name)) instanceof ThrownUsize))),
    );
  }
  return vec.moved();
}

function isCallOfInteropHelper<TS extends boolean>(self: P<TS, false>, call: Pinned<Call>): boolean {
  const data = call.target.data;
  if (data.kind === AstExprDataKind.EIdentifier) {
    const astRef = data.value;
    return isInteropHelper(self.symbols.room[refInnerIndex(astRef)].originalName);
  }
  if (data.kind === AstExprDataKind.EDot) {
    const dot = data.value;
    // `tslib.__importDefault`, `_interop_require_default._`
    const data2 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
    if (data2.kind === AstExprDataKind.EIdentifier) {
      const astRef = data2.value;
      return (
        isInteropHelper(storeRefAsPtr<Pinned<Dot>>(dot)!.name) ||
        (isText(storeRefAsPtr<Pinned<Dot>>(dot)!.name, "_") && isInteropHelper(self.symbols.room[refInnerIndex(astRef)].originalName))
      );
    }
    return false;
  }
  return false;
}

function isMereValue<TS extends boolean>(self: P<TS, false>, value: Expr, found: Pinned<Found>, into: Pinned<Initializer>): boolean {
  if (!isSafeToRecurse(self.stackCheck)) return false;
  const data = value.data;
  switch (data.kind) {
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.EString:
    case AstExprDataKind.ERegExp:
    case AstExprDataKind.EArrow:
    case AstExprDataKind.EFunction:
      return true;
    case AstExprDataKind.EIdentifier: {
      const astRef = data.value;
      into.reads.push(astRef);
      const symbol = self.symbols.room[refInnerIndex(astRef)];
      const varies = symbol.hasBeenAssignedTo() || found.isDeclaredAgain.room[refInnerIndex(astRef)];
      // What is in an array or an object can change.
      const kind = symbol.kind;
      const hasNoContents =
        kind === Kind.HoistedFunction || kind === Kind.Class || found.origins.room[refInnerIndex(astRef)] === Origin.MakerOfValues;
      return symbol.kind !== Kind.Arguments && (found.hasReactCompiler || (!varies && hasNoContents));
    }
    case AstExprDataKind.EDot: {
      const it = data.value;
      return found.hasReactCompiler && isMereValue(self, storeRefAsPtr<Pinned<Dot>>(it)!.target, found, into);
    }
    case AstExprDataKind.EUnary:
      if (storeRefAsPtr<Pinned<Unary>>(data.value)!.value.data.kind === AstExprDataKind.ENumber) return true;
      return false;
    case AstExprDataKind.ENew: {
      const it = data.value;
      const data2 = storeRefAsPtr<Pinned<New>>(it)!.target.data;
      if (data2.kind !== AstExprDataKind.EIdentifier) return false;
      const class_ = data2.value;
      const class2 = self.symbols.room[refInnerIndex(class_)];
      const holds =
        class2.kind === Kind.Unbound &&
        holdsFor(class2.originalName, originalName => isText(originalName, "Map") || isText(originalName, "Set"));
      return holds && vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<New>>(it)!.args).every(x => isMereValue(self, x, found, into));
    }
    case AstExprDataKind.EArray:
      return vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items).every(x => isMereValue(self, x, found, into));
    case AstExprDataKind.EObject: {
      const all = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(data.value)!.properties);
      const allFound = all.every(
        item =>
          item.kind === PropertyKind.Normal &&
          (item.flags & (1 << AstProperty.IsComputed)) === 0 &&
          item.value !== null &&
          isMereValue(self, item.value, found, into),
      );
      return allFound;
    }
    case AstExprDataKind.ECall: {
      const before = into.record;
      return originOfChain(self, value, found, into) === Origin.MakerOfValues && into.record === before;
    }
    default:
      return false;
  }
}

function pCall<TS extends boolean>(self: P<TS, false>, function_: AstRef, args: Lasting<Expr[]>, loc: Loc): Expr {
  const target = Expr.initIdentifier(function_, loc);
  const args2 = pinned(vecFromSlice(args));
  const call = pinned(
    new Call(
      target,
      args2.moved(),
      /* optionalChain */ null,
      CallKind.AsPrinted,
      /* closeParenLoc */ LOC_EMPTY,
      /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
      /* wasJsxElement */ false,
    ),
  );
  return newExpr(self, call, loc, ownIntoDataStore);
}

/** `member`: of `value`, in which the module is `names.it` */
function deferred<TS extends boolean>(self: P<TS, false>, record: u32 | null, value: Expr, member: Expr | null, names: Names): Expr {
  const loc = value.loc;
  let args: Pinned<Vec<Expr>>;
  if (record !== null) {
    const text = importRecordListItems(self.importRecords)[record].path.text;
    const specifier = newExpr(self, pinned(EString.init(text)), loc, ownIntoDataStore);
    args = vecOf([valueForRequire(self, loc), specifier]);
  } else {
    args = vecOf(filled(2, newExpr(self, new Undefined(), loc, ownIntoDataStore)));
  }
  let picked: Expr;
  if (member !== null) {
    const member2 = pinned(new Index(/* index */ member, /* target */ value, /* optionalChain */ null, /* isImportPropertyUse */ false));
    picked = newExpr(self, member2, loc, ownIntoDataStore);
  } else {
    picked = value;
  }
  const data = picked.data;
  if (!(data.kind === AstExprDataKind.EIdentifier && refEq(data.value, names.it))) {
    const body = pS(self, pinned(new Return(picked)), loc);
    args.push(arrow(names.it, body));
  }
  const all: Lasting<Expr[]> = member !== null ? [member] : [];
  const keys = pinned(vecOf(all));
  let object = value;
  for (;;) {
    const data = object.data;
    if (data.kind !== AstExprDataKind.EDot) break;
    const it = data.value;
    keys.push(newExpr(self, pinned(EString.init(storeRefAsPtr<Pinned<Dot>>(it)!.name)), loc, ownIntoDataStore));
    object = storeRefAsPtr<Pinned<Dot>>(it)!.target;
  }
  reversePart(keys.room, 0, keys.length);
  const objectData = object.data;
  if (keys.length !== 0) {
    if (objectData.kind === AstExprDataKind.EIdentifier && refEq(objectData.value, names.it)) {
      const keys2 = new EArray(
        /* items */ vecFromSlice(keys.all()).moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBracketLoc */ LOC_EMPTY,
      );
      args.push(newExpr(self, keys2, loc, ownIntoDataStore));
    } else {
      args.push(newExpr(self, true, loc, booleanIntoDataStore));
    }
  }
  return pCall(self, names.defer, args.all(), loc);
}

function rewrite<TS extends boolean>(self: P<TS, false>, candidate: Pinned<Candidate>, names: Names): void {
  const { record, place: x } = candidate;
  switch (x.kind) {
    case PlaceKind.Declaration: {
      const local = x.first;
      const at = x.second;
      const x2 = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)[at];
      const { binding, value } = x2;
      if (value === null) return;
      const ref: Gc<Ref<Expr>> = new Ref<Expr>(value);
      if (record !== null) {
        const with_ = Expr.initIdentifier(names.it, ref.value.loc);
        replaceRequire(new ToRef<Expr>(ref), with_);
      }
      const expr: Expr | null = ref.value;
      if (expr === null) return;
      const data = binding.data;
      let decls: Pinned<Vec<Pinned<Decl>>>;
      if (data.kind === BKind.BObject) {
        const object = data.value;
        const all = storeRefAsPtr<Pinned<BObject>>(object)!.properties;
        const vec = pinned(new Vec<Pinned<Decl>>());
        vec.reserve(all.length);
        for (const item of all) vec.push(new Decl(item.value, deferred(self, record, expr, item.key, names)));
        decls = vec;
      } else {
        decls = vecOf<Pinned<Decl>>([new Decl(binding, deferred(self, record, expr, null, names))]);
      }
      const list = storeRefAsPtr<Pinned<Local>>(local)!.decls;
      const all = decls.all();
      const vec = pinned(new Vec<Pinned<Decl>>());
      vec.reserve(all.length);
      for (const item of all) vec.push(item.copy());
      list.splice(at, at + 1, vec);
      for (const binding of candidate.bindings.all()) self.symbols.room[refInnerIndex(binding)].setIsDeferredRequire(true);
      return;
    }
    case PlaceKind.Property: {
      const object = x.first;
      const at = x.second;
      const property = vecSliceMut(storeRefAsPtr<EObject>(object)!.properties)[at];
      const expr = property.value;
      let expr2: Expr | null;
      if (expr !== null) {
        const value: Gc<Ref<Expr>> = new Ref<Expr>(expr);
        if (record !== null) {
          const with_ = Expr.initIdentifier(names.it, value.value.loc);
          replaceRequire(new ToRef<Expr>(value), with_);
        }
        expr2 = value.value;
      } else {
        expr2 = null;
      }
      const expr3 = expr2 !== null ? deferred(self, record, expr2, null, names) : null;
      property.value = expr3;
      property.flags = (property.flags | (1 << AstProperty.IsDeferredRequire)) & 255;
      return;
    }
    case PlaceKind.Export: {
      const assignment = x.first;
      const statement = x.second;
      const data = storeRefAsPtr<Pinned<Binary>>(assignment)!.left.data;
      if (data.kind !== AstExprDataKind.EDot) return;
      const left = data.value;
      const loc = storeRefAsPtr<Pinned<Binary>>(assignment)!.left.loc;
      const value: Gc<Ref<Expr>> = new Ref<Expr>(storeRefAsPtr<Pinned<Binary>>(assignment)!.right);
      if (record !== null) {
        const with_ = Expr.initIdentifier(names.it, value.value.loc);
        replaceRequire(new ToRef<Expr>(value), with_);
      }
      const right = deferred(self, record, value.value, null, names);
      const key = newExpr(self, pinned(EString.init(storeRefAsPtr<Pinned<Dot>>(left)!.name)), loc, ownIntoDataStore);
      const isStrict = newExpr<TS, false, boolean>(
        self,
        moduleScope(self).strictMode !== StrictModeKind.SloppyMode,
        loc,
        booleanIntoDataStore,
      );
      const target = newExpr(
        self,
        pinned(
          new Dot(
            /* target */ Expr.initIdentifier(names.lazy, loc),
            /* name */ letters("set"),
            loc,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      const args = pinned(vecFromSlice([storeRefAsPtr<Pinned<Dot>>(left)!.target, key, right, isStrict]));
      const set = pinned(
        new Call(
          target,
          args.moved(),
          /* optionalChain */ null,
          CallKind.AsPrinted,
          /* closeParenLoc */ LOC_EMPTY,
          /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* wasJsxElement */ false,
        ),
      );
      const next = newExpr(self, set, loc, ownIntoDataStore);
      storeRefAsPtr<Pinned<SExpr>>(statement)!.value = next;
      return;
    }
  }
}

/** See `LOADS` */
export function commentOnLoads<TS extends boolean>(self: P<TS, false>, depth: u32): Stmt {
  const text = pinned(Buf.of(LOADS));
  text.push(ch("0") + Math.min(depth, 9));
  const records = importRecordListItems(self.importRecords);
  const { requires, deferred } = self.whileLoading;
  const all = requires.all();
  for (const record of records) {
    if (!(record.kind === ImportKind.Stmt && (record.flags & FLAGS_IS_UNUSED) === 0)) continue;
    const kind = ch("i");
    const specifier = record.path.text;
    if (isAllAscii(specifier) && indexOfAny(specifier, letters("\t\r\n")) === null) {
      text.add(twoBytes(9, kind));
      text.add(specifier);
    }
  }
  for (const item of all) {
    const at = searchBy(deferred.all(), x => {
      return orderOf(x[0], item);
    });
    const kind = !(at instanceof ThrownUsize) ? deferred.room[at][1] : ch("r");
    const record = records[item];
    const specifier = record.path.text;
    if (isAllAscii(specifier) && indexOfAny(specifier, letters("\t\r\n")) === null) {
      text.add(twoBytes(9, kind));
      text.add(specifier);
    }
  }
  const text2 = allocSliceCopy2(text.bytes());
  return pS(self, new Comment(text2), LOC_EMPTY);
}

function isRequireOfBundledModule(call: Pinned<Call>, found: Pinned<Found>): boolean {
  const data = call.target.data;
  if (data.kind === AstExprDataKind.EIdentifier) {
    const astRef = data.value;
    if (call.args.length === 0 && found.loadsBundledModule.room[refInnerIndex(astRef)]) return true;
  }
  return false;
}

/** `value` is one that `originOfChain` has accepted. */
function replaceRequire(value: Aim<Expr>, with_: Expr): void {
  let at = value;
  for (;;) {
    const to = at;
    const data = aimed<Expr>(to).data;
    switch (data.kind) {
      case AstExprDataKind.EDot: {
        const dot = storeRefAsPtr<Pinned<Dot>>(getValueOfData_10(aimed<Expr>(to).data))!;
        at = new ToTargetOfDot(dot);
        break;
      }
      case AstExprDataKind.EBinary: {
        const binary = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(aimed<Expr>(to).data))!;
        at = new ToRightOfBinary(binary);
        break;
      }
      case AstExprDataKind.ECall: {
        const it = storeRefAsPtr<Pinned<Call>>(getValueOfData_3(aimed<Expr>(to).data))!;
        const all = vecSliceMut(it.args);
        if (all.length > 0 && all[0].data.kind === AstExprDataKind.ERequireString) at = oneOf<Expr>(all, 0);
        else at = new ToTargetOfCall(it);
        break;
      }
      default:
        aim<Expr>(to, aimed<Expr>(to).withData(with_.data));
        return;
    }
  }
}

function arrow(parameter: AstRef, body: Stmt): Expr {
  const loc = body.loc;
  const binding = Binding.alloc(pinned(new Identifier(parameter)), loc);
  const args = allocSliceFillIter2<Pinned<Arg>>([
    new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
  ]);
  const body2 = new FnBody(loc, allocSliceCopy([body]));
  return Expr.init(
    pinned(
      new Arrow(args, body2, /* isAsync */ false, /* hasRestArg */ false, /* preferExpr */ true, /* hasReactHooksSuppression */ false),
    ),
    loc,
    ownIntoDataStore,
  );
}
