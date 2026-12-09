"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Pulled, Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, swap } from "dough";
import { immutableLastIndexOfChar, indexOfAny } from "../../bun-core/string/immutable.ts";
import { boxU8sCmp, u8sAndU8sCmpOrd2 } from "../../common/answers.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import {
  ATOM_NONE,
  type Interner,
  KNOWN_default,
  KNOWN_eval,
  KNOWN_undefined,
  type SemaAtom,
  __proto__,
  global,
  globalThis,
} from "../atom.ts";
import { type BoundInInArena, type Decl, DeclKind, type Parent, ParentKind, PatParentKind, type SymbolId } from "../bind/index.ts";
import { BindingStability, BindingTag, bindingInitializerFunction, equalsBinding } from "../bind/runtime.ts";
import type { FileInputs } from "../file-analysis.ts";
import { type Constant, ConstantKind, type Decisions, FoldedValueKind, equalsConstant } from "../fold.ts";
import type { FoldInputs } from "../fold/define-trie.ts";
import { Passes, findMembersBelowModule } from "../fold/string-affixes.ts";
import {
  BinOp,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  type FnId,
  IdList,
  type ImportedFileChanger,
  OfExprId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  exprIdFrom,
  exprIdSome,
  fileInIdAt,
  paramIdFrom,
  patPropIdFrom,
  propIdFrom,
} from "../hir.ts";
import {
  MemberKeyKind,
  equalsMemberKey,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../hir/runtime-syntax.ts";
import {
  CallerRelativeRead,
  ChangedPath,
  ExportedText,
  type ImportSpecifier,
  ImportSpecifierKind,
  ResolvedForm,
  ScanInputs,
} from "../import-sites.ts";
import {
  type Findings,
  Folder,
  type FollowerMode,
  type Found,
  OfFollowerMode,
  type OpenParameter,
  WrittenNames,
  askedOfDataFilesTake,
  findAlternatives,
  findCallerRelativeAlternatives,
  findExecutedAlternatives,
  findKnownAlternatives,
  findKnownElements,
  findKnownLoadNames,
  isFullyKnown,
  isListWalk,
} from "./alternatives.ts";
import { isFreeName, isProcess } from "./call-sites.ts";
import { type ExportedPath, collectExportedPaths } from "./exported-paths.ts";
import { followSettledBindings, isOnlyReadByMember } from "./made-requires.ts";
import { isRelativePath, mayLeadToOwnFolder } from "./named-paths.ts";
import { findArgumentsWhereWritten, findOnlyNameOf, findParameterKeyPath, isExported } from "./parameters.ts";
import type { FileInInArena } from "../node.ts";
import { sharedSortUnstableByKey } from "../util.ts";

const FIND_NAME_RESOLVED_AT_RUN_TIME_TABLE: Lasting<Bytes[]> = [letters("resolveSync"), letters("resolve")];

const enum Holder {
  Fs,
  FsPromises,
  Bun,
}

const enum ReachKind {
  File,
  Below,
  BelowIfRecursive,
}
type Reach =
  | { readonly kind: ReachKind.File }
  | { readonly kind: ReachKind.Below }
  | { readonly kind: ReachKind.BelowIfRecursive; readonly value: usize };

function operandsChangedByFunctionOfFs(name: Bytes): Lasting<[usize, Reach][]> {
  if (
    isText(name, "writeFile") ||
    isText(name, "writeFileSync") ||
    isText(name, "appendFile") ||
    isText(name, "appendFileSync") ||
    isText(name, "truncate") ||
    isText(name, "truncateSync") ||
    isText(name, "unlink") ||
    isText(name, "unlinkSync") ||
    isText(name, "createWriteStream")
  ) {
    return [[0, { kind: ReachKind.File }]];
  }
  if (isText(name, "rm") || isText(name, "rmSync")) return [[0, { kind: ReachKind.BelowIfRecursive, value: 1 }]];
  if (
    isText(name, "copyFile") ||
    isText(name, "copyFileSync") ||
    isText(name, "link") ||
    isText(name, "linkSync") ||
    isText(name, "symlink") ||
    isText(name, "symlinkSync")
  ) {
    return [[1, { kind: ReachKind.File }]];
  }
  if (isText(name, "cp") || isText(name, "cpSync")) return [[1, { kind: ReachKind.BelowIfRecursive, value: 2 }]];
  if (isText(name, "rename") || isText(name, "renameSync")) {
    return [
      [0, { kind: ReachKind.Below }],
      [1, { kind: ReachKind.Below }],
    ];
  }
  return [];
}

/** `new Database(path, { readonly: true })`: any other creates a file that isn't there. */
export function opensForReadingOnly(inputs: Pinned<ScanInputs>, options: ExprId | null): boolean {
  const hir = inputs.hir;
  if (options === null) return false;
  const options2 = fileInSkipTypeAssertions(hir, options);
  const kind = hir.exprs[options2].kind;
  if (kind.kind !== ExprKindTag.Object) return false;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const propertyKey = fileInRuntimePropertyKey(hir, id);
    if (propertyKey.kind === PropKeyKind.Name) {
      const name = propertyKey.value;
      const bytes = inputs.atoms.bytes(name);
      if (isText(bytes, "readonly") || isText(bytes, "readOnly")) {
        const constant = findConstant(inputs, hir.props[id].value);
        if (constant !== null && equalsConstant(constant, { kind: ConstantKind.Boolean, value: true })) {
          found = true;
          break;
        }
      }
    }
  }
  return found;
}

function isFsFolderCreator(name: Bytes): boolean {
  "use inline";
  if (isText(name, "mkdir") || isText(name, "mkdirSync") || isText(name, "mkdtemp") || isText(name, "mkdtempSync")) return true;
  return false;
}

function isMethodOfFileThatChangesIt(name: Bytes): boolean {
  "use inline";
  if (isText(name, "write") || isText(name, "writer") || isText(name, "delete") || isText(name, "unlink")) return true;
  return false;
}

/** Functions of `node:fs` that read the file at their first argument, or query whether it exists. */
function isFsReadFunction(name: Bytes): boolean {
  if (
    isText(name, "readFile") ||
    isText(name, "readFileSync") ||
    isText(name, "createReadStream") ||
    isText(name, "openAsBlob") ||
    isText(name, "exists") ||
    isText(name, "existsSync") ||
    isText(name, "stat") ||
    isText(name, "statSync") ||
    isText(name, "lstat") ||
    isText(name, "lstatSync") ||
    isText(name, "access") ||
    isText(name, "accessSync") ||
    isText(name, "realpath") ||
    isText(name, "realpathSync")
  )
    return true;
  return false;
}

/** The functions among `isFsReadFunction()` that don't read the file's contents. */
function isFsQueryFunction(name: Bytes): boolean {
  if (
    isText(name, "exists") ||
    isText(name, "existsSync") ||
    isText(name, "stat") ||
    isText(name, "statSync") ||
    isText(name, "lstat") ||
    isText(name, "lstatSync") ||
    isText(name, "access") ||
    isText(name, "accessSync") ||
    isText(name, "realpath") ||
    isText(name, "realpathSync")
  )
    return true;
  return false;
}

/** Functions of `node:fs` that list the folder at their first argument. */
function isFsListingFunction(name: Bytes): boolean {
  "use inline";
  if (isText(name, "readdir") || isText(name, "readdirSync") || isText(name, "opendir") || isText(name, "opendirSync")) return true;
  return false;
}

/** Functions of `node:fs` that list what matches a pattern below `options.cwd`. */
function isFsGlobFunction(name: Bytes): boolean {
  "use inline";
  if (isText(name, "glob") || isText(name, "globSync")) return true;
  return false;
}

/** `new Bun.Glob(pattern).scanSync(folder)` */
function isGlobMethod(name: Bytes): boolean {
  "use inline";
  if (isText(name, "scan") || isText(name, "scanSync")) return true;
  return false;
}

/** Returns the folder that a glob is scanned in: `folder` itself, or its property `cwd`. */
function findScannedFolder(inputs: Pinned<ScanInputs>, folder: ExprId): ExprId | null {
  const { hir, atoms } = inputs;
  const folder2 = fileInSkipTypeAssertions(hir, folder);
  const kind = hir.exprs[folder2].kind;
  if (kind.kind !== ExprKindTag.Object) return folder2;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: u32 | null = null;
  for (let i = end - 1; i >= from; i--) {
    const id = propIdFrom(i);
    const propertyKey = fileInRuntimePropertyKey(hir, id);
    if (!(propertyKey.kind === PropKeyKind.Name && isText(atoms.bytes(propertyKey.value), "cwd"))) continue;
    found = id;
    break;
  }
  return found !== null ? hir.props[found].value : null;
}

function isGlob(inputs: Pinned<ScanInputs>, object: ExprId): boolean {
  const { hir, bound, atoms } = inputs;
  const object2 = followSettledBindings(hir, bound, fileInSkipTypeAssertions(hir, object));
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, object2)].kind;
  if (kind.kind !== ExprKindTag.New) return false;
  const call = kind.value;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const holder = findFunction(inputs, callee);
  if (holder !== null && holder[0] === Holder.Bun) {
    const name = holder[1];
    if (isText(atoms.bytes(name), "Glob")) return true;
  }
  return false;
}

function isFileReadMethod(name: Bytes): boolean {
  "use inline";
  if (
    isText(name, "text") ||
    isText(name, "json") ||
    isText(name, "bytes") ||
    isText(name, "arrayBuffer") ||
    isText(name, "stream") ||
    isText(name, "exists") ||
    isText(name, "stat")
  )
    return true;
  return false;
}

export function findConstant(inputs: Pinned<ScanInputs>, e: ExprId): Constant | null {
  "use inline";
  const constant = inputs.decisions.constant(inputs.hir, e);
  if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
    const constant2 = constant.value;
    return constant2;
  }
  return null;
}

function findFunction(inputs: Pinned<ScanInputs>, callee: ExprId): [Holder, SemaAtom] | null {
  const functionNamed = findFunctionNamed(inputs, callee);
  let holder: [Holder, SemaAtom] | null;
  if (functionNamed !== null) {
    holder = functionNamed;
  } else {
    const f = (): [Holder, SemaAtom] | null => {
      const functionBound = findFunctionBound(inputs, callee);
      if (functionBound === null) return null;
      return findFunctionNamed(inputs, functionBound);
    };
    holder = f();
  }
  return holder ?? findFunctionPassed(inputs, callee);
}

/** `read` in `(read => read(path))(fs.readFileSync)` and `(read = fs.readFileSync) => read(path)`. */
function findFunctionPassed(inputs: Pinned<ScanInputs>, callee: ExprId): [Holder, SemaAtom] | null {
  const functionsOfParameter = findFunctionsOfParameter(inputs, callee);
  if (functionsOfParameter === null) return null;
  const given = functionsOfParameter.given;
  const default_ = functionsOfParameter.default_;
  switch (given.kind) {
    case GivenKind.Function:
      return given.value;
    case GivenKind.Nothing:
      return default_;
    case GivenKind.Unknown:
    case GivenKind.Another:
      return default_ !== null && readsOperand(default_[0], inputs.atoms.bytes(default_[1])) ? default_ : null;
  }
}

function findWritingDefault(inputs: Pinned<ScanInputs>, callee: ExprId): [Holder, SemaAtom] | null {
  const functionsOfParameter = findFunctionsOfParameter(inputs, callee);
  if (functionsOfParameter === null) return null;
  const given = functionsOfParameter.given;
  const default_ = functionsOfParameter.default_;
  return default_ !== null && given.kind === GivenKind.Unknown && !readsOperand(default_[0], inputs.atoms.bytes(default_[1]))
    ? default_
    : null;
}

const enum GivenKind {
  Nothing,
  Function,
  Another,
  Unknown,
}
type Given =
  | { readonly kind: GivenKind.Nothing }
  | { readonly kind: GivenKind.Function; readonly value: [Holder, SemaAtom] }
  | { readonly kind: GivenKind.Another }
  | { readonly kind: GivenKind.Unknown };

class FunctionsOfParameter implements Value {
  constructor(
    readonly given: Given,
    readonly default_: [Holder, SemaAtom] | null,
  ) {}
}

function findFunctionsOfParameter(inputs: Pinned<ScanInputs>, callee: ExprId): FunctionsOfParameter | null {
  const { hir, bound } = inputs;
  if (hir.exprs[callee].kind.kind !== ExprKindTag.Ident) return null;
  const parameterKeyPath = findParameterKeyPath(hir, bound, callee);
  if (parameterKeyPath === null) return null;
  const [function_, place, path] = parameterKeyPath;
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const from2 = fromStart + place;
  if (from2 >= end) return null;
  const parameter = paramIdFrom(from2);
  if (path.length !== 0) return null;
  const noNames = (given: SemaAtom): Pinned<Vec<ExprId>> => new Vec<u32>();
  const passed = findArgumentsWhereWritten(hir, bound, function_, noNames);
  let passed2: IdList<ExprId> | null;
  if (passed !== null) {
    const range = passed.range();
    const all = hir.ids;
    const [rangeFrom, to] = range;
    const count = Math.min(to - rangeFrom, place + 1);
    passed2 = !anyFrom(0, count, i => {
      const it = exprIdFrom(all[rangeFrom + i]);
      return hir.exprs[it].kind.kind === ExprKindTag.Spread;
    })
      ? passed
      : null;
  } else {
    passed2 = null;
  }
  let exprId: ExprId | null | undefined;
  if (passed2 !== null) {
    const [from2, to]: [usize, usize] = passed2.range();
    const range = passed2.range();
    const ids = hir.ids;
    const [rangeFrom, rangeTo] = range;
    const from3 = rangeFrom + place;
    exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
  } else {
    exprId = undefined;
  }
  let given: Given;
  if (exprId === undefined) {
    given = { kind: GivenKind.Unknown };
  } else if (exprId !== undefined && exprId === null) {
    given = { kind: GivenKind.Nothing };
  } else {
    done3: {
      if (exprId !== undefined && exprId !== null) {
        const written = fileInSkipTypeAssertions(hir, exprId);
        const constant = findConstant(inputs, written);
        if ((constant !== null && constant.kind === ConstantKind.Undefined) || isFreeName(hir, bound, written, [KNOWN_undefined])) {
          given = { kind: GivenKind.Nothing };
          break done3;
        }
      }
      if (!(exprId !== undefined && exprId !== null)) unreachable();
      const function2 = findFunctionNamed(inputs, fileInSkipTypeAssertions(hir, exprId));
      if (function2 !== null) {
        given = { kind: GivenKind.Function, value: function2 };
      } else {
        const kind = hir.exprs[fileInSkipTypeAssertions(hir, exprId)].kind;
        if (kind.kind === ExprKindTag.Fn || kind.kind === ExprKindTag.Class) given = { kind: GivenKind.Another };
        else given = { kind: GivenKind.Unknown };
      }
    }
  }
  const some2 = exprIdSome(hir.params[parameter].default_);
  const default_ = some2 !== null ? findFunctionNamed(inputs, fileInSkipTypeAssertions(hir, some2)) : null;
  return new FunctionsOfParameter(given, default_);
}

function readsOperand(holder: Holder, name: Bytes): boolean {
  "use inline";
  if (holder === Holder.Bun) return !isText(name, "write");
  return !operandsChangedByFunctionOfFs(name).some(x => x[0] === 0);
}

/** `fs.readFileSync` in `const read = fs.readFileSync.bind(fs)`. */
function findFunctionBound(inputs: Pinned<ScanInputs>, callee: ExprId): ExprId | null {
  const { hir, bound, atoms } = inputs;
  const made = followSettledBindings(hir, bound, callee);
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, made)].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const call2 = hir.calls[call];
  const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, call2.callee));
  if (key === null) return null;
  if (key[1].kind === MemberKeyKind.Name) {
    const function_ = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (call2.args.len === 1 && isText(atoms.bytes(name), "bind")) return fileInSkipTypeAssertions(hir, function_);
  }
  return null;
}

function findFunctionNamed(inputs: Pinned<ScanInputs>, callee: ExprId): [Holder, SemaAtom] | null {
  const { hir, bound, atoms } = inputs;
  const key = fileInMemberKey(hir, callee);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const object2 = followSettledBindings(hir, bound, fileInSkipTypeAssertions(hir, object));
    if (isFreeName(hir, bound, object2, [atoms.intern(letters("Bun"))])) return [Holder.Bun, name];
  }
  const membersBelowHolder = findMembersBelowHolder(inputs, callee);
  if (membersBelowHolder === null) return null;
  const [holder, members] = membersBelowHolder;
  let members2: Lasting<SemaAtom[]>;
  done: {
    if (members.length >= 1 && members.room[members.length - 1] === KNOWN_default) {
      const names = subarray(members.room, 0, members.length - 1);
      if (names.length !== 0) {
        members2 = names;
        break done;
      }
    }
    const names = members.all();
    members2 = names;
  }
  if (members2.length === 1) {
    const name = members2[0];
    return [holder, name];
  }
  if (holder === Holder.Fs && members2.length === 2) {
    const name = members2[0];
    const promises = members2[1];
    if (isText(atoms.bytes(promises), "promises")) return [Holder.FsPromises, name];
  }
  return null;
}

function findMembersBelowHolder(inputs: Pinned<ScanInputs>, e: ExprId): [Holder, Pinned<Vec<SemaAtom>>] | null {
  const { hir, bound, atoms } = inputs;
  let holder = Holder.Fs;
  const isModule = (specifier: SemaAtom): boolean => {
    const bytes = atoms.bytes(specifier);
    let holder2: Holder;
    if (isText(bytes, "fs") || isText(bytes, "node:fs")) holder2 = Holder.Fs;
    else if (isText(bytes, "fs/promises") || isText(bytes, "node:fs/promises")) holder2 = Holder.FsPromises;
    else if (isText(bytes, "bun")) holder2 = Holder.Bun;
    else return false;
    holder = holder2;
    return true;
  };
  const findConstant2 = (e: ExprId): Constant | null => findConstant(inputs, e);
  const passes = new Passes(true, true);
  const members = findMembersBelowModule(hir, bound, e, findConstant2, isModule, passes);
  if (members === null) return null;
  return [holder, members];
}

export function isBunFunction(inputs: Pinned<ScanInputs>, callee: ExprId, names: Lasting<Bytes[]>): boolean {
  const holder = findFunction(inputs, callee);
  if (holder !== null && holder[0] === Holder.Bun) {
    const name = holder[1];
    const bytes = inputs.atoms.bytes(name);
    if (names.some(other => isSame(other, bytes))) return true;
  }
  return false;
}

export function isFsFunction(inputs: Pinned<ScanInputs>, callee: ExprId, names: Lasting<Bytes[]>): boolean {
  const holder = findFunction(inputs, callee);
  if (holder !== null) {
    const [holder2, name] = holder;
    if (holder2 === Holder.Fs || (holder2 as Holder) === Holder.FsPromises) {
      const bytes = inputs.atoms.bytes(name);
      if (names.some(other => isSame(other, bytes))) return true;
    }
  }
  return false;
}

/** `process.chdir` */
function isProcessFunction(inputs: Pinned<ScanInputs>, callee: ExprId, function_: Bytes): boolean {
  const { hir, bound, atoms } = inputs;
  const callee2 = followSettledBindings(hir, bound, fileInSkipTypeAssertions(hir, callee));
  const key = fileInMemberKey(hir, callee2);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    return isSame(atoms.bytes(name), function_) && isProcess(hir, bound, object, [globalThis, global]);
  }
  const isModule = (specifier: SemaAtom): boolean => {
    const bytes = atoms.bytes(specifier);
    if (isText(bytes, "process") || isText(bytes, "node:process")) return true;
    return false;
  };
  const findConstant2 = (e: ExprId): Constant | null => findConstant(inputs, e);
  const members = findMembersBelowModule(hir, bound, callee2, findConstant2, isModule, Passes.default());
  if (members !== null && members.length === 1) {
    const name = members.room[0];
    if (isSame(atoms.bytes(name), function_)) return true;
  }
  return false;
}

/** `fetch(new URL("./a.wasm", import.meta.url))`, `process.loadEnvFile(path.join(__dirname, "a.env"))` */
function readsOwnFile(inputs: Pinned<ScanInputs>, callee: ExprId, path: ExprId | null): boolean {
  const { hir, bound, atoms } = inputs;
  const globalObjects = globalThis;
  const globalObjects2 = global;
  const key = fileInMemberKey(hir, callee);
  let isReader: boolean;
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const bytes = atoms.bytes(name);
    if (isText(bytes, "loadEnvFile")) {
      isReader = isProcess(hir, bound, object, [globalObjects, globalObjects2]);
    } else if (isText(bytes, "fetch")) {
      const object2 = followSettledBindings(hir, bound, fileInSkipTypeAssertions(hir, object));
      isReader = isFreeName(hir, bound, object2, [globalObjects, globalObjects2]) || isBunFunction(inputs, callee, [letters("fetch")]);
    } else {
      isReader = false;
    }
  } else {
    const kind = hir.exprs[callee].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      isReader = isText(atoms.bytes(name), "fetch") && isFreeName(hir, bound, callee, [name]);
    } else {
      isReader = false;
    }
  }
  return isReader && path !== null && mayLeadToOwnFolder(inputs, path);
}

/** `Bun.resolveSync("./a.txt", import.meta.dir)`: the name and the folder that it is resolved from. */
export function findNameResolvedAtRunTime(inputs: Pinned<ScanInputs>, callee: ExprId, args: IdList<ExprId>): [ExprId, ExprId] | null {
  const hir = inputs.hir;
  let holds = args.len !== 2;
  if (!holds) {
    const range = args.range();
    const all = hir.ids;
    const [from, to] = range;
    holds = anyFrom(from, to, i => {
      const it = exprIdFrom(all[i]);
      return hir.exprs[it].kind.kind === ExprKindTag.Spread;
    });
  }
  if (holds) return null;
  const folder = fileInIdAt(hir, args, 1);
  const resolves =
    mayLeadToOwnFolder(inputs, folder) &&
    isBunFunction(inputs, fileInSkipTypeAssertions(hir, callee), FIND_NAME_RESOLVED_AT_RUN_TIME_TABLE);
  return resolves ? [fileInIdAt(hir, args, 0), folder] : null;
}

function findFunctionsOfOtherFilesCalled(inputs: Pinned<ScanInputs>, callee: ExprId): Vec<ImportedFileChanger> {
  const { hir, bound } = inputs;
  const known = hir.importedFileChangers;
  let module: u32 = ATOM_NONE;
  const isModule = (specifier: SemaAtom): boolean => {
    module = specifier;
    const all: Lasting<ImportedFileChanger[]> = known !== null ? known.all() : [];
    return all.some(x => x.specifier === specifier);
  };
  const findConstant2 = (e: ExprId): Constant | null => findConstant(inputs, e);
  const passes = new Passes(true, false);
  const members = findMembersBelowModule(hir, bound, callee, findConstant2, isModule, passes);
  let export_: SemaAtom;
  if (members !== null && members.length === 0) {
    export_ = KNOWN_default;
  } else if (members !== null && members.length === 1) {
    const membersExport = members.room[0];
    export_ = membersExport;
  } else {
    return new Vec<ImportedFileChanger>(64);
  }
  const all: Lasting<ImportedFileChanger[]> = known !== null ? known.all() : [];
  const vec = pinned(new Vec<ImportedFileChanger>(64));
  for (const item of all) {
    if (!(item.specifier === module && item.export_ === export_)) continue;
    vec.push(item);
  }
  return vec.moved();
}

function findPathOfFileObject(inputs: Pinned<ScanInputs>, file: ExprId): ExprId | null {
  const { hir, bound, atoms } = inputs;
  const file2 = followSettledBindings(hir, bound, fileInSkipTypeAssertions(hir, file));
  const kind = hir.exprs[file2].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const holder = findFunction(inputs, callee);
  if (holder === null) return null;
  if (holder[0] === Holder.Bun) {
    const name = holder[1];
    if (isText(atoms.bytes(name), "file")) {
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      return rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    }
  }
  return null;
}

function opensForWriting(inputs: Pinned<ScanInputs>, flags: ExprId | null): boolean {
  const flags2 = flags !== null ? findConstant(inputs, flags) : null;
  if (flags2 !== null && flags2.kind === ConstantKind.String) {
    const flags = flags2.value;
    if (indexOfAny(inputs.atoms.bytes(flags), letters("wa+")) !== null) return true;
  }
  return false;
}

function opensForReading(inputs: Pinned<ScanInputs>, flags: ExprId | null): boolean {
  if (flags === null) return true;
  const constant = findConstant(inputs, flags);
  if (constant !== null && constant.kind === ConstantKind.String) {
    const flags = constant.value;
    return indexOfAny(inputs.atoms.bytes(flags), letters("wa+")) === null;
  }
  if (constant !== null) return false;
  return hasOnlyFlags(inputs, flags, isReadOnlyFlag);
}

/** An embedded file is never writable, so `--asset` cannot satisfy `fs.access(path, W_OK)`. */
function checksReadAccess(inputs: Pinned<ScanInputs>, mode: ExprId | null): boolean {
  if (mode === null) return true;
  const mode2 = fileInSkipTypeAssertions(inputs.hir, mode);
  if (inputs.hir.exprs[mode2].kind.kind === ExprKindTag.Fn) return true;
  const constant = findConstant(inputs, mode2);
  if (constant !== null && constant.kind === ConstantKind.Undefined) return true;
  if (constant !== null) return false;
  return hasOnlyFlags(inputs, mode2, name => {
    if (isText(name, "F_OK") || isText(name, "R_OK")) return true;
    return false;
  });
}

function isReadOnlyFlag(name: Bytes): boolean {
  if (
    isText(name, "O_RDONLY") ||
    isText(name, "O_NONBLOCK") ||
    isText(name, "O_NOFOLLOW") ||
    isText(name, "O_NOATIME") ||
    isText(name, "O_NOCTTY") ||
    isText(name, "O_SYMLINK") ||
    isText(name, "O_DIRECT") ||
    isText(name, "O_SYNC") ||
    isText(name, "O_DSYNC")
  )
    return true;
  return false;
}

/** `fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0)` */
function hasOnlyFlags(inputs: Pinned<ScanInputs>, flags: ExprId, isAllowed: (a: Bytes) => boolean): boolean {
  const { hir, atoms } = inputs;
  const parts = pinned(vecOf<u32>([flags]));
  while (parts.length > 0) {
    const part = parts.pop();
    const part2 = fileInSkipTypeAssertions(hir, part);
    const kind = hir.exprs[part2].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.BitOr) {
      parts.pushAll(kind.left, kind.right);
    } else {
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Nullish) {
        const left = kind.left;
        const constant = findConstant(inputs, kind.right);
        if (constant !== null && equalsConstant(constant, { kind: ConstantKind.Number, value: 0 })) {
          parts.push(left);
          continue;
        }
      }
      const membersBelowHolder = findMembersBelowHolder(inputs, part2);
      if (membersBelowHolder !== null && (membersBelowHolder[0] === Holder.Fs || membersBelowHolder[0] === Holder.FsPromises)) {
        const members = membersBelowHolder[1];
        done4: {
          if (members.length === 2) {
            const flag = members.room[0];
            const constants = members.room[1];
            if (isText(atoms.bytes(constants), "constants") && isAllowed(atoms.bytes(flag))) break done4;
          }
          return false;
        }
      } else {
        return false;
      }
    }
  }
  return true;
}

function maySayRecursive(inputs: Pinned<ScanInputs>, options: ExprId): boolean {
  const { hir, atoms } = inputs;
  const options2 = fileInSkipTypeAssertions(hir, options);
  const kind = hir.exprs[options2].kind;
  if (kind.kind !== ExprKindTag.Object) {
    if (kind.kind === ExprKindTag.Fn) return false;
    const constant = findConstant(inputs, options2);
    return !(constant !== null && constant.kind === ConstantKind.Undefined);
  }
  const properties = kind.value;
  let saysSo: boolean = false;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const property = hir.props[propIdFrom(i)];
    const key = property.key;
    if (key.kind === PropKeyKind.Name) {
      const name = key.value;
      if (!isText(atoms.bytes(name), "recursive")) continue;
    }
    if (key.kind === PropKeyKind.Name && property.kind === PropKind.Init) {
      const value = findConstant(inputs, property.value);
      saysSo = !(value !== null && ((value.kind === ConstantKind.Boolean && !value.value) || value.kind === ConstantKind.Undefined));
    } else {
      return true;
    }
  }
  return saysSo;
}

export function findValueOfExport(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, export_: SymbolId): ExprId | null {
  const all = bound.symbol(export_).decls;
  let found: u32 | null = null;
  for (const item of all) {
    const f = (declaration: Decl): ExprId | null => {
      switch (declaration.kind) {
        case DeclKind.Var: {
          const pattern = declaration.value;
          const item = bound.patParent[pattern];
          const exprId =
            item.kind === PatParentKind.Var && hir.pats[pattern].kind.kind === PatKindTag.Ident
              ? exprIdSome(hir.varDecls[item.value].init)
              : null;
          return exprId;
        }
        case DeclKind.ExportSpec: {
          const specifier = declaration.value;
          if (!hir.exports[hir.exportSpecs[specifier].export_].hasModuleSpecifier) {
            const exportedBinding = bound.exportedBinding(specifier);
            if (exportedBinding.kind !== BindingTag.Symbol) return null;
            const local = exportedBinding.value;
            const decls = bound.symbol(local).decls;
            const item = decls.length === 1 ? decls[0] : null;
            if (decls.length === 1 && item !== null && item.kind === DeclKind.Var) {
              const pattern = item.value;
              const x = bound.patParent[pattern];
              const exprId =
                x.kind === PatParentKind.Var && hir.pats[pattern].kind.kind === PatKindTag.Ident
                  ? exprIdSome(hir.varDecls[x.value].init)
                  : null;
              return exprId;
            }
            return null;
          }
          break;
        }
        case DeclKind.ExportExpr: {
          const statement = declaration.value;
          const kind = hir.stmts[statement].kind;
          if (kind.kind === StmtKindTag.ExportDefault) return kind.value;
          return null;
        }
        case DeclKind.ExportsProperty: {
          const assignment = declaration.value;
          const kind = hir.exprs[assignment].kind;
          if (kind.kind === ExprKindTag.Assign && kind.op === 255) return kind.value;
          return null;
        }
      }
      return null;
    };
    const exprId = f(item);
    if (exprId !== null) {
      found = exprId;
      break;
    }
  }
  return found;
}

export class ModuleRelativeReads implements Value {
  constructor(
    readonly paths: Inline<Pinned<Vec<SemaAtom>>>,
    /** The start and the end of each path that is not known in between. */
    readonly patterns: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    /** The paths that start at the working directory. */
    readonly belowWorkingFolder: Inline<Pinned<Vec<SemaAtom>>>,
    /** The parameters in between that no visible call provides. */
    readonly openParameters: Inline<Pinned<Vec<OpenParameter>>>,
  ) {}

  moved(): ModuleRelativeReads {
    return new ModuleRelativeReads(this.paths.moved(), this.patterns.moved(), this.belowWorkingFolder.moved(), this.openParameters.moved());
  }
}

export class TextsOfFile implements Value {
  constructor(
    readonly inputs: Inline<Pinned<ScanInputs>>,
    readonly writtenNames: Inline<Pinned<WrittenNames>>,
    readonly asked: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    readonly ownPathQueries: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    readonly findings: Inline<Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>>,
  ) {}

  moved(): TextsOfFile {
    return new TextsOfFile(
      this.inputs.moved(),
      this.writtenNames.moved(),
      this.asked.moved(),
      this.ownPathQueries.moved(),
      this.findings.moved(),
    );
  }

  findExportedPaths(this: Pinned<TextsOfFile>): Vec<ExportedPath> {
    "use inline";
    const found = pinned(new Vec<ExportedPath>());
    if (this.inputs.bound.mayNameOwnPath()) collectExportedPaths(this.inputs, this, found);
    return found.moved();
  }

  static new(
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    decisions: Pinned<Decisions>,
    fold: Pinned<FoldInputs>,
    file: Pinned<FileInputs>,
    atoms: Pinned<Interner>,
  ): TextsOfFile {
    "use inline";
    return new TextsOfFile(
      new ScanInputs(hir, bound, decisions, fold, file, atoms),
      WrittenNames.default(),
      /* asked */ new Vec<[u32, u32]>(),
      /* ownPathQueries */ new Vec<[u32, u32]>(),
      /* findings */ HashMap.default2(OfFollowerMode),
    );
  }

  takeOwnPathQueries(this: Pinned<TextsOfFile>): Vec<[SemaAtom, SemaAtom]> {
    return askedOfDataFilesTake(this.ownPathQueries);
  }

  sharingNames(this: Pinned<TextsOfFile>, names: Pinned<WrittenNames>): TextsOfFile {
    "use inline";
    this.writtenNames.become(names.ofSameFile());
    return this.moved();
  }

  findOne(this: Pinned<TextsOfFile>, value: ExprId): [SemaAtom, boolean, ResolvedForm | null] | null {
    const { writtenNames: names, asked } = this;
    const found = findAlternatives(this.inputs, names, asked, value, Folder.OfFile, null, null, this.findings);
    if (found === null) return null;
    const item = found.alternatives.length === 1 ? found.alternatives.room[0] : null;
    if (found.alternatives.length === 1 && item !== null && item.kind === ImportSpecifierKind.Constant) {
      const text = item.value;
      if (!found.isFromDataFile) return [text, found.startAtOwnDirectory, found.resolvedForm];
    }
    return null;
  }

  find(this: Pinned<TextsOfFile>, value: ExprId): [SemaAtom, boolean] | null {
    const one = this.findOne(value);
    if (one === null) return null;
    if (one[2] === null) {
      const [text, startsAtOwnDirectory] = one;
      return [text, startsAtOwnDirectory];
    }
    return null;
  }

  isWrittenFromFolder(this: Pinned<TextsOfFile>, text: SemaAtom): boolean {
    "use inline";
    const text2 = this.inputs.atoms.bytes(text);
    return startsWithText(text2, "./") || startsWithText(text2, "../");
  }

  findPath(this: Pinned<TextsOfFile>, value: ExprId): [SemaAtom, boolean] | null {
    const one = this.findOne(value);
    if (one === null) return null;
    if (one[2] === null) {
      const [text, startsAtOwnDirectory] = one;
      return [text, startsAtOwnDirectory];
    }
    if (one[2] !== null && one[2] === ResolvedForm.Path) {
      const text = one[0];
      if (this.isWrittenFromFolder(text)) return [text, true];
    }
    return null;
  }

  /** `text` is one of `found`, or the start of one. */
  startsAtOwnFolder(this: Pinned<TextsOfFile>, found: Pinned<Found>, text: SemaAtom): boolean {
    if (found.isFromDataFile) return false;
    const resolvedForm = found.resolvedForm;
    return resolvedForm === null
      ? found.startAtOwnDirectory
      : resolvedForm !== null &&
          (resolvedForm === ResolvedForm.Path || resolvedForm === ResolvedForm.UrlObject) &&
          this.isWrittenFromFolder(text);
  }

  toModuleRelativePaths(this: Pinned<TextsOfFile>, found: Pinned<Found>): Vec<SemaAtom> {
    const all = found.alternatives.all();
    const vec = pinned(new Vec<u32>(64));
    for (const item of all) {
      const atom = item.kind === ImportSpecifierKind.Constant && this.startsAtOwnFolder(found, item.value) ? item.value : null;
      if (atom === null) continue;
      vec.push(atom);
    }
    return vec.moved();
  }

  /** `value` is a path argument of `node:fs`: a string or a `URL`. */
  findModuleRelativeReads(this: Pinned<TextsOfFile>, value: ExprId): ModuleRelativeReads {
    const { writtenNames: names, asked, ownPathQueries: others } = this;
    const [found, openParameters]: [Pinned<Records<Found>>, Pinned<Vec<OpenParameter>>] = findKnownAlternatives(
      this.inputs,
      names,
      asked,
      others,
      value,
      this.findings,
    );
    const reads = pinned(
      new ModuleRelativeReads(
        /* paths */ new Vec<u32>(64),
        /* patterns */ new Vec<[u32, u32]>(64),
        /* belowWorkingFolder */ new Vec<u32>(64),
        openParameters.moved(),
      ),
    );
    for (const item of found.all()) {
      const list = pinned(this.toModuleRelativePaths(item));
      reads.paths.add(list.all());
      if (item.resolvedForm === null && !item.startAtOwnDirectory) {
        for (const alternative of item.alternatives.all()) {
          const atom = alternative.kind === ImportSpecifierKind.Constant ? alternative.value : null;
          if (atom === null) continue;
          if (!isRelativePath(this.inputs.atoms.bytes(atom))) continue;
          reads.belowWorkingFolder.push(atom);
        }
      }
      for (const alternative of item.alternatives.all()) {
        const atom: [SemaAtom, SemaAtom] | null =
          alternative.kind === ImportSpecifierKind.Pattern && this.startsAtOwnFolder(item, alternative.prefix)
            ? [alternative.prefix, alternative.suffix]
            : null;
        if (atom === null) continue;
        reads.patterns.push(atom);
      }
    }
    sharedSortUnstableByKey(reads.paths.all(), it => this.inputs.atoms.bytes(it), boxU8sCmp);
    reads.paths.dedup((x, y) => x === y);
    sharedSortUnstableByKey(
      reads.patterns.all(),
      (it: [SemaAtom, SemaAtom]): [Bytes, Bytes] => [this.inputs.atoms.bytes(it[0]), this.inputs.atoms.bytes(it[1])],
      u8sAndU8sCmpOrd2,
    );
    reads.patterns.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
    sharedSortUnstableByKey(reads.belowWorkingFolder.all(), it => this.inputs.atoms.bytes(it), boxU8sCmp);
    reads.belowWorkingFolder.dedup((x, y) => x === y);
    return reads.moved();
  }

  /** What the reads at `operands` read, for those of which the statements of the file tell, and whether they read nothing else. */
  findExecutedReads(
    this: Pinned<TextsOfFile>,
    operands: Pinned<HashMap<ExprId, boolean, typeof OfExprId>>,
  ): HashMap<ExprId, [Pinned<Vec<SemaAtom>>, boolean], typeof OfExprId> {
    const { writtenNames: names, asked } = this;
    const executed = pinned(findExecutedAlternatives(this.inputs, names, asked, operands));
    const iterator = pinned(executed.intoIter());
    const map = pinned(HashMap.default2<ExprId, [Pinned<Vec<SemaAtom>>, boolean], typeof OfExprId>(OfExprId));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const operand = next[0];
      const found = next[1][0];
      const areAll = next[1][1];
      const paths = pinned(new Vec<u32>(64));
      for (const item of found.all()) paths.add(this.toModuleRelativePaths(item).all());
      sharedSortUnstableByKey(paths.all(), it => this.inputs.atoms.bytes(it), boxU8sCmp);
      paths.dedup((x, y) => x === y);
      map.insert(operand, [paths, areAll]);
    }
    return map.moved();
  }

  /** The paths that `value` can be, without the module's own folder. */
  findFilesNamed(this: Pinned<TextsOfFile>, value: ExprId): Vec<SemaAtom> {
    const paths = pinned(this.findModuleRelativeReads(value)).paths;
    let kept = 0;
    for (let i = 0; i < paths.length; i++) if (!isText(this.inputs.atoms.bytes(paths.room[i]), ".")) swap(paths.room, kept++, i);
    paths.length = kept;
    return paths.moved();
  }

  findModuleRelativeElements(this: Pinned<TextsOfFile>, list: ExprId): Vec<SemaAtom> {
    const { writtenNames: names, asked, ownPathQueries: others } = this;
    const found = findKnownElements(this.inputs, names, asked, others, list, this.findings);
    return found !== null ? this.toModuleRelativePaths(found) : new Vec<u32>(64);
  }

  /** Whether all that the program can do with the file object `made` is to write the whole file. */
  isWrittenAlone(this: Pinned<TextsOfFile>, made: ExprId): boolean {
    "use inline";
    return this.areAllUsesWrites(made, pinned(new Vec<u32>(64)));
  }

  /** `seen`: the names whose mentions are looked at already. */
  areAllUsesWrites(this: Pinned<TextsOfFile>, value: ExprId, seen: Pinned<Vec<SymbolId>>): boolean {
    const { hir, bound, atoms } = this.inputs;
    const parent = bound.parentOfExpr(value);
    switch (parent.kind) {
      case ParentKind.Expr: {
        const above = parent.value;
        if (fileInTypeAssertionOperand(hir, above) !== null) return this.areAllUsesWrites(above, seen);
        const parentAbove = parent.value;
        const key = fileInMemberKey(hir, parentAbove);
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const object = key[0];
          const method = getValueOfMemberKey(key[1]);
          const bytes = atoms.bytes(method);
          const writes = isText(bytes, "write") || isText(bytes, "delete") || isText(bytes, "unlink");
          return object === value && writes && this.isCallee(parentAbove);
        }
        const kind = hir.exprs[parentAbove].kind;
        if (kind.kind !== ExprKindTag.Call) return false;
        const call = kind.value;
        const callee = hir.calls[call].callee;
        const args = hir.calls[call].args;
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        const place = positionFrom(from, to, i => exprIdFrom(all[i]) === value);
        if (place === null) return false;
        const argsRange = args.range();
        const ids = hir.ids;
        const [argsRangeFrom, argsRangeTo] = argsRange;
        const count = Math.min(argsRangeTo - argsRangeFrom, place);
        if (
          anyFrom(0, count, i => {
            const it = exprIdFrom(ids[argsRangeFrom + i]);
            return hir.exprs[it].kind.kind === ExprKindTag.Spread;
          })
        ) {
          return false;
        }
        const holder = findFunction(this.inputs, callee);
        if (holder !== null && holder[0] === Holder.Bun) {
          const name = holder[1];
          if (isText(atoms.bytes(name), "write")) return place === 0;
        }
        if (holder !== null) return false;
        const parameter = this.findParameter(callee, place);
        return parameter !== null && this.isEveryMention(parameter, seen, (texts, mention, seen) => texts.areAllUsesWrites(mention, seen));
      }
      case ParentKind.VarInit: {
        const declaration = parent.value;
        const pattern = hir.varDecls[declaration].pat;
        const initializedBinding = bound.initializedBinding(pattern);
        if (initializedBinding.kind !== BindingTag.Symbol) return false;
        const name = initializedBinding.value;
        const kind = hir.pats[pattern].kind;
        return (
          kind.kind === PatKindTag.Ident && this.isEveryMention(name, seen, (texts, mention, seen) => texts.areAllUsesWrites(mention, seen))
        );
      }
      case ParentKind.FnBody:
      case ParentKind.Stmt: {
        const returningFunction = this.findReturningFunction(parent);
        const name = returningFunction !== null ? this.findOnlyName(returningFunction) : null;
        return (
          name !== null &&
          this.isEveryMention(name, seen, (texts, mention, seen2) => {
            const call = texts.findCallOf(mention);
            return call !== null && texts.areAllUsesWrites(call, seen2);
          })
        );
      }
      case ParentKind.Prop: {
        const property = parent.value;
        return this.isPropertyWrittenAlone(property, seen);
      }
      case ParentKind.MemberInit: {
        const member = parent.value;
        const key = hir.members[member].key;
        if (key.kind !== PropKeyKind.Private) return false;
        const name = key.value;
        // Another class may have a field of the same name, and `eval()` reaches each of them.
        const end = hir.exprs.length;
        const all = pinned(new Vec<u32>());
        all.reserve(end);
        for (let item = 0; item < end; item++) all.push(item);
        const left = new Pulled<u32>(all.all());
        let found: boolean = true;
        while (!!left.has()) {
          const it = left.take();
          const kind = hir.exprs[it].kind;
          let holds: boolean;
          if (kind.kind === ExprKindTag.Ident) {
            const name = kind.value;
            holds = name !== KNOWN_eval;
          } else {
            const exprId = fileInMemberKey(hir, it);
            const key = exprId !== null ? exprId[1] : null;
            holds =
              !(key !== null && equalsMemberKey(key, { kind: MemberKeyKind.PrivateName, value: name })) || this.areAllUsesWrites(it, seen);
          }
          if (!holds) {
            found = false;
            break;
          }
        }
        return found;
      }
      default:
        return false;
    }
  }

  /** `{ log: Bun.file(path) }`, held by a name that is only asked for its properties. */
  isPropertyWrittenAlone(this: Pinned<TextsOfFile>, property: PropId, seen: Pinned<Vec<SymbolId>>): boolean {
    const { hir, bound } = this.inputs;
    const literal = bound.propOwner[property];
    const key2 = hir.props[property].key;
    const kind = hir.exprs[literal].kind;
    if (!(key2.kind === PropKeyKind.Name && kind.kind === ExprKindTag.Object)) return false;
    const key = key2.value;
    const properties = kind.value;
    // A method or a getter has the object as `this`.
    const parentOfExpr = bound.parentOfExpr(literal);
    if (parentOfExpr.kind !== ParentKind.VarInit) return false;
    const declaration = parentOfExpr.value;
    const pattern = hir.varDecls[declaration].pat;
    const initializedBinding = bound.initializedBinding(pattern);
    if (initializedBinding.kind !== BindingTag.Symbol) return false;
    const name = initializedBinding.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    let found: boolean = true;
    for (let i = from; i < end; i++) {
      const it = propIdFrom(i);
      const kind = hir.props[it].kind;
      if (!(
        (kind === PropKind.Init || kind === PropKind.Shorthand) &&
        holdsFor(hir.props[it].key, key => key.kind === PropKeyKind.Name && key.value !== __proto__)
      )) {
        found = false;
        break;
      }
    }
    return (
      found &&
      hir.pats[pattern].kind.kind === PatKindTag.Ident &&
      this.isEveryMention(name, seen, (texts, mention, seen2) => {
        const parentOfExpr = bound.parentOfExpr(mention);
        if (parentOfExpr.kind !== ParentKind.Expr) return false;
        const member = parentOfExpr.value;
        const exprId = fileInMemberKey(hir, member);
        if (exprId !== null && exprId[1].kind === MemberKeyKind.Name) {
          const object = exprId[0];
          const asked = getValueOfMemberKey(exprId[1]);
          if (object === mention) {
            if (asked === key) return texts.areAllUsesWrites(member, seen2);
            return !texts.isCallee(member);
          }
        }
        return false;
      })
    );
  }

  /** Whether all that mentions `name` is known, and `isWrite` for each of them. */
  isEveryMention(
    this: Pinned<TextsOfFile>,
    name: SymbolId,
    seen: Pinned<Vec<SymbolId>>,
    isWrite: (a: Pinned<TextsOfFile>, b: ExprId, c: Pinned<Vec<SymbolId>>) => boolean,
  ): boolean {
    const { hir, bound } = this.inputs;
    if (seen.all().includes(name)) return true;
    seen.push(name);
    const bindingStability = bound.bindingStability(name);
    const isSettled =
      (bindingStability === BindingStability.Stable || bindingStability === BindingStability.NotInitializedOnce) &&
      bound.storesTo(name).length === 0;
    if (!isSettled || bound.isVisibleToEval(name) || isExported(hir, bound, name)) return false;
    const written = bound.symbol(name).name;
    const mentions = pinned(this.writtenNames.findExpressions(hir, written));
    let left = vecOf(mentions.all()).all();
    let found: boolean = true;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const it = left2[0];
      if (!(equalsBinding(bound.binding(it), { kind: BindingTag.Symbol, value: name }) && bound.isEvaluatedIdent(it))) continue;
      if (!isWrite(this, it, seen)) {
        found = false;
        break;
      }
    }
    return found;
  }

  isCallee(this: Pinned<TextsOfFile>, value: ExprId): boolean {
    return this.findCallOf(value) !== null;
  }

  findCallOf(this: Pinned<TextsOfFile>, callee: ExprId): ExprId | null {
    const hir = this.inputs.hir;
    const parentOfExpr = this.inputs.bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const above = parentOfExpr.value;
    const kind = hir.exprs[above].kind;
    const isCall = kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === callee;
    return isCall ? above : null;
  }

  findOnlyName(this: Pinned<TextsOfFile>, function_: FnId): SymbolId | null {
    "use inline";
    const { hir, bound } = this.inputs;
    const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => this.writtenNames.findExpressions(hir, name);
    return findOnlyNameOf(hir, bound, function_, findWritten, false);
  }

  /** The parameter at `place` of the function of the file that `callee` names. */
  findParameter(this: Pinned<TextsOfFile>, callee: ExprId, place: usize): SymbolId | null {
    const { hir, bound } = this.inputs;
    const callee2 = fileInSkipTypeAssertions(hir, callee);
    const kind = hir.exprs[callee2].kind;
    const binding = bound.binding(callee2);
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
    const name = binding.value;
    const function_ = bindingInitializerFunction(bound.bindingInitializer(hir, name), hir);
    if (function_ === null) return null;
    const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => this.writtenNames.findExpressions(hir, name);
    if (findOnlyNameOf(hir, bound, function_, findWritten, true) !== name) return null;
    const self2 = hir.fns[function_].params;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    const from2 = fromStart + place;
    if (from2 >= end) return null;
    const parameter = paramIdFrom(from2);
    const pattern = hir.params[parameter].pat;
    const isPlain2 = hir.pats[pattern].kind.kind === PatKindTag.Ident && (hir.params[parameter].flags & FLAGS_REST) === 0;
    return isPlain2 ? bound.declaredSymbol({ kind: DeclKind.Param, value: pattern }) : null;
  }

  /** The function whose answer is the value below `parent`. */
  findReturningFunction(this: Pinned<TextsOfFile>, parent: Parent): FnId | null {
    const { hir, bound } = this.inputs;
    let function_: FnId;
    if (parent.kind === ParentKind.FnBody) {
      function_ = parent.value;
    } else {
      if (parent.kind !== ParentKind.Stmt) return null;
      let statement: StmtId = parent.value;
      if (hir.stmts[statement].kind.kind !== StmtKindTag.Return) return null;
      for (;;) {
        const parentOfStmt = bound.parentOfStmt(statement);
        if (parentOfStmt.kind !== ParentKind.Stmt) break;
        statement = parentOfStmt.value;
      }
      const parentOfStmt = bound.parentOfStmt(statement);
      if (parentOfStmt.kind === ParentKind.FnBody) function_ = parentOfStmt.value;
      else return null;
    }
    const isPlain2 = (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
    return isPlain2 ? function_ : null;
  }

  /** Returns false if `findModuleRelativeReads()` skips a value of `value`. */
  isPathFullyKnown(this: Pinned<TextsOfFile>, value: ExprId): boolean {
    "use inline";
    const { writtenNames: names, asked } = this;
    return isFullyKnown(this.inputs, names, asked, value, this.findings);
  }

  /** `value` is the specifier of a load. A string that does not start at a folder is resolved as by `require()`. */
  findKnownLoadNames(this: Pinned<TextsOfFile>, value: ExprId): Vec<SemaAtom> {
    const { writtenNames: names, asked } = this;
    const found = findKnownLoadNames(this.inputs, names, asked, value, this.findings);
    if (found === null) return new Vec<u32>(64);
    if (found.resolvedForm !== null || found.startAtOwnDirectory) return this.toModuleRelativePaths(found);
    const all = found.alternatives.all();
    const vec = pinned(new Vec<u32>(64));
    for (const item of all) {
      const atom = item.kind === ImportSpecifierKind.Constant && !found.isFromDataFile ? item.value : null;
      if (atom === null) continue;
      vec.push(atom);
    }
    return vec.moved();
  }

  /** The name of the function that has the parameter. */
  findFunctionOf(this: Pinned<TextsOfFile>, open: OpenParameter): SymbolId | null {
    const { hir, bound } = this.inputs;
    const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => this.writtenNames.findExpressions(hir, name);
    const parameterKeyPath = findParameterKeyPath(hir, bound, open.mention);
    if (parameterKeyPath === null) return null;
    const function_ = parameterKeyPath[0];
    return findOnlyNameOf(hir, bound, function_, findWritten, true);
  }

  /** `open` is the parameter that `value` depends on. */
  findCallerRelativeReads(this: Pinned<TextsOfFile>, value: ExprId, open: OpenParameter, isQuery: boolean): Vec<CallerRelativeRead> {
    const { hir, bound } = this.inputs;
    const mention = open.mention;
    const { writtenNames: names, asked } = this;
    const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => names.findExpressions(hir, name);
    const parameter = findParameterKeyPath(hir, bound, mention);
    let function_2: [SymbolId, u32, Pinned<Vec<SemaAtom>>] | null;
    if (parameter !== null) {
      const f = ([function_, place, path]: [FnId, usize, Pinned<Vec<SemaAtom>>]): [SymbolId, u32, Pinned<Vec<SemaAtom>>] | null => {
        const name = findOnlyNameOf(hir, bound, function_, findWritten, true);
        if (name === null) return null;
        return [name, place >>> 0, path];
      };
      function_2 = f(parameter);
    } else {
      function_2 = null;
    }
    if (function_2 === null) return new Vec<CallerRelativeRead>(64);
    const [function_, place, path] = function_2;
    const parentOfExpr = bound.parentOfExpr(mention);
    let memberRead: SemaAtom | null;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const member = parentOfExpr.value;
      const key = fileInMemberKey(hir, member);
      done2: {
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const object = key[0];
          const name = getValueOfMemberKey(key[1]);
          if (object === mention) {
            memberRead = name;
            break done2;
          }
        }
        memberRead = null;
      }
    } else {
      memberRead = null;
    }
    const memberRead2 = memberRead ?? open.destructuredKey;
    let property: u32 | null;
    let memberRead3: u32 | null;
    if (path.length === 0) {
      property = memberRead2;
      memberRead3 = memberRead2;
    } else if (path.length === 1) {
      const destructuredKey = path.room[0];
      property = destructuredKey;
      memberRead3 = null;
    } else {
      return new Vec<CallerRelativeRead>(64);
    }
    const isDestructuringSource = (written: ExprId): boolean => {
      const parentOfExpr = bound.parentOfExpr(written);
      if (parentOfExpr.kind === ParentKind.VarInit) {
        const declaration = parentOfExpr.value;
        const kind = hir.pats[hir.varDecls[declaration].pat].kind;
        if (kind.kind === PatKindTag.Object) {
          const properties = kind.value;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          return !anyFrom(from, end, i => hir.patProps[patPropIdFrom(i)].isRest);
        }
        return false;
      }
      return false;
    };
    const binding = bound.binding(mention);
    if (memberRead3 !== null && binding.kind === BindingTag.Symbol) {
      const parameter = binding.value;
      const name = bound.symbol(parameter).name;
      if (!isOnlyReadByMember(hir, bound, parameter, name, isDestructuringSource)) return new Vec<CallerRelativeRead>(64);
    }
    const inputs = this.inputs;
    const found = findCallerRelativeAlternatives(inputs, names, asked, value, mention, memberRead3, this.findings);
    const paths = found !== null ? pinned(this.toModuleRelativePaths(found)) : pinned(new Vec<u32>(64));
    const all = paths.all();
    const vec = pinned(new Vec<CallerRelativeRead>(64));
    vec.reserve(all.length);
    for (const item of all) vec.push(new CallerRelativeRead(function_, place, property, /* path */ item, isQuery));
    return vec.moved();
  }

  writesSecondOperandIntoFile(this: Pinned<TextsOfFile>, callee: ExprId): boolean {
    const function_ = findFunction(this.inputs, callee) ?? findWritingDefault(this.inputs, callee);
    if (function_ === null) return false;
    const [holder, name] = function_;
    const bytes = this.inputs.atoms.bytes(name);
    if (
      (holder === Holder.Fs &&
        (isText(bytes, "writeFile") || isText(bytes, "writeFileSync") || isText(bytes, "appendFile") || isText(bytes, "appendFileSync"))) ||
      (holder === Holder.FsPromises && (isText(bytes, "writeFile") || isText(bytes, "appendFile"))) ||
      (holder === Holder.Bun && isText(bytes, "write"))
    )
      return true;
    return false;
  }
}

export function findTextsOfExports(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  fold: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  atoms: Pinned<Interner>,
): Vec<ExportedText> {
  const textsOfFile = pinned(TextsOfFile.new(hir, bound, decisions, fold, file, atoms));
  const exports = bound.table(bound.symbol(bound.fileSymbol).exports);
  const all = pinned(new Vec<ExportedText>());
  for (const export2 of exports) {
    const f = ([export_, symbol]: [SemaAtom, SymbolId]): ExportedText | null => {
      const valueOfExport = findValueOfExport(hir, bound, symbol);
      if (valueOfExport === null) return null;
      const value = fileInSkipTypeAssertions(hir, valueOfExport);
      const kind = hir.exprs[value].kind;
      const mayBeText = !(
        kind.kind === ExprKindTag.Fn ||
        kind.kind === ExprKindTag.Class ||
        kind.kind === ExprKindTag.Object ||
        kind.kind === ExprKindTag.Array
      );
      if (!mayBeText) return null;
      const atom = textsOfFile.find(value);
      if (atom === null) return null;
      const [text, startsAtOwnDirectory] = atom;
      return new ExportedText(export_, text, startsAtOwnDirectory);
    };
    const exportedText = f(export2);
    if (exportedText === null) continue;
    all.push(exportedText);
  }
  return all.moved();
}

export function writeFromOtherFolder(text: Bytes, folder: Bytes, other: Bytes): Pinned<Buf> | null {
  const whole = pinned(new Vec<Bytes>());
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(folder, given => given === ch("/"), false);
  const split: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(text, given => given === ch("/"), false);
  for (let part = iterator.next_2(); part !== null; part = iterator.next_2()) {
    if (!(part.length === 0 || (part.length === 1 && part[0] === ch(".")))) {
      if (isText(part, "..")) {
        const bytes = whole.length > 0 ? whole.pop() : null;
        if (bytes === null) return null;
      } else {
        whole.push(part);
      }
    }
  }
  for (let part = split.next_2(); part !== null; part = split.next_2()) {
    if (!(part.length === 0 || (part.length === 1 && part[0] === ch(".")))) {
      if (isText(part, "..")) {
        const bytes = whole.length > 0 ? whole.pop() : null;
        if (bytes === null) return null;
      } else {
        whole.push(part);
      }
    }
  }
  const iterator2: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(other, given => given === ch("/"), false);
  const other2 = pinned(new Vec<Bytes>());
  for (let next = iterator2.next_2(); next !== null; next = iterator2.next_2()) {
    if (next.length === 0) continue;
    other2.push(next);
  }
  const bytess = whole.all();
  const bytess2 = other2.all();
  const count = Math.min(bytess.length, bytess2.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = bytess[i];
    const b = bytess2[i];
    if (!isSame(a, b)) break;
    count2++;
  }
  const written = pinned(Buf.ofText("."));
  const end = other2.length;
  for (let i = count2; i < end; i++) written.addShort(0x2e2e2fn, 3);
  for (let i = count2; i < whole.length; i++) {
    const part = whole.room[i];
    written.push(ch("/"));
    written.add(part);
  }
  return written;
}

export function writeStartFromOtherFolder(start: Bytes, folder: Bytes, other: Bytes): Pinned<Buf> | null {
  const slash = immutableLastIndexOfChar(start, ch("/"));
  if (slash === null) return null;
  const written = writeFromOtherFolder(cut(start, 0, slash), folder, other);
  if (written === null) return null;
  written.add(cut(start, slash));
  return written;
}

/** `list.find(fs.existsSync)`: returns `list`, whose elements a function of `node:fs` is handed, and whether it only asks about them. */
export function findListIteratedByRead(inputs: Pinned<ScanInputs>, callee: ExprId, args: IdList<ExprId>): [ExprId, boolean] | null {
  const { hir, atoms } = inputs;
  const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, callee));
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const list = key[0];
  const walk = getValueOfMemberKey(key[1]);
  const range = args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const handed = fileInSkipTypeAssertions(hir, exprIdFrom(ids[rangeFrom]));
  const kind = hir.exprs[handed].kind;
  let isLiteral: boolean;
  switch (kind.kind) {
    case ExprKindTag.Fn:
    case ExprKindTag.String:
    case ExprKindTag.Number:
    case ExprKindTag.Object:
    case ExprKindTag.Array:
      isLiteral = true;
      break;
    default:
      isLiteral = false;
  }
  // Almost every callback is written in place.
  if (isLiteral || !isListWalk(atoms.bytes(walk))) return null;
  const holder = findFunction(inputs, handed);
  if (holder === null) return null;
  if (holder[0] !== Holder.Fs) return null;
  const function_ = holder[1];
  const atomsFunction = atoms.bytes(function_);
  return isFsReadFunction(atomsFunction) ? [list, isFsQueryFunction(atomsFunction)] : null;
}

export class FilePathOperands implements Value {
  constructor(
    readonly changed: Inline<Pinned<Vec<[ChangedPath, ImportedFileChanger | null]>>>,
    public mayCallAnotherFunction: boolean,
    public read: ExprId | null,
    /** The call doesn't read the contents of `read`. */
    public isQuery: boolean,
    public listed: ExprId | null,
    public created: ExprId | null,
    /** The path of the file object that the call makes. */
    public made: ExprId | null,
    /** It becomes the working directory. */
    public entered: ExprId | null,
  ) {}

  static default(): FilePathOperands {
    "use inline";
    return new FilePathOperands(
      new Vec<[ChangedPath, ImportedFileChanger | null]>(88),
      /* mayCallAnotherFunction */ false,
      /* read */ null,
      /* isQuery */ false,
      /* listed */ null,
      /* created */ null,
      /* made */ null,
      /* entered */ null,
    );
  }

  isEmpty(this: Pinned<FilePathOperands>): boolean {
    "use inline";
    return (
      this.changed.length === 0 &&
      this.read === null &&
      this.listed === null &&
      this.created === null &&
      this.made === null &&
      this.entered === null
    );
  }
}

/** What `callee` calls, and with which arguments: `fs.readFileSync.call(fs, path)` calls `fs.readFileSync` with what follows the first argument. */
function findCalled(inputs: Pinned<ScanInputs>, callee: ExprId, args: IdList<ExprId>): [ExprId, IdList<ExprId>] {
  const { hir, atoms } = inputs;
  const callee2 = skipToCalled(hir, callee);
  const key = fileInMemberKey(hir, callee2);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return [callee2, args];
  const function_ = key[0];
  const method = getValueOfMemberKey(key[1]);
  const function2 = skipToCalled(hir, function_);
  const bytes = atoms.bytes(method);
  if (isText(bytes, "call") && args.len > 0) {
    const operand = fileInIdAt(hir, args, 0);
    if (hir.exprs[operand].kind.kind !== ExprKindTag.Spread) return [function2, IdList.new((args.start + 1) >>> 0, (args.len - 1) >>> 0)];
  }
  if (isText(bytes, "apply") && args.len === 2) {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, fileInIdAt(hir, args, 1))].kind;
    if (kind.kind === ExprKindTag.Array) {
      const passed = kind.value;
      return [function2, passed];
    }
    return [callee2, args];
  }
  return [callee2, args];
}

/** `(0, fs.readFile)(..)` calls what `fs.readFile(..)` calls. */
export function skipToCalled(hir: Pinned<FileInInArena>, callee: ExprId): ExprId {
  let callee2: ExprId = fileInSkipTypeAssertions(hir, callee);
  for (;;) {
    const kind = hir.exprs[callee2].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
    callee2 = fileInSkipTypeAssertions(hir, kind.right);
  }
  return callee2;
}

export function findFilePathOperands(inputs: Pinned<ScanInputs>, callee: ExprId, args: IdList<ExprId>): Pinned<FilePathOperands> | null {
  const { hir, atoms } = inputs;
  const [callee2, args2]: [ExprId, IdList<ExprId>] = findCalled(inputs, callee, args);
  const key = fileInMemberKey(hir, callee2);
  let writtenName: Bytes | null;
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const name = getValueOfMemberKey(key[1]);
    writtenName = atoms.bytes(name);
  } else {
    if (key !== null) return null;
    writtenName = null;
  }
  const list = hir.importedFileChangers;
  const mayBeOfOtherFile = (list !== null ? list.all() : []).length !== 0;
  let holds = !mayBeOfOtherFile;
  if (holds) {
    if (writtenName !== null) {
      const name: Bytes | null = writtenName;
      holds = !(
        operandsChangedByFunctionOfFs(name).length !== 0 ||
        isMethodOfFileThatChangesIt(name) ||
        isFsReadFunction(name) ||
        isFsListingFunction(name) ||
        isFsGlobFunction(name) ||
        isGlobMethod(name) ||
        isFileReadMethod(name) ||
        isFsFolderCreator(name) ||
        isText(name, "open") ||
        isText(name, "openSync") ||
        isText(name, "file") ||
        isText(name, "fetch") ||
        isText(name, "loadEnvFile") ||
        isText(name, "chdir")
      );
    } else {
      holds = false;
    }
  }
  if (holds) return null;
  if (writtenName === null) {
    const kind = hir.exprs[callee2].kind;
    if (!(kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Call)) return null;
  }
  const found = pinned(FilePathOperands.default());
  const kind = hir.exprs[callee2].kind as ExprKind;
  const mayBeChdir =
    kind.kind === ExprKindTag.Ident ? isText(atoms.bytes(kind.value), "chdir") : writtenName !== null && isText(writtenName, "chdir");
  if (mayBeOfOtherFile) {
    for (const called of findFunctionsOfOtherFilesCalled(inputs, callee2).all()) {
      const reach: Reach = (called.reachesBelow as boolean) ? { kind: ReachKind.Below } : { kind: ReachKind.File };
      const place = called.place;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return hir.exprs[operand].kind.kind === ExprKindTag.Spread;
      });
      let given: ExprId | null;
      if (x) {
        given = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        given = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      let changedPath: [ChangedPath, ImportedFileChanger | null] | null;
      if (given !== null) {
        const path: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
        const reach2 = reach as Reach;
        let reachesBelow: boolean;
        switch (reach2.kind) {
          case ReachKind.File:
            reachesBelow = false;
            break;
          case ReachKind.Below:
            reachesBelow = true;
            break;
          case ReachKind.BelowIfRecursive: {
            const options = reach2.value;
            const range = args2.range();
            const ids = hir.ids;
            const [rangeFrom, to] = range;
            const count = Math.min(to - rangeFrom, options + 1);
            const x = anyFrom(0, count, i => {
              const operand = exprIdFrom(ids[rangeFrom + i]);
              return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
            });
            let exprId: ExprId | null;
            if (x) {
              exprId = null;
            } else {
              const [from2, to]: [usize, usize] = args2.range();
              const range = args2.range();
              const ids = hir.ids;
              const [rangeFrom, rangeTo] = range;
              const from3 = rangeFrom + options;
              exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
            }
            if (exprId !== null) {
              const options = exprId as u32;
              reachesBelow = maySayRecursive(inputs, options);
            } else {
              const range = args2.range();
              const ids = hir.ids;
              const [rangeFrom, to] = range;
              reachesBelow = anyFrom(rangeFrom, to, i => {
                const operand = exprIdFrom(ids[i]);
                return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
              });
            }
            break;
          }
        }
        const changed: ChangedPath = new ChangedPath(given, path, reachesBelow);
        changedPath = [changed, called];
      } else {
        changedPath = null;
      }
      if (changedPath !== null) found.changed.push(changedPath);
    }
    let holds = found.changed.length !== 0;
    if (!holds) {
      if (writtenName !== null) {
        const name: Bytes | null = writtenName;
        holds = !(
          operandsChangedByFunctionOfFs(name).length !== 0 ||
          isMethodOfFileThatChangesIt(name) ||
          isFsReadFunction(name) ||
          isFsListingFunction(name) ||
          isFsGlobFunction(name) ||
          isGlobMethod(name) ||
          isFileReadMethod(name) ||
          isFsFolderCreator(name) ||
          isText(name, "open") ||
          isText(name, "openSync") ||
          isText(name, "file") ||
          isText(name, "fetch") ||
          isText(name, "loadEnvFile") ||
          isText(name, "chdir")
        );
      } else {
        holds = false;
      }
    }
    if (holds) return found;
  }
  const holder = findFunction(inputs, callee2);
  if (holder !== null && (holder[0] === Holder.Fs || holder[0] === Holder.FsPromises)) {
    const name = holder[1];
    const atomsName = atoms.bytes(name);
    for (const item of operandsChangedByFunctionOfFs(atomsName)) {
      const f = ([place, reach]: [usize, Reach]): [ChangedPath, ImportedFileChanger | null] | null => {
        const range = args2.range();
        const ids = hir.ids;
        const [from, to] = range;
        const count = Math.min(to - from, place + 1);
        const x = anyFrom(0, count, i => {
          const operand = exprIdFrom(ids[from + i]);
          return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
        });
        let exprId: ExprId | null;
        if (x) {
          exprId = null;
        } else {
          const [from2, to]: [usize, usize] = args2.range();
          const range = args2.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          const from3 = rangeFrom + place;
          exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
        }
        const target = exprId;
        if (target === null) return null;
        const path: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
        const reach2 = reach as Reach;
        let reachesBelow: boolean;
        switch (reach2.kind) {
          case ReachKind.File:
            reachesBelow = false;
            break;
          case ReachKind.Below:
            reachesBelow = true;
            break;
          case ReachKind.BelowIfRecursive: {
            const options = reach2.value;
            const range = args2.range();
            const ids = hir.ids;
            const [rangeFrom, to] = range;
            const count = Math.min(to - rangeFrom, options + 1);
            const x = anyFrom(0, count, i => {
              const operand = exprIdFrom(ids[rangeFrom + i]);
              return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
            });
            let exprId: ExprId | null;
            if (x) {
              exprId = null;
            } else {
              const [from2, to]: [usize, usize] = args2.range();
              const range = args2.range();
              const ids = hir.ids;
              const [rangeFrom, rangeTo] = range;
              const from3 = rangeFrom + options;
              exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
            }
            if (exprId !== null) {
              const options = exprId as u32;
              reachesBelow = maySayRecursive(inputs, options);
            } else {
              const range = args2.range();
              const ids = hir.ids;
              const [rangeFrom, to] = range;
              reachesBelow = anyFrom(rangeFrom, to, i => {
                const operand = exprIdFrom(ids[i]);
                return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
              });
            }
            break;
          }
        }
        const changed: ChangedPath = new ChangedPath(target, path, reachesBelow);
        return [changed, null];
      };
      const changedPath = f(item);
      if (changedPath === null) continue;
      found.changed.push(changedPath);
    }
    const opens = isText(atomsName, "open") || isText(atomsName, "openSync");
    let reads: boolean;
    if (isText(atomsName, "copyFile") || isText(atomsName, "copyFileSync")) {
      reads = true;
    } else if (isText(atomsName, "open") || isText(atomsName, "openSync")) {
      const place = 1 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      reads = opensForReading(inputs, target);
    } else if (isText(atomsName, "access") || isText(atomsName, "accessSync")) {
      const place = 1 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      reads = checksReadAccess(inputs, target);
    } else {
      reads = isFsReadFunction(atomsName);
    }
    if (isFsFolderCreator(atomsName)) {
      const place = 0 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      found.created = target as u32 | null;
    }
    let holds = opens;
    if (holds) {
      const place = 1 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      holds = opensForWriting(inputs, target);
    }
    if (holds) {
      const place = 0 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      let changedPath: [ChangedPath, ImportedFileChanger | null] | null;
      if (target !== null) {
        const path: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
        const reach: Reach = { kind: ReachKind.File };
        const reach2 = reach as Reach;
        let reachesBelow: boolean;
        switch (reach2.kind) {
          case ReachKind.File:
            reachesBelow = false;
            break;
          case ReachKind.Below:
            reachesBelow = true;
            break;
          case ReachKind.BelowIfRecursive: {
            const options = reach2.value;
            const range = args2.range();
            const ids = hir.ids;
            const [rangeFrom, to] = range;
            const count = Math.min(to - rangeFrom, options + 1);
            const x = anyFrom(0, count, i => {
              const operand = exprIdFrom(ids[rangeFrom + i]);
              return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
            });
            let exprId: ExprId | null;
            if (x) {
              exprId = null;
            } else {
              const [from2, to]: [usize, usize] = args2.range();
              const range = args2.range();
              const ids = hir.ids;
              const [rangeFrom, rangeTo] = range;
              const from3 = rangeFrom + options;
              exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
            }
            if (exprId !== null) {
              const options = exprId as u32;
              reachesBelow = maySayRecursive(inputs, options);
            } else {
              const range = args2.range();
              const ids = hir.ids;
              const [rangeFrom, to] = range;
              reachesBelow = anyFrom(rangeFrom, to, i => {
                const operand = exprIdFrom(ids[i]);
                return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
              });
            }
            break;
          }
        }
        const changed = new ChangedPath(target, path, reachesBelow);
        changedPath = [changed, null];
      } else {
        changedPath = null;
      }
      if (changedPath !== null) found.changed.push(changedPath);
    } else if (reads) {
      const place = 0 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      found.read = target as u32 | null;
      found.isQuery = isFsQueryFunction(atomsName);
    } else if (isFsListingFunction(atomsName) || isText(atomsName, "cp") || isText(atomsName, "cpSync")) {
      const place = 0 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      found.listed = target as u32 | null;
    } else if (isFsGlobFunction(atomsName)) {
      const place = 1 as usize;
      const range = args2.range();
      const ids = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, place + 1);
      const x = anyFrom(0, count, i => {
        const operand = exprIdFrom(ids[from + i]);
        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
      });
      let exprId: ExprId | null;
      if (x) {
        exprId = null;
      } else {
        const [from2, to]: [usize, usize] = args2.range();
        const range = args2.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from3 = rangeFrom + place;
        exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
      }
      const target = exprId;
      const folder =
        target !== null ? (hir.exprs[fileInSkipTypeAssertions(hir, target as u32)].kind.kind === ExprKindTag.Object ? target : null) : null;
      found.listed = folder !== null ? findScannedFolder(inputs, folder) : null;
    }
  } else if (holder !== null && holder[0] === Holder.Bun && isText(atoms.bytes(holder[1]), "write")) {
    const place = 0 as usize;
    const range = args2.range();
    const ids = hir.ids;
    const [from, to] = range;
    const count = Math.min(to - from, place + 1);
    const x = anyFrom(0, count, i => {
      const operand = exprIdFrom(ids[from + i]);
      return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
    });
    let exprId: ExprId | null;
    if (x) {
      exprId = null;
    } else {
      const [from2, to]: [usize, usize] = args2.range();
      const range = args2.range();
      const ids = hir.ids;
      const [rangeFrom, rangeTo] = range;
      const from3 = rangeFrom + place;
      exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
    }
    const target = exprId;
    const path = target !== null ? findPathOfFileObject(inputs, target) : null;
    const operand = path ?? target;
    if (operand !== null) {
      const path: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
      const reach: Reach = { kind: ReachKind.File };
      const reach2 = reach as Reach;
      let reachesBelow: boolean;
      switch (reach2.kind) {
        case ReachKind.File:
          reachesBelow = false;
          break;
        case ReachKind.Below:
          reachesBelow = true;
          break;
        case ReachKind.BelowIfRecursive: {
          const options = reach2.value;
          const range = args2.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          const count = Math.min(to - rangeFrom, options + 1);
          const x = anyFrom(0, count, i => {
            const operand = exprIdFrom(ids[rangeFrom + i]);
            return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
          });
          let exprId: ExprId | null;
          if (x) {
            exprId = null;
          } else {
            const [from2, to]: [usize, usize] = args2.range();
            const range = args2.range();
            const ids = hir.ids;
            const [rangeFrom, rangeTo] = range;
            const from3 = rangeFrom + options;
            exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
          }
          if (exprId !== null) {
            const options = exprId as u32;
            reachesBelow = maySayRecursive(inputs, options);
          } else {
            const range = args2.range();
            const ids = hir.ids;
            const [rangeFrom, to] = range;
            reachesBelow = anyFrom(rangeFrom, to, i => {
              const operand = exprIdFrom(ids[i]);
              return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
            });
          }
          break;
        }
      }
      const changed = new ChangedPath(operand, path, reachesBelow);
      const changedPath: [ChangedPath, ImportedFileChanger | null] | null = [changed, null];
      if (changedPath !== null) found.changed.push(changedPath);
    }
  } else if (holder !== null && holder[0] === Holder.Bun && isText(atoms.bytes(holder[1]), "file")) {
    const place = 0 as usize;
    const range = args2.range();
    const ids = hir.ids;
    const [from, to] = range;
    const count = Math.min(to - from, place + 1);
    const x = anyFrom(0, count, i => {
      const operand = exprIdFrom(ids[from + i]);
      return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
    });
    let exprId: ExprId | null;
    if (x) {
      exprId = null;
    } else {
      const [from2, to]: [usize, usize] = args2.range();
      const range = args2.range();
      const ids = hir.ids;
      const [rangeFrom, rangeTo] = range;
      const from3 = rangeFrom + place;
      exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
    }
    const target = exprId;
    found.made = target as u32 | null;
  } else {
    done4: {
      if ((holder !== null && holder[0] === Holder.Bun) || holder === null) {
        const place = 0 as usize;
        const range = args2.range();
        const all = hir.ids;
        const [from, to] = range;
        const count = Math.min(to - from, place + 1);
        const x = anyFrom(0, count, i => {
          const operand = exprIdFrom(all[from + i]);
          return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
        });
        let exprId: ExprId | null;
        if (x) {
          exprId = null;
        } else {
          const [from2, to]: [usize, usize] = args2.range();
          const range = args2.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          const from3 = rangeFrom + place;
          exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
        }
        const target = exprId;
        if (readsOwnFile(inputs, callee2, target)) {
          const place = 0 as usize;
          const range = args2.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          const count = Math.min(to - rangeFrom, place + 1);
          const x = anyFrom(0, count, i => {
            const operand = exprIdFrom(ids[rangeFrom + i]);
            return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
          });
          let exprId: ExprId | null;
          if (x) {
            exprId = null;
          } else {
            const [from2, to]: [usize, usize] = args2.range();
            const range = args2.range();
            const ids = hir.ids;
            const [rangeFrom, rangeTo] = range;
            const from3 = rangeFrom + place;
            exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
          }
          const options = exprId;
          found.read = options as u32 | null;
          break done4;
        }
      }
      if (!(holder !== null && holder[0] === Holder.Bun)) {
        if (holder === null && mayBeChdir && isProcessFunction(inputs, callee2, letters("chdir"))) {
          const place = 0 as usize;
          const range = args2.range();
          const all = hir.ids;
          const [from, to] = range;
          const count = Math.min(to - from, place + 1);
          const x = anyFrom(0, count, i => {
            const operand = exprIdFrom(all[from + i]);
            return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
          });
          let exprId: ExprId | null;
          if (x) {
            exprId = null;
          } else {
            const [from2, to]: [usize, usize] = args2.range();
            const range = args2.range();
            const ids = hir.ids;
            const [rangeFrom, rangeTo] = range;
            const from3 = rangeFrom + place;
            exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
          }
          const target = exprId;
          found.listed = target as u32 | null;
          found.entered = found.listed;
        } else {
          const writingDefault = findWritingDefault(inputs, callee2);
          if (writingDefault !== null && writingDefault[0] === Holder.Bun) {
            const place = 0 as usize;
            const range = args2.range();
            const all = hir.ids;
            const [from, to] = range;
            const count = Math.min(to - from, place + 1);
            const x = anyFrom(0, count, i => {
              const operand = exprIdFrom(all[from + i]);
              return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
            });
            let exprId: ExprId | null;
            if (x) {
              exprId = null;
            } else {
              const [from2, to]: [usize, usize] = args2.range();
              const range = args2.range();
              const ids = hir.ids;
              const [rangeFrom, rangeTo] = range;
              const from3 = rangeFrom + place;
              exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
            }
            const target = exprId;
            const path = target !== null ? findPathOfFileObject(inputs, target) : null;
            const operand = path ?? target;
            if (operand !== null) {
              const path: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
              const reach: Reach = { kind: ReachKind.File };
              const reach2 = reach as Reach;
              let reachesBelow: boolean;
              switch (reach2.kind) {
                case ReachKind.File:
                  reachesBelow = false;
                  break;
                case ReachKind.Below:
                  reachesBelow = true;
                  break;
                case ReachKind.BelowIfRecursive: {
                  const options = reach2.value;
                  const range = args2.range();
                  const ids = hir.ids;
                  const [rangeFrom, to] = range;
                  const count = Math.min(to - rangeFrom, options + 1);
                  const x = anyFrom(0, count, i => {
                    const operand = exprIdFrom(ids[rangeFrom + i]);
                    return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
                  });
                  let exprId: ExprId | null;
                  if (x) {
                    exprId = null;
                  } else {
                    const [from2, to]: [usize, usize] = args2.range();
                    const range = args2.range();
                    const ids = hir.ids;
                    const [rangeFrom, rangeTo] = range;
                    const from3 = rangeFrom + options;
                    exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
                  }
                  if (exprId !== null) {
                    const options = exprId as u32;
                    reachesBelow = maySayRecursive(inputs, options);
                  } else {
                    const range = args2.range();
                    const ids = hir.ids;
                    const [rangeFrom, to] = range;
                    reachesBelow = anyFrom(rangeFrom, to, i => {
                      const operand = exprIdFrom(ids[i]);
                      return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
                    });
                  }
                  break;
                }
              }
              const changed = new ChangedPath(operand, path, reachesBelow);
              const changedPath: [ChangedPath, ImportedFileChanger | null] | null = [changed, null];
              if (changedPath !== null) found.changed.push(changedPath);
            }
          } else if (writingDefault !== null) {
            const name = writingDefault[1];
            for (const item of operandsChangedByFunctionOfFs(atoms.bytes(name))) {
              const f = ([place, reach]: [usize, Reach]): [ExprId, Reach] | null => {
                const range = args2.range();
                const ids = hir.ids;
                const [from, to] = range;
                const count = Math.min(to - from, place + 1);
                const x = anyFrom(0, count, i => {
                  const operand = exprIdFrom(ids[from + i]);
                  return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
                });
                let exprId: ExprId | null;
                if (x) {
                  exprId = null;
                } else {
                  const [from2, to]: [usize, usize] = args2.range();
                  const range = args2.range();
                  const ids = hir.ids;
                  const [rangeFrom, rangeTo] = range;
                  const from3 = rangeFrom + place;
                  exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
                }
                if (exprId === null) return null;
                return [exprId, reach];
              };
              const it = f(item);
              if (it === null) continue;
              const operand = it[0];
              const path: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
              const reach = it[1];
              const reach2 = reach as Reach;
              let reachesBelow: boolean;
              switch (reach2.kind) {
                case ReachKind.File:
                  reachesBelow = false;
                  break;
                case ReachKind.Below:
                  reachesBelow = true;
                  break;
                case ReachKind.BelowIfRecursive: {
                  const options = reach2.value;
                  const range = args2.range();
                  const ids = hir.ids;
                  const [from, to] = range;
                  const count = Math.min(to - from, options + 1);
                  const x = anyFrom(0, count, i => {
                    const operand = exprIdFrom(ids[from + i]);
                    return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
                  });
                  let exprId: ExprId | null;
                  if (x) {
                    exprId = null;
                  } else {
                    const [from2, to]: [usize, usize] = args2.range();
                    const range = args2.range();
                    const ids = hir.ids;
                    const [rangeFrom, rangeTo] = range;
                    const from3 = rangeFrom + options;
                    exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
                  }
                  if (exprId !== null) {
                    const options = exprId as u32;
                    reachesBelow = maySayRecursive(inputs, options);
                  } else {
                    const range = args2.range();
                    const ids = hir.ids;
                    const [rangeFrom, to] = range;
                    reachesBelow = anyFrom(rangeFrom, to, i => {
                      const operand = exprIdFrom(ids[i]);
                      return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
                    });
                  }
                  break;
                }
              }
              const changed: ChangedPath = new ChangedPath(operand, path, reachesBelow);
              found.changed.push([changed, null]);
            }
          }
          found.mayCallAnotherFunction = found.changed.length !== 0;
          const key = fileInMemberKey(hir, callee2);
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const object = key[0];
            const name = getValueOfMemberKey(key[1]);
            const atomsName = atoms.bytes(name);
            if (isMethodOfFileThatChangesIt(atomsName)) {
              const path = findPathOfFileObject(inputs, object);
              let changedPath: [ChangedPath, ImportedFileChanger | null] | null;
              if (path !== null) {
                const importSpecifier: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
                const reach: Reach = { kind: ReachKind.File };
                const reach2 = reach as Reach;
                let reachesBelow: boolean;
                switch (reach2.kind) {
                  case ReachKind.File:
                    reachesBelow = false;
                    break;
                  case ReachKind.Below:
                    reachesBelow = true;
                    break;
                  case ReachKind.BelowIfRecursive: {
                    const options = reach2.value;
                    const range = args2.range();
                    const all = hir.ids;
                    const [from, to] = range;
                    const count = Math.min(to - from, options + 1);
                    const x = anyFrom(0, count, i => {
                      const operand = exprIdFrom(all[from + i]);
                      return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
                    });
                    let exprId: ExprId | null;
                    if (x) {
                      exprId = null;
                    } else {
                      const [from2, to]: [usize, usize] = args2.range();
                      const range = args2.range();
                      const ids = hir.ids;
                      const [rangeFrom, rangeTo] = range;
                      const from3 = rangeFrom + options;
                      exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
                    }
                    if (exprId !== null) {
                      const options = exprId as u32;
                      reachesBelow = maySayRecursive(inputs, options);
                    } else {
                      const range = args2.range();
                      const ids = hir.ids;
                      const [rangeFrom, to] = range;
                      reachesBelow = anyFrom(rangeFrom, to, i => {
                        const operand = exprIdFrom(ids[i]);
                        return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
                      });
                    }
                    break;
                  }
                }
                const changed = new ChangedPath(path, importSpecifier, reachesBelow);
                changedPath = [changed, null];
              } else {
                changedPath = null;
              }
              if (changedPath !== null) found.changed.push(changedPath);
            } else if (isFileReadMethod(atomsName)) {
              found.read = findPathOfFileObject(inputs, object);
            } else if (isGlobMethod(atomsName) && isGlob(inputs, object)) {
              const place = 0 as usize;
              const range = args2.range();
              const all = hir.ids;
              const [from, to] = range;
              const count = Math.min(to - from, place + 1);
              const x = anyFrom(0, count, i => {
                const operand = exprIdFrom(all[from + i]);
                return (hir.exprs[operand].kind as ExprKind).kind === ExprKindTag.Spread;
              });
              let exprId: ExprId | null;
              if (x) {
                exprId = null;
              } else {
                const [from2, to]: [usize, usize] = args2.range();
                const range = args2.range();
                const ids = hir.ids;
                const [rangeFrom, rangeTo] = range;
                const from3 = rangeFrom + place;
                exprId = from3 < rangeTo ? exprIdFrom(ids[from3]) : null;
              }
              found.listed = exprId !== null ? findScannedFolder(inputs, exprId) : null;
            }
          }
        }
      }
    }
  }
  return !found.isEmpty() ? found : null;
}
