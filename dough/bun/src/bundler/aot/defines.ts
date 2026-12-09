"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { Vec, isSameList, mappedList, orderOfAll, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { DataKind, Expr } from "../../ast/expr.ts";
import { LOC_EMPTY, type Log } from "../../ast/index.ts";
import { type SplitIterator, containsChar, split } from "../../bun-core/string/immutable.ts";
import { NotData, ThrownNotData, dataValueFromExpr, reportNotData } from "./data-values.ts";
import { withAstScope2 } from "./services.ts";
import type { BundleOptions } from "../options.ts";
import type { StringSet } from "../../collections/array-hash-map.ts";
import type { Define as JsParserDefine, DefineData } from "../../js-parser/index.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { ConstantKind } from "../../sema/fold.ts";
import {
  Define as FoldInputsDefine,
  DefinePath,
  type DefineRoot,
  DefineRootKind,
  type DefineValue,
  DefineValueKind,
  FoldOptions,
} from "../../sema/fold/inputs.ts";
import { type DataValue, DataValueKind } from "../../sema/hir-from-data.ts";
import { sharedSortBy, sharedSortUnstable4, sharedSortUnstable_VecU8s } from "../../sema/util.ts";

class DefineEntry implements Value {
  constructor(
    readonly parts: Inline<Pinned<Vec<Bytes>>>,
    readonly data: Pinned<DefineData>,
  ) {}
}

export function foldOptions(
  options: BundleOptions,
  userDefinedNames: Lasting<Bytes[]>,
  atoms: Pinned<Interner>,
  log: Log,
): Pinned<FoldOptions> {
  const table = options.define;
  const defines = pinned(withAstScope2((): Pinned<Vec<FoldInputsDefine>> => convertDefines(table, atoms, log)));
  const userDefined = pinned(pathsOfNames(userDefinedNames, atoms));
  for (const define of defines.all()) {
    if (!isWholePath(define.path, atoms)) continue;
    userDefined.push(define.path);
  }
  const droppedCalls = pinned(pathsOfNames(options.drop, atoms));
  const features = pinned(featureAtoms(options, atoms));
  const sliceCopy = allocSliceCopy(defines.all());
  const definePaths = allocSliceCopy(userDefined.all());
  const allocSliceCopy2 = allocSliceCopy(droppedCalls.all());
  const allocSliceCopy3 = allocSliceCopy(features.all());
  const preservesUnusedImports = options.trimUnusedImports === false;
  const minifiesSyntax = options.minifySyntax && !options.isLibrary;
  return new FoldOptions(
    /* defines */ sliceCopy,
    /* userDefined */ definePaths,
    /* droppedCalls */ allocSliceCopy2,
    /* features */ allocSliceCopy3,
    /* featuresAreUnknown */ false,
    preservesUnusedImports,
    minifiesSyntax,
    /* isReadLeftOutWhereUnused */ null,
    /* maxStringBytes */ 0,
    /* maxPatternBytes */ 0,
  );
}

function collectDefineEntries(table: Pinned<JsParserDefine>): Vec<Pinned<DefineEntry>> {
  const iterator = pinned(table.identifiers.inner.iter());
  const values = pinned(table.dots.values());
  const entries = pinned(new Vec<Pinned<DefineEntry>>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const defineEntry = pinned(new DefineEntry(vecOf([next[0]]), next[1]));
    if (defineEntry.data.valueless()) continue;
    entries.push(defineEntry);
  }
  for (let next = values.next(); next !== null; next = values.next()) {
    for (const item of next.all()) {
      const defineEntry = pinned(new DefineEntry(mappedList<Bytes, Bytes>(item.parts.all(), item => item).moved(), item.data));
      if (defineEntry.data.valueless()) continue;
      entries.push(defineEntry);
    }
  }
  // The parser writes a path in place of a name as one name, and so does the React Compiler.
  const defineEntrys = entries.all();
  const wholePaths = pinned(new Vec<Pinned<DefineEntry>>());
  for (const defineEntry of defineEntrys) {
    const wholePath = findWholePath(defineEntry.data);
    if (wholePath === null) continue;
    wholePaths.push(wholePath);
  }
  entries.add(wholePaths.all());
  sharedSortBy(entries.all(), (a, b) => orderOfAll(a.parts.all(), b.parts.all(), (x, y) => orderOfBytes(x, y)));
  entries.dedupAt((i, k) => isSameList(entries.room[i].parts.all(), entries.room[k].parts.all(), (x, y) => isSame(x, y)));
  return entries.moved();
}

function findWholePath(data: Pinned<DefineData>): Pinned<DefineEntry> | null {
  const path = data.originalName;
  if (path === null) return null;
  const isPath = data.value.kind === DataKind.EIdentifier && containsChar(path, ch("."));
  return isPath ? new DefineEntry(vecOf([path]), data) : null;
}

function isWholePath(path: DefinePath, atoms: Pinned<Interner>): boolean {
  const root = path.root;
  if (root.kind === DefineRootKind.Global) {
    const name = root.value;
    if (containsChar(atoms.bytes(name), ch("."))) return true;
  }
  return false;
}

function convertDefines(table: Pinned<JsParserDefine>, atoms: Pinned<Interner>, log: Log): Vec<FoldInputsDefine> {
  const defines = pinned(new Vec<FoldInputsDefine>());
  for (const entry of collectDefineEntries(table).all()) {
    const result = caught(() => defineValue(entry.data, atoms), ThrownNotData);
    if (!(result instanceof ThrownNotData)) {
      defines.push(new FoldInputsDefine(definePath(entry.parts.all(), atoms), result));
    } else {
      const error = result.error;
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const part of entry.parts.all()) {
        if (!isFirst) buf.push(ch("."));
        isFirst = false;
        buf.add(part);
      }
      reportNotData(log, buf.bytes(), "the --define value", error);
    }
  }
  return defines.moved();
}

function definePath(parts: Lasting<Bytes[]>, atoms: Pinned<Interner>): DefinePath {
  let root: DefineRoot;
  let members: Lasting<Bytes[]>;
  if (parts.length >= 2 && isText(parts[0], "import") && isText(parts[1], "meta")) {
    const members2 = subarray(parts, 2);
    root = { kind: DefineRootKind.ImportMeta };
    members = members2;
  } else if (parts.length >= 1) {
    const partsRoot = parts[0];
    const members2 = subarray(parts, 1);
    root = { kind: DefineRootKind.Global, value: atoms.intern(partsRoot) };
    members = members2;
  } else {
    unreachable();
  }
  const interned = mappedList<Bytes, u32>(members, item => atoms.intern(item));
  return new DefinePath(root, allocSliceCopy(interned.all()));
}

function internSlice(parts: Pinned<SplitIterator>, atoms: Pinned<Interner>): Lasting<SemaAtom[]> {
  const interned = pinned(new Vec<u32>());
  for (let next = parts.next(); next !== null; next = parts.next()) interned.push(atoms.intern(next));
  return allocSliceCopy<SemaAtom>(interned.all());
}

function defineValue(data: Pinned<DefineData>, atoms: Pinned<Interner>): DefineValue {
  switch (data.value.kind) {
    case DataKind.EUndefined:
    case DataKind.ENull:
    case DataKind.EBoolean:
    case DataKind.EBranchBoolean:
    case DataKind.ENumber:
    case DataKind.EString:
    case DataKind.EBigInt:
    case DataKind.EObject:
    case DataKind.EArray:
    case DataKind.EObjectJSON:
    case DataKind.EArrayJSON: {
      const root = new Expr(LOC_EMPTY, data.value);
      return defineValueFromData(dataValueFromExpr(root, atoms));
    }
    case DataKind.EIdentifier: {
      const name = data.originalName;
      if (name !== null && name.length !== 0) {
        const path = split(name, letters("."));
        return { kind: DefineValueKind.GlobalPath, value: internSlice(path, atoms) };
      }
      throw new ThrownNotData(NotData.Expression);
    }
    default:
      throw new ThrownNotData(NotData.Expression);
  }
}

function defineValueFromData(value: DataValue): DefineValue {
  switch (value.kind) {
    case DataValueKind.Undefined:
      return { kind: DefineValueKind.Constant, value: { kind: ConstantKind.Undefined } };
    case DataValueKind.Null:
      return { kind: DefineValueKind.Constant, value: { kind: ConstantKind.Null } };
    case DataValueKind.Boolean:
      return { kind: DefineValueKind.Constant, value: { kind: ConstantKind.Boolean, value: value.value } };
    case DataValueKind.Number:
      return { kind: DefineValueKind.Constant, value: { kind: ConstantKind.Number, value: value.value } };
    case DataValueKind.String: {
      const text = value.value;
      return { kind: DefineValueKind.Constant, value: { kind: ConstantKind.String, value: text } };
    }
    case DataValueKind.BigInt: {
      const digits = value.value;
      return { kind: DefineValueKind.Constant, value: { kind: ConstantKind.BigInt, value: digits } };
    }
    case DataValueKind.Array:
    case DataValueKind.Object:
      return { kind: DefineValueKind.Data, value };
    case DataValueKind.Temporal:
      unreachable();
  }
}

function pathsOfNames(names: Lasting<Bytes[]>, atoms: Pinned<Interner>): Vec<DefinePath> {
  const paths = pinned(new Vec<Pinned<Vec<Bytes>>>());
  for (const name of names) {
    if (name.length === 0) continue;
    const iterator = split(name, letters("."));
    const vec = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) vec.push(next);
    paths.push(vec);
  }
  sharedSortUnstable_VecU8s(paths.all());
  paths.dedup((x, y) => isSameList(x.all(), y.all(), (x, y) => isSame(x, y)));
  const bytess = paths.all();
  const vec = pinned(new Vec<DefinePath>());
  vec.reserve(bytess.length);
  for (const item of bytess) vec.push(definePath(item.all(), atoms));
  return vec.moved();
}

function featureAtoms(options: BundleOptions, atoms: Pinned<Interner>): Vec<SemaAtom> {
  const bundlerFeatureFlags = options.bundlerFeatureFlags;
  const all: Lasting<Pinned<StringSet>[]> = bundlerFeatureFlags !== null ? [bundlerFeatureFlags] : [];
  const names = pinned(new Vec<Bytes>());
  for (const part of all) {
    for (const item of part.keys()) names.push(item);
  }
  sharedSortUnstable4(names.all());
  return mappedList<Bytes, u32>(names.all(), item => atoms.intern(item)).moved();
}
