"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import { ImportTargets, ResolveInput, type ResolvedBuiltins, SourceDialect, resolveFile } from "../builtins/resolve.ts";
import { MODULE_FLAGS_HAS_SOURCE, type Platforms } from "../builtins/table/entries.ts";
import { DECLARATIONS_PATH } from "./react-compiler.ts";
import { type RuntimeModules, findModuleNamed } from "./runtime-modules.ts";
import type { ParsedSource } from "./sources.ts";
import { splitAny } from "../../bun-core/string/immutable.ts";
import { RuntimeModule, runtimeModuleFromRegistryId, runtimeModuleRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { moduleData } from "../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../common/answers.ts";
import { type ImportSite, type ImportSiteKind, importSiteKindCmp } from "../../sema/import-sites.ts";
import type { HostModuleId } from "../../sema/program/code-graph.ts";
import { CodeResolutionKind, ExternalKind, type SiteResolution, SiteResolutionKind } from "../../sema/resolve/code.ts";
import { type FinishedFile, type HostResolution, HostResolutionKind } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstable, sharedSortUnstable10, sharedSortUnstableByKey } from "../../sema/util.ts";

export class BuiltinUseInput implements Value {
  constructor(
    readonly names: Pinned<BuiltinNames>,
    readonly platform: Platforms,
    readonly replaced: Lasting<u32[]>,
    readonly runsTests: boolean,
    readonly holdsLanguage: boolean,
    readonly isTextAsked: boolean,
  ) {}
}

export function finishApplicationFile(
  input: BuiltinUseInput,
  needsReactDeclarations: boolean,
  request: Pinned<FinishedFile>,
  source: ParsedSource,
): Vec<HostResolution> {
  source.libraryModulesNamedInTextLeftToRunTime.length = 0;
  const resolved = resolveBuiltins(input, request, SourceDialect.Program);
  const ids = mappedList<RuntimeModule, u32>(resolved.getUses().modules, item => runtimeModuleRegistryId(item));
  sharedSortUnstable<HostModuleId>(ids.all(), u32Cmp);
  ids.dedup((x, y) => x === y);
  const answers = mappedList<u32, HostResolution>(ids.all(), item => ({ kind: HostResolutionKind.Module, value: item }));
  for (const text of resolved.evaluatedTexts) {
    for (const text2 of text.texts.all()) {
      const part = request.atoms.bytes(text2);
      const quoted = splitAny(part, letters("\"'`"));
      for (let next: Bytes | null = quoted.next(); next !== null; next = quoted.next()) {
        const moduleNamed: RuntimeModule | null = findModuleNamed(next);
        if (moduleNamed === null) continue;
        source.libraryModulesNamedInTextLeftToRunTime.push(moduleNamed);
      }
    }
  }
  if (needsReactDeclarations) {
    answers.push({ kind: HostResolutionKind.Path, value: pinned(Buf.of(DECLARATIONS_PATH)) });
  }
  source.builtins.become(resolved);
  return answers.moved();
}

export function isModuleWithSource(resolution: HostResolution): boolean {
  const module = resolution.kind === HostResolutionKind.Module ? runtimeModuleFromRegistryId(resolution.value) : null;
  return module !== null && (moduleData(module).flags & MODULE_FLAGS_HAS_SOURCE) !== 0;
}

export function asksForWhatUnseenCodeFinds(request: Pinned<FinishedFile>, source: ParsedSource): boolean {
  const hasSource = (module: RuntimeModule): boolean => (moduleData(module).flags & MODULE_FLAGS_HAS_SOURCE) === MODULE_FLAGS_HAS_SOURCE;
  const uses = source.builtins.getUses();
  let left = request.resolutions;
  if (uses.letsInWhatNobodyNames || uses.hasModuleOfHost()) return true;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const module = targetModule(left2[0]);
    if (module === null) continue;
    if (hasSource(module)) {
      found = true;
      break;
    }
  }
  return found;
}

export function finishRuntimeFile(
  input: BuiltinUseInput,
  runtimeModules: Pinned<RuntimeModules>,
  request: Pinned<FinishedFile>,
  source: ParsedSource,
): Vec<HostResolution> {
  const resolved = resolveBuiltins(input, request, SourceDialect.Runtime);
  const all = resolved.getUses().modules;
  const functions = resolved.getUses().functions;
  const functionFiles = pinned(new Vec<Pinned<Buf>>());
  for (const function2 of functions) {
    const functionFilePath = runtimeModules.functionFilePath(function2);
    if (functionFilePath === null) continue;
    functionFiles.push(functionFilePath);
  }
  sharedSortUnstable10(functionFiles.all());
  functionFiles.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const ids = mappedList<RuntimeModule, u32>(all, item => runtimeModuleRegistryId(item));
  sharedSortUnstable<HostModuleId>(ids.all(), u32Cmp);
  ids.dedup((x, y) => x === y);
  const idsAll = ids.all();
  const bufs = functionFiles.all();
  const answers = pinned(new Vec<HostResolution>());
  for (const item of idsAll) {
    const answer = runtimeModules.moduleResolution(item);
    const path = answerPath(answer);
    if (!!(path !== null && isSame(path, request.path))) continue;
    answers.push(answer);
  }
  for (const buf of bufs) {
    const answer: HostResolution = { kind: HostResolutionKind.Path, value: buf };
    const path = answerPath(answer);
    if (!!(path !== null && isSame(path, request.path))) continue;
    answers.push(answer);
  }
  const declarations = runtimeModules.declarationsOfModule(request.path);
  if (declarations !== null) {
    answers.push({ kind: HostResolutionKind.Path, value: declarations });
  }
  source.builtins.become(resolved);
  return answers.moved();
}

function resolveBuiltins(input: BuiltinUseInput, request: Pinned<FinishedFile>, dialect: SourceDialect): Pinned<ResolvedBuiltins> {
  const targets = pinned(collectImportTargets(request.analysis.importSites, request.resolutions));
  return resolveFile(
    new ResolveInput(
      request.hir,
      request.bound,
      request.analysis.decisions,
      request.atoms,
      request.analysis.moduleFormat,
      ImportTargets.new(targets.all()),
      input.names,
      input.platform,
      dialect,
      input.replaced,
      input.runsTests,
      input.holdsLanguage,
      input.isTextAsked,
    ),
  );
}

function collectImportTargets(
  sites: Lasting<ImportSite[]>,
  resolutions: Lasting<SiteResolution[]>,
): Vec<[ImportSiteKind, RuntimeModule | null]> {
  const count = Math.min(sites.length, resolutions.length);
  const targets = pinned(new Vec<[ImportSiteKind, RuntimeModule | null]>());
  targets.reserve(count);
  for (let i = 0; i < count; i++) {
    targets.push([sites[i].kind, targetModule(resolutions[i])]);
  }
  sharedSortUnstableByKey<[ImportSiteKind, RuntimeModule | null], ImportSiteKind>(targets.all(), target => target[0], importSiteKindCmp);
  return targets.moved();
}

function targetModule(resolution: SiteResolution): RuntimeModule | null {
  let id: HostModuleId;
  matched: {
    switch (resolution.kind) {
      case SiteResolutionKind.Constant: {
        const x = resolution.value;
        switch (x.kind) {
          case CodeResolutionKind.HostModule:
            id = x.value;
            break matched;
          case CodeResolutionKind.File: {
            const file = x.value;
            const hostModule = file.hostModule;
            if (hostModule === null) return null;
            id = hostModule;
            break matched;
          }
          case CodeResolutionKind.External:
            if (isText(x.specifier, "bun") && x.what === ExternalKind.HostValue) return RuntimeModule.Bun;
            return null;
          case CodeResolutionKind.Erased:
          case CodeResolutionKind.NotFound:
            return null;
        }
        unreachable();
      }
      case SiteResolutionKind.Computed:
        return null;
    }
  }
  return runtimeModuleFromRegistryId(id);
}

function answerPath(answer: HostResolution): Bytes | null {
  "use inline";
  if (answer.kind === HostResolutionKind.Path || answer.kind === HostResolutionKind.ModuleSource) {
    const path =
      answer.kind === HostResolutionKind.Path
        ? answer.value
        : answer.kind === HostResolutionKind.ModuleSource
          ? answer.path
          : unreachable();
    return path.bytes();
  }
  return null;
}
