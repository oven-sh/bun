"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { letters } from "dough";
import { CodeGenerationFromStrings, codeGenerationFromStringsByFlags, runsNoCompiledProgram } from "../bun-core/code-generation.ts";
import { split } from "../bun-core/string/immutable.ts";
import { type CoreString, utf8BytesSlice } from "../bun-core/string/index.ts";
import { ADMITTED_CODE_INSPECTOR, type AdmittedCode, admittedCodeContains } from "../codegen/aot-schema-interface.ts";
import { standaloneModuleGraph } from "./virtual-machine.ts";
import { admittedCodeOf, isCompiledModule, loadsCodeOutsideImage, omitsFunctionSource } from "../model/jsc/compiled-program.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import type { CompiledEntryPoint, CompiledProgram } from "../resolver/compiled-program.ts";
import type { StandaloneModuleGraph as ResolverStandaloneModuleGraphStandaloneModuleGraph } from "../resolver/standalone-module-graph.ts";
import { StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph } from "../standalone-graph/standalone-module-graph.ts";
import { RuntimeRequirementKind, canRunUncompiledCode, runtimeRequirementIsAvailable } from "../trim/removable-features/requirement.ts";

/** The program that this thread runs. */
export function compiledProgram(): Pinned<CompiledProgram> | null {
  if (runsNoCompiledProgram()) return null;
  return programOfExecutable();
}

export function programOfExecutable(): Pinned<CompiledProgram> | null {
  "use inline";
  const moduleGraph = standaloneModuleGraph();
  if (moduleGraph === null) return null;
  return moduleGraph.standaloneModuleGraphCompiledProgram();
}

export function runsInPlace(): boolean {
  "use inline";
  const program = compiledProgram();
  return program !== null && program.preservesSourcePaths;
}

/** Whether this executable can run a module of Bun's library that the program does not use. */
export function canLoadUnusedLibraryModules(): boolean {
  if (!runtimeRequirementIsAvailable({ kind: RuntimeRequirementKind.WholeRuntime })) return false;
  const compiledProgram2 = compiledProgram();
  if (compiledProgram2 === null) return true;
  const f = (program: Pinned<CompiledProgram>): [Pinned<CompiledProgram>, AdmittedCode] | null => {
    const admittedCode = admittedCodeOf(program);
    if (admittedCode === null) return null;
    return [program, admittedCode];
  };
  const f2 = f(compiledProgram2);
  if (f2 === null) return true;
  const [program, admitted] = f2;
  return admittedCodeContains(admitted, ADMITTED_CODE_INSPECTOR) && !omitsFunctionSource(program);
}

export function findEntryPointBySourcePath(path: Bytes): CompiledEntryPoint | null {
  const program = programOfExecutable();
  if (program === null) return null;
  return program.entryPointBySourcePath(path);
}

export function findEntryPointByModulePath(path: Bytes): CompiledEntryPoint | null {
  const program = programOfExecutable();
  if (program === null) return null;
  return program.entryPointByModulePath(path);
}

/** In an executable that loads code from disk: `path` names a file of the executable at which no Worker starts. Whoever holds a path could start any file otherwise. */
export function refusesStartOfWorkerAt(path: Bytes): boolean {
  const program = programOfExecutable();
  return (
    program !== null &&
    program.allowsCodeFromDisk &&
    !program.preservesSourcePaths &&
    program.entryPointByModulePath(path) === null &&
    isCompiledModule(path)
  );
}

export function moduleKey(entry: CompiledEntryPoint): Bytes {
  "use inline";
  const moduleGraph = standaloneModuleGraph();
  return moduleGraph !== null
    ? moduleKeyIn(new StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph(moduleGraph), entry)
    : entry.sourcePath;
}

export function entryModuleKey(path: Bytes): Bytes {
  "use inline";
  const moduleGraph = standaloneModuleGraph();
  return moduleGraph !== null
    ? entryModuleKeyIn(new StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph(moduleGraph), path)
    : path;
}

function moduleKeyIn(graph: ResolverStandaloneModuleGraphStandaloneModuleGraph, entry: CompiledEntryPoint): Bytes {
  const program = graph.compiledProgram();
  if (program !== null && program.preservesSourcePaths) return entry.sourcePath;
  return entry.modulePath;
}

function entryModuleKeyIn(graph: ResolverStandaloneModuleGraphStandaloneModuleGraph, path: Bytes): Bytes {
  let entry: CompiledEntryPoint | null;
  if (isBunStandaloneFilePath(path)) {
    entry = graph.compiledEntryPoint(path);
  } else {
    const program = graph.compiledProgram();
    entry = program !== null ? program.entryPointBySourcePath(path) : null;
  }
  if (entry !== null) return moduleKeyIn(graph, entry);
  return path;
}

/** The executable holds a file at `path`: what `import path from "./addon.node" with { type: "file" }` answers, or a name of `Bun.embeddedFiles` below the root. */
export function isFileInExecutable(path: CoreString): boolean {
  const path2 = path.toUtf8();
  const path3 = utf8BytesSlice(path2);
  const path4 = split(path3, letters("?")).next() ?? path3;
  if (!isBunStandaloneFilePath(path4)) return false;
  const moduleGraph = standaloneModuleGraph();
  return moduleGraph !== null && moduleGraph.findAssumeStandalonePath(path4) !== null;
}

/**
 * Whether a Worker that starts from text runs it apart from the compiled program. That takes the interpreter, the transpiler and the
 * text of Bun's own modules. Where the program itself loads code that no build has seen, such a Worker is one more realm of the program.
 */
export function runsWorkerOfTextApart(): boolean {
  const program = programOfExecutable();
  return program !== null && canRunWorkerApart(program) && !loadsCodeOutsideImage(program);
}

function canRunWorkerApart(program: Pinned<CompiledProgram>): boolean {
  const admittedCode = admittedCodeOf(program);
  const admitsInspector = admittedCode !== null && admittedCodeContains(admittedCode, ADMITTED_CODE_INSPECTOR);
  return !admitsInspector && canRunUncompiledCode() && codeGenerationFromStringsByFlags() !== CodeGenerationFromStrings.Strict;
}

/**
 * Whether a Worker that starts from a file on disk runs it apart from the compiled program. Also where the program itself loads code that no build has seen:
 * as a realm of the program the file is refused every file of the image that is no entry point.
 */
export function runsWorkerFromDiskApart(): boolean {
  const program = programOfExecutable();
  return program !== null && program.allowsCodeFromDisk && canRunWorkerApart(program);
}

/** BunCompiledModules.cpp */
export function Bun__AOT__allowsCodeFromDisk(): boolean {
  const program = programOfExecutable();
  return program !== null && program.allowsCodeFromDisk;
}

export function imageSummary(imageSize: usize, codeSize: usize, codeAddress: usize): string {
  "use inline";
  const how = Formatter.with(1619001376, null, null);
  return `[aot] image: ${imageSize} bytes, ${codeSize} of code at ${how.number(codeAddress.toString(16), "0x")}`;
}
