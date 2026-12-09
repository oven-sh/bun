"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { orNull } from "../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../rust/formatting.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { catchUp, ch, letters } from "dough";
import { ThrownErrorError } from "../bun-core/error.ts";
import { selfExePath } from "../model/core/util.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import { extension as pathsExtension, isAbsolute, isSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import {
  type CompiledEntryPoint,
  type CompiledProgram,
  type ExtensionSearch,
  FILE_IN_PLACE_OF_EXECUTABLE,
  type PackageLookup,
  PackageLookupKind,
  directoriesOfImporter as compiledProgramDirectoriesOfImporter,
  isRelativeSpecifier,
} from "./compiled-program.ts";
import { FileSystem } from "./index.ts";
import { Resolver, resolveKeepingSep } from "./resolver.ts";
import type { StandaloneModuleGraph as CompiledProgramStandaloneModuleGraph } from "../standalone-graph/compiled-program.ts";
import { existsZ } from "../sys/index.ts";

export abstract class StandaloneModuleGraph {
  abstract fileAtSourcePath(a: Bytes): Bytes | null;
  abstract resolveModule(a: Bytes, b: Bytes, c: boolean, d: ExtensionSearch): Bytes | null;
  abstract resolvePackage(a: Bytes, b: Bytes, c: boolean, d: ExtensionSearch): PackageLookup;
  abstract rootOnDisk(): Pinned<Buf> | null;
  abstract directoriesOfImporter(a: Bytes, b: Bytes): Pinned<Vec<Pinned<Buf>>>;
  abstract basePublicPathWithDefaultSuffix(): Bytes;
  abstract compiledProgram(): Pinned<CompiledProgram> | null;
  abstract compiledEntryPoint(a: Bytes): CompiledEntryPoint | null;
}

const RESOLVE_TABLE: Lasting<Bytes[]> = [
  letters("ts"),
  letters("tsx"),
  letters("jsx"),
  letters("mjs"),
  letters("mts"),
  letters("cjs"),
  letters("cts"),
];

/**
 * How many regions a bytecode payload laid out by an order file has (`JSC.BytecodeLinkRegions`): heads of evaluated
 * modules, the function bodies the recorded run decoded, the ones its build did not have, heads of modules known not
 * to be evaluated, all other bodies, expression info.
 */
export const LINKED_BYTECODE_REGION_COUNT: usize = 6;

/**
 * The embedded module `specifier` names when imported from `sourceDir`: an absolute embedded path (in either
 * path syntax), or a `./` / `../` specifier joined onto `sourceDir`, looked up as spelled and then -- since every
 * entry point is embedded under a `.js` name -- under the `.js` name for a source extension or no extension
 * (`./w.ts` -> `/$bunfs/root/w.js`). Returns the graph's own name for the module, which is what the module
 * loader keys on; `null` for anything else (bare specifiers, other absolute paths, misses).
 */
export function resolve(self: Pinned<CompiledProgramStandaloneModuleGraph>, sourceDir: Bytes, specifier: Bytes): Bytes | null {
  let isRelative: boolean;
  if (specifier.length >= 2 && specifier[0] === ch(".") && isSep(specifier[1])) {
    isRelative = true;
  } else {
    if (specifier.length >= 3 && specifier[0] === ch(".") && specifier[1] === ch(".") && isSep(specifier[2])) isRelative = true;
    else isRelative = false;
  }
  const isEmbeddedPath = isBunStandaloneFilePath(specifier);
  if ((!isRelative && !isEmbeddedPath) || (specifier.length > 0 && isSep(specifier[specifier.length - 1]))) return null;
  const path = isEmbeddedPath ? pinned(GenericPath.fromU8(specifier)) : pinned(GenericPath.resolve([sourceDir, specifier]));
  const name = self.findAssumeStandalonePath(path.asSlice());
  if (name !== null) return name;
  // Entry points are embedded under a `.js` name whatever the (case-insensitive) source extension was.
  const extension = pathsExtension(path.asSlice());
  const isSourceExtension = extension.length === 0 || RESOLVE_TABLE.some(x => eqIgnoreAsciiCase(extension.subarray(1), x));
  if (!isSourceExtension) return null;
  path.setExtension(letters(".js"));
  return self.findAssumeStandalonePath(path.asSlice());
}

/**
 * `resolve` for an embedded path. In a program compiled ahead of time its modules come first, in the order of `bun run`: they are no files of the graph unless they are entry points.
 * In front of them stand the names under which `bun run` finds a file that the executable does not hold: no neighbor answers for that file.
 */
export function resolveModule(
  self: Pinned<CompiledProgramStandaloneModuleGraph>,
  sourceDir: Bytes,
  specifier: Bytes,
  isRequire: boolean,
  search: ExtensionSearch,
): Bytes | null {
  const isEmbedded = isBunStandaloneFilePath(specifier) || isBunStandaloneFilePath(sourceDir);
  // `resolve` adds `.js` to `./a/.`.
  const isLeftToProgram = self.standaloneModuleGraphCompiledProgram() !== null && Resolver.importPathNamesDirectory(specifier);
  const findAmongFiles = (directory: Bytes, name: Bytes): Bytes | null => {
    // Under a name that leads outside the graph answers with the very file that is named, an asset, and with no entry point.
    const publicRoot = self.basePublicPathWithDefaultSuffix();
    const program = self.standaloneModuleGraphCompiledProgram();
    if (program !== null && program.leadsOutside(publicRoot, directory, name, isRequire)) {
      const path = program.joinPublicPath(publicRoot, directory, name);
      if (path === null) return null;
      const file = self.findAssumeStandalonePath(path.bytes());
      return file !== null && self.compiledEntryPoint(file) === null ? file : null;
    }
    return resolve(self, directory, name);
  };
  const program = self.standaloneModuleGraphCompiledProgram();
  if (program !== null) {
    const publicRoot = self.basePublicPathWithDefaultSuffix();
    if (program.leadsOutside(publicRoot, sourceDir, specifier, isRequire)) return findAmongFiles(sourceDir, specifier);
    const module = program.resolveModule(publicRoot, sourceDir, specifier, isRequire, search);
    if (module !== null) return module;
  }
  const x = isEmbedded && !isLeftToProgram;
  let file: Bytes | null;
  if (x) {
    const amongFiles = findAmongFiles(sourceDir, specifier);
    if (amongFiles !== null) {
      file = amongFiles;
    } else {
      const f = (): Bytes | null => {
        const program = self.standaloneModuleGraphCompiledProgram();
        if (program === null) return null;
        const publicRoot = self.basePublicPathWithDefaultSuffix();
        const path = program.joinPublicPath(publicRoot, sourceDir, specifier);
        if (path === null) return null;
        return findAmongFiles(sourceDir, path.bytes());
      };
      file = f();
    }
  } else {
    file = null;
  }
  // `require(__dirname + "/data.json")`: the path is that of the machine that built the program, a second name for a file that
  // `--asset` gave the executable. So is `createRequire(__filename)("./data.json")`. The disk wins where it has the path.
  let name: Bytes | null;
  if (file !== null) {
    name = file;
  } else {
    const f = (): Bytes | null => {
      const program = self.standaloneModuleGraphCompiledProgram();
      if (!(program !== null && !isLeftToProgram)) return null;
      const publicRoot = self.basePublicPathWithDefaultSuffix();
      const absolute = isAbsolute(specifier);
      let onBuildMachine: Pinned<GenericPath<Pinned<HeapBackend>>>;
      if (absolute) onBuildMachine = GenericPath.fromU8(specifier);
      else if (!absolute && isRelativeSpecifier(specifier)) onBuildMachine = resolveKeepingSep([sourceDir, specifier]);
      else return null;
      const path = program.publicPathOfSource(publicRoot, onBuildMachine.asSlice());
      if (path === null) return null;
      if (existsZ(onBuildMachine.asSlice()) || program.holdsModuleAt(path.bytes())) return null;
      const file = findAmongFiles(publicRoot, path.bytes());
      if (file === null) return null;
      let compiledEntryPoint = self.compiledEntryPoint(file) === null;
      if (!compiledEntryPoint) {
        const module = program.resolveModuleOnDisk(publicRoot, sourceDir, specifier, isRequire, search);
        compiledEntryPoint = module === null;
      }
      return compiledEntryPoint ? file : null;
    };
    name = f();
  }
  if (name !== null) {
    const entryPoint = self.compiledEntryPoint(name);
    let module: Bytes | null;
    module = entryPoint !== null ? entryPoint.modulePath : name;
    if (module !== null) return module;
  }
  const f = (): Bytes | null => {
    const program = self.standaloneModuleGraphCompiledProgram();
    if (program === null) return null;
    const publicRoot = self.basePublicPathWithDefaultSuffix();
    // `require(__dirname + "/a.js")`: the path is that of the machine that built the program, and the module is in the executable.
    return (
      program.resolveModuleThroughRootFolders(publicRoot, sourceDir, specifier, isRequire, search) ??
      program.resolveModuleOnDisk(publicRoot, sourceDir, specifier, isRequire, search)
    );
  };
  return f();
}

/** `CompiledProgram.resolvePackage`. */
export function resolvePackage(
  self: Pinned<CompiledProgramStandaloneModuleGraph>,
  sourceDir: Bytes,
  specifier: Bytes,
  isRequire: boolean,
  search: ExtensionSearch,
): PackageLookup {
  const program = self.standaloneModuleGraphCompiledProgram();
  if (program === null) return { kind: PackageLookupKind.Unknown };
  const publicRoot = self.basePublicPathWithDefaultSuffix();
  // `createRequire(__filename)("a-package")`
  const knownToProgram = program.publicPathOfSource(publicRoot, sourceDir);
  const sourceDir2 = knownToProgram !== null ? knownToProgram.bytes() : sourceDir;
  return program.resolvePackage(publicRoot, sourceDir2, specifier, isRequire, search);
}

/** `CompiledProgram.rootBesideExecutable` */
function rootBesideExecutable(self: Pinned<CompiledProgramStandaloneModuleGraph>): Pinned<Buf> | null {
  const program = self.standaloneModuleGraphCompiledProgram();
  if (program === null) return null;
  const isSet = FILE_IN_PLACE_OF_EXECUTABLE[0] !== null;
  catchUp();
  if (isSet) {
    const file = FILE_IN_PLACE_OF_EXECUTABLE[0]!;
    return program.rootBesideExecutable(file.path);
  }
  const executable: Bytes | null = orNull(() => selfExePath(), ThrownErrorError);
  if (executable === null) return null;
  return program.rootBesideExecutable(executable);
}

export function rootOnDisk(self: Pinned<CompiledProgramStandaloneModuleGraph>): Pinned<Buf> | null {
  const program = self.standaloneModuleGraphCompiledProgram();
  if (program === null) return null;
  if (!program.allowsCodeFromDisk) return null;
  const root = rootBesideExecutable(self);
  if (root !== null) return root;
  if (!program.knowsRootOnDisk()) return null;
  return program.rootOnDisk(FileSystem.get().topLevelDir());
}

/** `compiledProgram::directoriesOfImporter`. */
export function directoriesOfImporter(self: Pinned<CompiledProgramStandaloneModuleGraph>, sourceDir: Bytes, base: Bytes): Vec<Pinned<Buf>> {
  const program = self.standaloneModuleGraphCompiledProgram();
  if (program === null) return new Vec<Pinned<Buf>>();
  const publicRoot = self.basePublicPathWithDefaultSuffix();
  const levels = program.levelsAboveRoot;
  return compiledProgramDirectoriesOfImporter(publicRoot, levels, sourceDir, base);
}
