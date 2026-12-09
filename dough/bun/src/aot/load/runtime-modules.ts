"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, endsWith, isSame, kept, startsWith } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, letters, storeLatin1, subarray } from "dough";
import { MODULE_FLAGS_IS_PUBLIC } from "../builtins/table/entries.ts";
import { HOST_ROOT } from "./index.ts";
import { FILES } from "../prelude/index.ts";
import { Target } from "../../ast/target.ts";
import { Archive, type Manifest, type PartSeenByEveryFile, VIRTUAL_ROOT } from "../../builtin-sources/index.ts";
import { IS_MAC } from "../../bun-core/env.ts";
import { immutableLastIndexOfChar, indexOf, indexOfCharUsize, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { zStrFromSliceWithNul } from "../../bun-core/util.ts";
import {
  type RuntimeFunction,
  type RuntimeModule,
  runtimeModuleFromRegistryId,
  runtimeModuleRegistryId,
} from "../../codegen/aot-builtin-ids.ts";
import { moduleBySpecifier, moduleData, runtimeFunction } from "../../codegen/aot-builtin-table.ts";
import { OfBuf } from "../../common/manuals.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { getenvZ } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap, Keys, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { Alias, BUN_ALIASES, HardcodedModule, hardcodedmodulemapGet } from "../../resolve-builtins/hardcoded-module.ts";
import type { HostModuleId } from "../../sema/program/code-graph.ts";
import { ancestors, parentDirectory } from "../../sema/resolve.ts";
import { type HostResolution, HostResolutionKind } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstable10, sharedSortUnstable_HostModuleIdAndU8s } from "../../sema/util.ts";

export const enum RuntimeFileKindTag {
  Module,
  Functions,
  Declarations,
  Configuration,
}
export type RuntimeFileKind =
  | { readonly kind: RuntimeFileKindTag.Module; readonly value: RuntimeModule }
  | { readonly kind: RuntimeFileKindTag.Functions }
  | { readonly kind: RuntimeFileKindTag.Declarations }
  | { readonly kind: RuntimeFileKindTag.Configuration };

export const enum RuntimeResolutionKind {
  Module,
  HostValue,
}
export type RuntimeResolution =
  { readonly kind: RuntimeResolutionKind.Module; readonly value: HostModuleId } | { readonly kind: RuntimeResolutionKind.HostValue };

class RuntimeFile implements Value {
  constructor(
    readonly kind: RuntimeFileKind,
    public comesWithModule: boolean,
    readonly isSeenOnlyByName: boolean,
    readonly archiveName: Bytes,
    readonly contents: Bytes | null,
  ) {}
}

export class RuntimeModules implements Value {
  constructor(
    readonly archive: Archive,
    readonly omitsBuiltinModules: boolean,
    public takesFirstTexts: boolean,
    readonly answersModulesOfOwnTests: boolean,
    public aliases: boolean,
    readonly files: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<RuntimeFile>, typeof OfBuf>>>,
    readonly paths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly directories: Inline<Pinned<HashMap<Pinned<Buf>, [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>], typeof OfBuf>>>,
    readonly publicSpecifiers: Inline<Pinned<Vec<[HostModuleId, Bytes]>>>,
  ) {}

  static new(archive: Archive, omitsBuiltinModules: boolean): Pinned<RuntimeModules> {
    const files = collectFiles(archive);
    const iterator: Pinned<Keys<Pinned<Buf>, Pinned<RuntimeFile>, Pinned<RuntimeFile>>> = new Keys<
      Pinned<Buf>,
      Pinned<RuntimeFile>,
      Pinned<RuntimeFile>
    >(files.iter<Pinned<RuntimeFile>, Pinned<RuntimeFile>>());
    const paths = pinned(new Vec<Pinned<Buf>>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) paths.push(next.clone());
    sharedSortUnstable10(paths.all());
    const answersModulesOfOwnTests = runsOwnTests();
    const directories = collectDirectories(files);
    const publicSpecifiers = omitsBuiltinModules ? pinned(new Vec<[u32, Bytes]>()) : pinned(collectPublicSpecifiers(archive.manifest));
    return new RuntimeModules(
      archive,
      omitsBuiltinModules,
      /* takesFirstTexts */ false,
      answersModulesOfOwnTests,
      /* aliases */ false,
      files.moved(),
      paths.moved(),
      directories.moved(),
      publicSpecifiers.moved(),
    );
  }

  withTestAliases(this: Pinned<RuntimeModules>, runsTests: boolean): Pinned<RuntimeModules> {
    "use inline";
    this.aliases = runsTests;
    const aliases = this.aliases;
    this.publicSpecifiers.retain(([, specifier]) => {
      return !(runsTests && wrapsEntryPoint(specifier, aliases));
    });
    return this;
  }

  withFirstTexts(this: Pinned<RuntimeModules>, takesFirstTexts: boolean): Pinned<RuntimeModules> {
    "use inline";
    this.takesFirstTexts = takesFirstTexts;
    return this;
  }

  fileKind(this: Pinned<RuntimeModules>, path: Bytes): RuntimeFileKind | null {
    const isSame2 = this.files.lookUpBytes(path);
    return isSame2 !== undefined ? isSame2.kind : null;
  }

  fileCount(this: Pinned<RuntimeModules>): usize {
    return this.paths.length;
  }

  numberOf(this: Pinned<RuntimeModules>, path: Bytes): u32 | null {
    const found = searchBy(this.paths.all(), it => orderOfBytes(it.bytes(), path));
    const result = found instanceof ThrownUsize ? null : found;
    return result !== null ? result >>> 0 : null;
  }

  pathOf(this: Pinned<RuntimeModules>, number: u32): Bytes {
    return this.paths.room[number].bytes();
  }

  isSeenOnlyByName(this: Pinned<RuntimeModules>, path: Bytes): boolean {
    const isSame2 = this.files.lookUpBytes(path);
    return isSame2 !== undefined && isSame2.isSeenOnlyByName;
  }

  isDirectory(this: Pinned<RuntimeModules>, path: Bytes): boolean {
    return this.directories.hasBytes(path);
  }

  entries(this: Pinned<RuntimeModules>, path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null {
    const value = this.directories.lookUpBytes(path);
    if (value !== undefined) {
      return [vecOf(value[0].all().map(x => pinned(x.clone()))), vecOf(value[1].all().map(x => pinned(x.clone())))];
    }
    return null;
  }

  read(this: Pinned<RuntimeModules>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    const file = this.files.lookUpBytes(path);
    if (file === undefined) return null;
    if (this.takesFirstTexts && file.contents === null) {
      const first = pinned(concat(letters("first-texts/"), file.archiveName));
      const text = Archive.read(first.bytes());
      if (text !== null) return { kind: CowKind.Owned, value: text };
    }
    return this.readTextForCompiler(path);
  }

  readTextForCompiler(this: Pinned<RuntimeModules>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    const file = this.files.lookUpBytes(path);
    if (file === undefined) return null;
    const contents = file.contents;
    if (contents !== null) return { kind: CowKind.Borrowed, value: contents };
    const read = Archive.read(file.archiveName);
    return read !== null ? { kind: CowKind.Owned, value: read } : null;
  }

  partSeenByEveryFile(this: Pinned<RuntimeModules>, path: Bytes): PartSeenByEveryFile | null {
    const isSame2 = this.files.findBytes(path);
    if (!(isSame2 !== null && this.files.rows.values.room[isSame2].contents === null)) return null;
    const file = this.files.rows.values.room[isSame2];
    return this.archive.manifest.partSeenByEveryFile(file.archiveName);
  }

  isSeenInPart(this: Pinned<RuntimeModules>, path: Bytes): boolean {
    return this.partSeenByEveryFile(path) !== null;
  }

  readPartSeenByEveryFile(this: Pinned<RuntimeModules>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    const part = this.partSeenByEveryFile(path);
    if (part === null) return null;
    const textForCompiler = this.readTextForCompiler(path);
    if (textForCompiler === null) return null;
    const text: Pinned<Buf> = textForCompiler.kind === CowKind.Borrowed ? Buf.of(textForCompiler.value) : textForCompiler.value;
    const all = part.seen;
    const asked = part.asked;
    const kept = pinned(new Vec<[u32, u32]>());
    kept.add(all);
    kept.add(asked);
    kept.push([text.length >>> 0, 0]);
    sortPart(kept.room, 0, kept.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    let blankFrom: usize = 0;
    const keptAll = kept.all();
    for (const [start, end] of keptAll) {
      leaveBlank(text.room.subarray(blankFrom, start));
      blankFrom = end;
    }
    return { kind: CowKind.Owned, value: text };
  }

  isSeenByEveryFile(this: Pinned<RuntimeModules>, path: Bytes, position: u32): boolean {
    const part = this.partSeenByEveryFile(path);
    if (part === null) return true;
    const after = partitionPoint(part.seen, 0, part.seen.length, it => it[0] <= position);
    return after > 0 && position < part.seen[after - 1][1];
  }

  resolveModule(this: Pinned<RuntimeModules>, specifier: Bytes, importer: Bytes): RuntimeResolution | null {
    const manifest = this.archive.manifest;
    const isSame2 = this.files.findBytes(importer);
    const internalModule = isSame2 !== null ? manifest.resolve(specifier, this.files.rows.values.room[isSame2].archiveName) : null;
    let resolution: RuntimeResolution;
    if (internalModule !== null) {
      resolution = { kind: RuntimeResolutionKind.Module, value: internalModule };
    } else {
      const resolution2 = resolveAlias(manifest, specifier, this.aliases);
      if (resolution2 === null) return null;
      if (this.refuses(specifier, importer)) return null;
      resolution = resolution2;
    }
    const runtimeResolution = resolution;
    let runtimeResolution2: RuntimeResolution;
    switch (runtimeResolution.kind) {
      case RuntimeResolutionKind.Module:
        if (this.omitsBuiltinModules) {
          runtimeResolution2 = { kind: RuntimeResolutionKind.HostValue };
          break;
        }
        if (this.aliases && wrapsEntryPoint(specifier, this.aliases)) {
          runtimeResolution2 = { kind: RuntimeResolutionKind.HostValue };
          break;
        }
        runtimeResolution2 = resolution;
        break;
      case RuntimeResolutionKind.HostValue:
        runtimeResolution2 = resolution;
        break;
    }
    return runtimeResolution2;
  }

  refuses(this: Pinned<RuntimeModules>, specifier: Bytes, importer: Bytes): boolean {
    let answersModulesOfOwnTests = !this.answersModulesOfOwnTests;
    if (answersModulesOfOwnTests) {
      answersModulesOfOwnTests = !this.files.hasBytes(importer);
    }
    return answersModulesOfOwnTests && isModuleOfOwnTests(specifier, this.aliases);
  }

  findModules(this: Pinned<RuntimeModules>, prefix: Bytes, suffix: Bytes): Vec<HostModuleId> {
    const all = this.publicSpecifiers.all();
    const modules = pinned(new Vec<u32>());
    for (const item of all) {
      const specifier = item[1];
      if (!(specifier.length >= prefix.length + suffix.length && startsWith(specifier, prefix) && endsWith(specifier, suffix))) continue;
      modules.push(item[0]);
    }
    modules.dedup((x, y) => x === y);
    return modules.moved();
  }

  moduleResolution(this: Pinned<RuntimeModules>, id: HostModuleId): HostResolution {
    const path = this.sourcePath(id);
    if (path !== null) return { kind: HostResolutionKind.ModuleSource, module: id, path: pinned(Buf.of(path)) };
    return { kind: HostResolutionKind.Module, value: id };
  }

  modulePath(this: Pinned<RuntimeModules>, module: RuntimeModule): Bytes | null {
    return this.sourcePath(runtimeModuleRegistryId(module));
  }

  functionFilePath(this: Pinned<RuntimeModules>, function_: RuntimeFunction): Pinned<Buf> | null {
    const archiveName = this.archive.manifest.functionFile(function_);
    if (archiveName !== null && this.omitsBuiltinModules) return null;
    if (archiveName !== null) return virtualPath(archiveName);
    const runtimeFunctionData = runtimeFunction(function_);
    if (runtimeFunctionData === null) return null;
    const path = pinned(virtualPath(concat(bytesOf(runtimeFunctionData.file), letters(".ts")).bytes()));
    return this.files.has(path) ? path : null;
  }

  declarationsOfModule(this: Pinned<RuntimeModules>, path: Bytes): Pinned<Buf> | null {
    const extensionStart = immutableLastIndexOfChar(path, ch("."));
    if (extensionStart === null) return null;
    const declarations = pinned(concat(path.subarray(0, extensionStart), letters(".listed.d.ts")));
    const kind = this.fileKind(declarations.bytes());
    if (kind === null) return null;
    return kind.kind === RuntimeFileKindTag.Declarations ? declarations : null;
  }

  sourcePath(this: Pinned<RuntimeModules>, registryId: u32): Bytes | null {
    "use inline";
    if (this.omitsBuiltinModules) return null;
    return this.archive.path(registryId);
  }
}

const PACKAGE_JSON: Bytes = bytesOf('{"name":"bun-runtime-modules"}');

const DECLARATION_FILES: [Bytes, Bytes] = [letters("builtins.d.ts"), letters("private.d.ts")];

function virtualPath(archiveName: Bytes): Buf {
  return concat(VIRTUAL_ROOT, archiveName);
}

function preludeArchiveName(name: string): Buf {
  "use inline";
  return concat(letters("prelude/"), bytesOf(name));
}

function runsOwnTests(): boolean {
  "use inline";
  return (
    IS_MAC ||
    (getenvZ(zStrFromSliceWithNul(letters("BUN_GARBAGE_COLLECTOR_LEVEL\u0000"))) !== null &&
      getenvZ(zStrFromSliceWithNul(letters("BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING\u0000"))) !== null)
  );
}

function wrapsEntryPoint(specifier: Bytes, aliases: boolean): boolean {
  const alias = Alias.get(specifier, Target.Bun, aliases);
  if (alias === null) return false;
  const hardcodedModule = hardcodedmodulemapGet(alias.path);
  return hardcodedModule !== null && hardcodedModule === HardcodedModule.BunMain;
}

function isModuleOfOwnTests(specifier: Bytes, aliases: boolean): boolean {
  const alias = Alias.get(specifier, Target.Bun, aliases);
  if (alias === null) return false;
  const hardcodedModule = hardcodedmodulemapGet(alias.path);
  if (
    hardcodedModule !== null &&
    (hardcodedModule === HardcodedModule.BunInternalForTesting ||
      hardcodedModule === HardcodedModule.InternalClusterRoundRobinHandle ||
      hardcodedModule === HardcodedModule.NodeInternalRepl ||
      hardcodedModule === HardcodedModule.NodeInternalReplAwait ||
      hardcodedModule === HardcodedModule.NodeInternalReplHistory ||
      hardcodedModule === HardcodedModule.NodeInternalUtilInspect ||
      hardcodedModule === HardcodedModule.InternalTestBinding)
  )
    return true;
  return false;
}

export function findModuleNamed(specifier: Bytes): RuntimeModule | null {
  const specifier2 = Alias.bunPrefixedBuiltin(specifier) ?? specifier;
  const alias = Alias.get(specifier2, Target.Bun, false);
  if (alias === null) return null;
  return moduleBySpecifier(alias.path);
}

function resolveAlias(manifest: Pinned<Manifest>, specifier: Bytes, aliases: boolean): RuntimeResolution | null {
  const specifier2 = Alias.bunPrefixedBuiltin(specifier) ?? specifier;
  const alias = Alias.get(specifier2, Target.Bun, aliases);
  if (alias === null) return null;
  const id = manifest.moduleBySpecifier(alias.path);
  return id !== null ? { kind: RuntimeResolutionKind.Module, value: id } : { kind: RuntimeResolutionKind.HostValue };
}

function isPublic(module: HostModuleId): boolean {
  "use inline";
  const module2 = runtimeModuleFromRegistryId(module);
  return module2 !== null && (moduleData(module2).flags & MODULE_FLAGS_IS_PUBLIC) !== 0;
}

function collectPublicSpecifiers(manifest: Pinned<Manifest>): Vec<[HostModuleId, Bytes]> {
  const specifiers = pinned(new Vec<[u32, Bytes]>());
  for (const part of BUN_ALIASES) {
    for (const [specifier] of part) {
      const alias = resolveAlias(manifest, specifier, false);
      if (alias !== null && alias.kind === RuntimeResolutionKind.Module) {
        const module = alias.value;
        if (isPublic(module)) specifiers.push([module, specifier]);
      }
    }
  }
  sharedSortUnstable_HostModuleIdAndU8s(specifiers.all());
  return specifiers.moved();
}

function leaveBlank(text: Bytes): void {
  let rest = text;
  for (;;) {
    const lineEnd = indexOfCharUsize(rest, 10);
    if (lineEnd === null) break;
    rest.fill(ch(" "), 0, lineEnd);
    rest = rest.subarray(lineEnd + 1);
  }
  rest.fill(ch(" "));
  const open = indexOf(text, letters("  "));
  const close = lastIndexOf(text, letters("  "));
  if (open !== null && close !== null && open + 2 <= close) {
    storeLatin1(text, open, "/*");
    storeLatin1(text, close, "*/");
  }
}

function collectFiles(archive: Archive): Pinned<HashMap<Pinned<Buf>, Pinned<RuntimeFile>, typeof OfBuf>> {
  const manifest = archive.manifest;
  const files = pinned(HashMap.default2<Pinned<Buf>, Pinned<RuntimeFile>, typeof OfBuf>(OfBuf));
  const add = (archiveName: Bytes, kind: RuntimeFileKind, contents: Bytes | null): void => {
    const isCode = kind.kind === RuntimeFileKindTag.Module || kind.kind === RuntimeFileKindTag.Functions;
    const file = pinned(
      new RuntimeFile(
        kind,
        /* comesWithModule */ false,
        /* isSeenOnlyByName */ isCode && contents === null && !manifest.declaresForEveryFile(archiveName),
        kept(archiveName),
        contents,
      ),
    );
    files.insert(virtualPath(archiveName), file);
  };
  for (const module of manifest.getModules()) {
    const archiveName = module.path;
    if (archiveName === null) continue;
    const runtimeModule = runtimeModuleFromRegistryId(module.id)!;
    add(archiveName, { kind: RuntimeFileKindTag.Module, value: runtimeModule }, null);
  }
  for (const file of manifest.getFunctionFiles()) add(file, { kind: RuntimeFileKindTag.Functions }, null);
  for (const name of [DECLARATION_FILES[0], DECLARATION_FILES[1]] as const) add(name, { kind: RuntimeFileKindTag.Declarations }, null);
  const configuration: RuntimeFileKind = { kind: RuntimeFileKindTag.Configuration };
  add(letters("tsconfig.json"), configuration, null);
  add(letters("package.json"), configuration, PACKAGE_JSON);
  for (const [name, text] of FILES) {
    const name2 = pinned(preludeArchiveName(name));
    add(name2.bytes(), { kind: RuntimeFileKindTag.Functions }, bytesOf(text));
  }
  for (const name of manifest.getModuleDeclarations()) {
    const file = pinned(
      new RuntimeFile(
        { kind: RuntimeFileKindTag.Declarations },
        /* comesWithModule */ true,
        /* isSeenOnlyByName */ false,
        kept(name),
        /* contents */ null,
      ),
    );
    files.insert(virtualPath(name), file);
  }
  return files;
}

function collectDirectories(
  files: Pinned<HashMap<Pinned<Buf>, Pinned<RuntimeFile>, typeof OfBuf>>,
): Pinned<HashMap<Pinned<Buf>, [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>], typeof OfBuf>> {
  const topDirectory = stripSuffix(HOST_ROOT, "/") ?? HOST_ROOT;
  const directories = pinned(HashMap.default2<Pinned<Buf>, [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>], typeof OfBuf>(OfBuf));
  const iterator = pinned(files.iter<Pinned<RuntimeFile>, Pinned<RuntimeFile>>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const file = next[1];
    if (file.comesWithModule) continue;
    const path = next[0];
    let child = path.bytes();
    let isChildFile: boolean = true;
    const iterator2 = pinned(ancestors(parentDirectory(path.bytes())));
    for (;;) {
      const directory = iterator2.iteratorNext();
      if (directory === null) break;
      const isListed = directories.hasBytes(directory);
      const bufs = directories.findOrInsertWith(Buf.of(directory), () => [new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>()]);
      const names = isChildFile ? directories.rows.values.room[bufs][0] : directories.rows.values.room[bufs][1];
      names.push(Buf.of(child.subarray(directory.length + 1)));
      if (isListed || isSame(directory, topDirectory)) break;
      child = directory;
      isChildFile = false;
    }
  }
  const all = directories.rows.values.all();
  const valuesMut: Pinned<
    ValuesMut<Pinned<Buf>, [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>], [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>]>
  > = new ValuesMut<
    Pinned<Buf>,
    [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>],
    [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>]
  >(all);
  for (;;) {
    const left = valuesMut.inner;
    if (left.length > 0) valuesMut.inner = subarray(left, 1);
    if (left.length === 0) break;
    sharedSortUnstable10(left[0][0].all());
    sharedSortUnstable10(left[0][1].all());
  }
  return directories;
}
