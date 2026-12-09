"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, kept } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import { i32IntoIndexInt } from "../ast/base.ts";
import { CallUnwrap, type EArray, type EObject, EString, Undefined, identifierInit, identifierWithCanBeRemovedIfUnused } from "../ast/e.ts";
import { type Data, DataKind, type Expr, dataTag, tagIsPrimitiveLiteral } from "../ast/expr.ts";
import { LOC_EMPTY, type Log, REF_NONE, Source, locDefault } from "../ast/index.ts";
import { keyword } from "../ast/lexer-tables.ts";
import { storeRefAsPtr, storeRefFromBump } from "../ast/nodes.ts";
import { isIdentifier } from "../bun-core/string/identifier.ts";
import { immutableStartsWith, split } from "../bun-core/string/immutable.ts";
import { ThrownBundlerErrorError, errorFromParsersErrorError } from "./error.ts";
import { type StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { OfBytes3 } from "../common/manuals.ts";
import {
  DOT_ENV_BEHAVIOR_Disable,
  DOT_ENV_BEHAVIOR_LoadAllWithoutInlining,
  DOT_ENV_BEHAVIOR_Prefix,
  type DotEnvBehavior,
  type HashTableValue,
  type Loader,
} from "../dotenv/env-loader.ts";
import { Define, DefineData, Options, newFlags } from "../js-parser/index.ts";
import { CowKind } from "../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { cloneOutOfStore, parseEnvJson } from "../parsers/json.ts";
import { Path } from "../paths/index.ts";

function definesPath(): Path {
  "use inline";
  const p = pinned(Path.init(letters("defines.json")));
  p.namespace = letters("internal");
  return p.copy();
}

function envStringStorePut(store: Pinned<StringArrayHashMap<Pinned<DefineData>>>, key: Bytes, value: Bytes): void {
  // The `E.String` slab must NOT live in the thread-local
  // `Expr.Data.Store` — `configureDefines` resets that store on return, so
  // the env-define payloads must outlive it. Allocate from `bump` (the
  // transpiler arena) so the slab is bulk-freed with the `Define` table
  // instead of leaking a `Box` per env var. Copy the value because
  // `Bun__setEnvValue` frees the env-map entry it points into.
  const value2 = allocSliceCopy2(value);
  const value3: Data = {
    kind: DataKind.EString,
    value: storeRefFromBump<Pinned<EString>>(alloc<Pinned<EString>>(EString.init(value2))),
  };
  const data = pinned(
    DefineData.init(
      new Options(
        /* originalName */ null,
        value3,
        /* valueless */ false,
        /* canBeRemovedIfUnused */ true,
        CallUnwrap.IfUnused,
        /* methodCallMustBeReplacedWithUndefined */ false,
      ),
    ),
  );
  pinned(store.getOrPutValue(key, data));
}

/**
 * Copies `process.env.*` entries from the dotenv loader into `toString`
 * according to `behavior` (all of them, or only those starting with `prefix`).
 */
export function copyEnvForDefine(
  env: Pinned<Loader>,
  toString: Pinned<StringArrayHashMap<Pinned<DefineData>>>,
  behavior: DotEnvBehavior,
  prefix: Bytes,
): void {
  if (behavior === DOT_ENV_BEHAVIOR_Disable || behavior === DOT_ENV_BEHAVIOR_LoadAllWithoutInlining) return;
  if (behavior === DOT_ENV_BEHAVIOR_Prefix) {
  }
  const keyBuf = pinned(new Buf());
  const keys = env.map.map.inner.getKeys();
  const values = env.map.map.inner.getValues<Pinned<HashTableValue>, Vec<Pinned<HashTableValue>>, Pinned<HashTableValue>>();
  const count = Math.min(keys.length, values.length);
  for (let i = 0; i < count; i++) {
    const k = keys[i];
    const v = values[i];
    if (k.length === 0) continue;
    if (behavior === DOT_ENV_BEHAVIOR_Prefix && !immutableStartsWith(k, prefix)) continue;
    keyBuf.length = 0;
    keyBuf.add(PROCESS_ENV);
    keyBuf.add(k);
    envStringStorePut(toString, keyBuf.bytes(), v.value);
  }
}

const PROCESS_ENV: Bytes = bytesOf("process.env.");

export function defineInit(
  userDefines: Pinned<StringHashMap<Pinned<DefineData>, Vec<Pinned<DefineData>>, typeof OfBytes3>> | null,
  stringDefines: Pinned<StringArrayHashMap<Pinned<DefineData>>> | null,
  dropDebugger: boolean,
  omitUnusedGlobalCalls: boolean,
): Define {
  // Step 1. Load the globals into the hash tables
  const define = Define.withPureGlobals(dropDebugger, omitUnusedGlobalCalls);
  // Step 3. Load user data into hash tables
  // At this stage, user data has already been validated.
  if (userDefines !== null) {
    const iterator = pinned(userDefines.inner.iter());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const key = next[0];
      const value = next[1];
      define.insert(key, value.clone());
    }
  }
  // Step 4. Load environment data into hash tables.
  // These are only strings. We do not parse them as JSON.
  if (stringDefines !== null) {
    const all = stringDefines.inner.getKeys();
    const values = stringDefines.inner.getValues<Pinned<DefineData>, Vec<Pinned<DefineData>>, Pinned<DefineData>>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      define.insert(key, values[i].clone());
    }
  }
  return define.moved();
}

/**
 * Pre-built `ExprData` for the literal define *values* Bun auto-injects on
 * every transpiler init: `"development"` / `"production"` / `"test"` (the
 * `process.env.NODE_ENV` & `process.env.BUN_ENV` defaults) and `true` /
 * `false` (the `process.browser` default). The `E.EString` payloads live in
 * process-lifetime `static`s — producing one is allocation-free and never
 * touches the thread-local AST store `json_parser::parseEnvJson` writes into.
 * Returns `null` for everything else (user `--define` values, env-file
 * `NODE_ENV` overrides like `staging`, JSON object/array literals, …), which
 * falls through to the general `parseEnvJson` path in `DefineData.parse`.
 */
function constDefaultDefineValue(valueStr: Bytes): Data | null {
  if (isText(valueStr, '"development"')) return { kind: DataKind.EString, value: DEVELOPMENT };
  if (isText(valueStr, '"production"')) return { kind: DataKind.EString, value: PRODUCTION };
  if (isText(valueStr, '"test"')) return { kind: DataKind.EString, value: TEST };
  if (isText(valueStr, "true")) return { kind: DataKind.EBoolean, value: true };
  if (isText(valueStr, "false")) return { kind: DataKind.EBoolean, value: false };
  return null;
}

const DEVELOPMENT: Pinned<EString> = EString.fromStatic(letters("development"));

const PRODUCTION: Pinned<EString> = EString.fromStatic(letters("production"));

const TEST: Pinned<EString> = EString.fromStatic(letters("test"));

/** The positions are in the text of the define, and the printer takes them for ones in the file. */
function clearLocs(expr: Expr): Expr {
  expr = expr.withLoc(LOC_EMPTY);
  const data = expr.data;
  if (data.kind === DataKind.EObject) {
    const object = data.value;
    storeRefAsPtr<EObject>(object)!.closeBraceLoc = LOC_EMPTY;
    for (const property of storeRefAsPtr<EObject>(object)!.properties.all()) {
      if (property.key !== null) {
        const ref = new Ref<Expr>(property.key);
        ref.value = clearLocs(ref.value);
        property.key = ref.value;
      }
      if (property.value !== null) {
        const ref = new Ref<Expr>(property.value);
        ref.value = clearLocs(ref.value);
        property.value = ref.value;
      }
    }
    return expr;
  }
  if (data.kind === DataKind.EArray) {
    const array = data.value;
    storeRefAsPtr<EArray>(array)!.closeBracketLoc = LOC_EMPTY;
    const all = storeRefAsPtr<EArray>(array)!.items.all();
    for (let i = 0; i < all.length; i++) {
      const ref = new Ref<Expr>(all[i]);
      ref.value = clearLocs(ref.value);
      all[i] = ref.value;
    }
    return expr;
  }
  return expr;
}

function defineDataFromMergeableInputEntry(
  userDefines: Pinned<StringHashMap<Pinned<DefineData>, Vec<Pinned<DefineData>>, typeof OfBytes3>>,
  key: Bytes,
  valueStr: Bytes,
  valueIsUndefined: boolean,
  methodCallMustBeReplacedWithUndefined_: boolean,
  log: Log,
): void {
  "use inline";
  userDefines.putAssumeCapacityVec(
    key,
    pinned(defineDataParse(key, valueStr, valueIsUndefined, methodCallMustBeReplacedWithUndefined_, log)),
  );
}

export function defineDataParse(
  key: Bytes,
  valueStr: Bytes,
  valueIsUndefined: boolean,
  methodCallMustBeReplacedWithUndefined_: boolean,
  log: Log,
): DefineData {
  const keySplitter = split(key, letters("."));
  for (let part = keySplitter.next(); part !== null; part = keySplitter.next()) {
    if (!isIdentifier(part)) {
      if (isSame(part, key)) {
        log.addErrorFmt<Pinned<Source> | null>(null, locDefault(), `define key "${asUtf8(key)}" must be a valid identifier`);
      } else {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          locDefault(),
          `define key "${asUtf8(part)}" contains invalid identifier "${asUtf8(valueStr)}"`,
        );
      }
      break;
    }
  }
  // check for nested identifiers
  const valueSplitter = split(valueStr, letters("."));
  let isIdent: boolean = true;
  for (let part = valueSplitter.next(); part !== null; part = valueSplitter.next()) {
    if (!isIdentifier(part) || keyword(part) !== null) {
      isIdent = false;
      break;
    }
  }
  if (isIdent) {
    // Special-case undefined. it's not an identifier here
    // https://github.com/evanw/esbuild/issues/1407
    const value: Data =
      valueIsUndefined || isText(valueStr, "undefined")
        ? { kind: DataKind.EUndefined, value: new Undefined() }
        : { kind: DataKind.EIdentifier, value: identifierWithCanBeRemovedIfUnused(identifierInit(REF_NONE), true) };
    // upstream `DefineData` now owns `original_name:
    // Option<Box<[u8]>>` (js_parser/lib.rs:1369) instead of a
    // borrowed `ptr`/`len` pair. Dupe
    // the value bytes — these are tiny startup-time copies.
    return new DefineData(
      value,
      valueStr.length !== 0 ? kept(valueStr) : null,
      newFlags(valueIsUndefined, true, CallUnwrap.Never, methodCallMustBeReplacedWithUndefined_),
    );
  }
  // Fast path for the compile-time-constant literal define *values* that
  // Bun auto-injects on every transpiler init (`"development"` /
  // `"production"` / `"test"` for `process.env.NODE_ENV` & `BUN_ENV`, and
  // `true` / `false` for `process.browser`) — the entire default define
  // set on the `bun run` path. Build the `DefineData` straight from
  // process-lifetime statics: skips the `bump.allocSliceCopy` +
  // `json_parser::parseEnvJson` + `Expr.deepClone` round-trip and,
  // crucially, never touches the thread-local AST `Expr`/`Stmt` stores
  // (created lazily below only when a value really needs JSON parsing).
  const value = constDefaultDefineValue(valueStr);
  if (value !== null) {
    const canBeRemovedIfUnused = tagIsPrimitiveLiteral(dataTag(value));
    return new DefineData(
      value,
      valueStr.length !== 0 ? kept(valueStr) : null,
      newFlags(valueIsUndefined, canBeRemovedIfUnused, CallUnwrap.Never, methodCallMustBeReplacedWithUndefined_),
    );
  }
  // `parseEnvJson` builds `E.String`/`E.Object` nodes in the
  // thread-local AST `Expr`/`Stmt` stores, so create them now — done
  // lazily here (idempotent no-ops once created) instead of eagerly in
  // `Transpiler.configureDefines`, since most inits resolve every define
  // through the fast path above and never need an AST store.
  const arenaValue = allocSliceCopy2(valueStr);
  const source = pinned(
    new Source(
      definesPath(),
      /* contents */ { kind: CowKind.Borrowed, value: arenaValue },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      i32IntoIndexInt(0),
    ),
  );
  const root = parseEnvJson(source, log);
  let e: ThrownParsersErrorError;
  if (root instanceof ThrownParsersErrorError) {
    e = root;
    throw new ThrownBundlerErrorError(errorFromParsersErrorError(e.error));
  }
  // The `deepClone` is load-bearing even though `.data` bytes already
  // live in `bump`: `parseEnvJson` → `newExpr` → `Expr.init` allocates
  // the `E.String` *payload* (the `StoreRef` target) in the thread-local
  // AST store, which `configureDefines` resets on return via
  // `StoreResetGuard`. Before the `bun_ast` unification this was masked by
  // `.into()` deep-walking T2→T4 and re-boxing the payload; now `.into()`
  // is identity, so without `deepClone` the `DefineData.value` dangles
  // into a freed slab and `process.env.NODE_ENV` reads garbage.
  let e2: ThrownParsersErrorError;
  const result = cloneOutOfStore(root, source, log);
  if (result instanceof ThrownParsersErrorError) {
    e2 = result;
    throw new ThrownBundlerErrorError(errorFromParsersErrorError(e2.error));
  }
  let expr = result;
  expr = clearLocs(expr);
  const data = expr.data;
  const canBeRemovedIfUnused = tagIsPrimitiveLiteral(dataTag(data));
  return new DefineData(
    data,
    valueStr.length !== 0 ? kept(valueStr) : null,
    newFlags(valueIsUndefined, canBeRemovedIfUnused, CallUnwrap.Never, methodCallMustBeReplacedWithUndefined_),
  );
}

export function defineDataFromInput(
  defines: Pinned<StringArrayHashMap<Bytes>>,
  drop: Lasting<Bytes[]>,
  log: Log,
): StringHashMap<Pinned<DefineData>, Vec<Pinned<DefineData>>, typeof OfBytes3> {
  const userDefines = pinned(StringHashMap.default2<Pinned<DefineData>, typeof OfBytes3>(OfBytes3));
  const all = defines.inner.getKeys();
  const values = defines.inner.getValues<Bytes, Vec<Bytes>, Bytes>();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const key = all[i];
    defineDataFromMergeableInputEntry(userDefines, key, values[i], false, false, log);
  }
  for (const dropItem of drop) {
    if (dropItem.length !== 0) defineDataFromMergeableInputEntry(userDefines, dropItem, NOTHING, true, true, log);
  }
  return userDefines.moved();
}
