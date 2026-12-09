"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import { allocSliceFillCopy } from "../../model/alloc/mimalloc-arena.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Interner, SemaAtom } from "../atom.ts";
import { type ImportSpecifier, ImportSpecifierKind } from "../import-sites.ts";
import { type FileId, type Files, type Module, OfFileId, sliceIn } from "../program.ts";
import {
  type CodeAnswer,
  CodeAnswerKind,
  type ComputedTarget,
  ComputedTargetKind,
  type ComputedTargets,
  ComputedTargetsKind,
  type HostModuleId,
} from "./code-graph.ts";
import { type LoadedCode, candidatesOf, fileOf, fileOfCandidate } from "./code-imports.ts";
import {
  type CodeFile,
  type CodeResolution,
  CodeResolutionKind,
  type ComputedCandidate,
  ComputedCandidateKind,
  ComputedResolutionKind,
  type ComputedSpelling,
  ComputedUnknown,
  ExternalKind,
  type SiteResolution,
  SiteResolutionKind,
} from "../resolve/code.ts";
import { sharedSortUnstable } from "../util.ts";

export function findAnswersSoFar(
  atoms: Pinned<Interner>,
  code: Pinned<LoadedCode>,
  targetFiles: Lasting<(FileId | null)[]>,
): [Pinned<Vec<CodeAnswer>>, Pinned<Vec<CodeAnswer>>] {
  const lent: Gc<Ref<Lasting<(u32 | null)[]>>> = new Ref<Lasting<(u32 | null)[]>>(targetFiles);
  const sites = code.analyzed.analysis.importSites;
  const written = pinned(roomy<CodeAnswer>(sites.length));
  const all = code.resolutions.all();
  const count = Math.min(sites.length, all.length);
  for (let i = 0; i < count; i++) {
    const site = sites[i];
    const resolution = all[i];
    let file: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (resolution.kind === SiteResolutionKind.Constant) {
      const resolution2 = resolution.value;
      file = fileOf(resolution2);
      candidates = [];
    } else {
      const resolution2 = resolution.value;
      file = null;
      candidates = candidatesOf(resolution2);
    }
    const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
    let count2 = 0;
    for (const codeFile of codeFiles) count2++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count2++;
    }
    const waits = subarray(lent.value, 0, count2).some(other => other === null);
    written.push(
      !waits
        ? answerOf(atoms, site.specifier, resolution, lent)
        : waits && resolution.kind === SiteResolutionKind.Constant
          ? { kind: CodeAnswerKind.Erased }
          : { kind: CodeAnswerKind.Computed, value: { kind: ComputedTargetsKind.All } },
    );
    if (waits) {
      const left = lent.value;
      lent.value = subarray(left, Math.min(count2 - 1, left.length));
      const lentLeft = lent.value;
      if (lentLeft.length > 0) lent.value = subarray(lentLeft, 1);
    }
  }
  const implied = pinned(roomy<CodeAnswer>(code.implied.length));
  for (const resolution of code.implied.all()) {
    const waits = resolution.kind === CodeResolutionKind.File && lent.value.length > 0 && lent.value[0] === null;
    let codeAnswer: CodeAnswer;
    if (!waits) {
      codeAnswer = constantAnswer(atoms, null, resolution, lent);
    } else {
      const left = lent.value;
      if (left.length > 0) lent.value = subarray(left, 1);
      codeAnswer = { kind: CodeAnswerKind.Erased };
    }
    implied.push(codeAnswer);
  }
  return [written, implied];
}

export function filesOrderCodeFiles(self: Files, seen: Lasting<boolean[]>, libs: Pinned<Vec<FileId>>, others: Pinned<Vec<FileId>>): void {
  if (!self.codeGraph.isCompileBuild) return;
  const all = self.codeGraph.entryPoints;
  const end = self.modules.length;
  const stack = pinned(new Vec<[u32, usize]>());
  const count = all.length;
  const count2 = count + end;
  for (let i = 0; i < count2; i++) {
    const root = i < count ? all[i] : i - count;
    const old = seen[root];
    seen[root] = true;
    if (!old) stack.push([root, 0]);
    for (;;) {
      const last = stack.length - 1;
      if (stack.length === 0) break;
      const [file, next] = stack.room[last];
      const module = self.modules.room[file];
      const edge = edgeAt(module.module.module, next);
      if (edge !== null) {
        stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
        const old = seen[edge];
        seen[edge] = true;
        if (!old) stack.push([edge, 0]);
      } else {
        if (module.module.module.isLib) libs.push(file);
        else others.push(file);
        if (stack.length > 0) stack.pop();
      }
    }
  }
}

function edgeAt(module: Pinned<Module>, index: usize): FileId | null {
  "use inline";
  if (index < module.edges.length) {
    const edge = module.edges[index];
    return edge;
  }
  const at = index - module.edges.length;
  return at < module.codeEdges.length ? module.codeEdges[at] : null;
}

function targetFilesNextFile(self: Ref<Lasting<(FileId | null)[]>>): FileId | null {
  const left = self.value;
  if (left.length > 0) self.value = subarray(left, 1);
  const target = left.length > 0 ? left[0] : undefined;
  return target !== undefined ? target : null;
}

export function answerOf(
  atoms: Pinned<Interner>,
  written: ImportSpecifier,
  resolution: SiteResolution,
  targets: Ref<Lasting<(FileId | null)[]>>,
): CodeAnswer {
  let cause: ComputedUnknown | null;
  let candidates: Lasting<ComputedCandidate[]>;
  let spellings: Lasting<ComputedSpelling[]>;
  switch (resolution.kind) {
    case SiteResolutionKind.Constant: {
      const resolution2 = resolution.value;
      const written2 = written.kind === ImportSpecifierKind.Constant ? written.value : null;
      return constantAnswer(atoms, written2, resolution2, targets);
    }
    case SiteResolutionKind.Computed:
      if (resolution.value.kind === ComputedResolutionKind.Candidates) {
        const resolutionCandidates = resolution.value.candidates;
        const resolutionSpellings = resolution.value.spellings;
        cause = null;
        candidates = resolutionCandidates;
        spellings = resolutionSpellings;
        break;
      }
      if (resolution.value.kind === ComputedResolutionKind.All) {
        const resolutionCause = resolution.value.cause;
        const hostModules = resolution.value.hostModules;
        cause = resolutionCause;
        candidates = hostModules;
        spellings = [];
        break;
      }
      unreachable();
  }
  const candidatesTargets = pinned(candidateTargets(candidates, targets));
  const atomsTargets = computedTargets(atoms, cause, candidatesTargets.all(), spellings);
  const box = boxed(atomsTargets);
  return { kind: CodeAnswerKind.Computed, value: box.value };
}

function candidateTargets(candidates: Lasting<ComputedCandidate[]>, targets: Ref<Lasting<(FileId | null)[]>>): Vec<ComputedTarget | null> {
  const all = pinned(new Vec<ComputedTarget | null>());
  all.reserve(candidates.length);
  for (const candidate of candidates) {
    let computedTarget: ComputedTarget | null;
    if (candidate.kind === ComputedCandidateKind.File) {
      const file = targetFilesNextFile(targets);
      computedTarget = file !== null ? { kind: ComputedTargetKind.File, value: file } : null;
    } else {
      const module = candidate.value;
      computedTarget = { kind: ComputedTargetKind.HostModule, value: module };
    }
    all.push(computedTarget);
  }
  return all.moved();
}

function computedTargets(
  atoms: Pinned<Interner>,
  cause: ComputedUnknown | null,
  targets: Lasting<(ComputedTarget | null)[]>,
  spellings: Lasting<ComputedSpelling[]>,
): ComputedTargets {
  const files = pinned(new Vec<u32>());
  const hostModules = pinned(new Vec<u32>());
  for (const target of targets) {
    if (target === null) continue;
    if (target.kind === ComputedTargetKind.File) {
      const file = target.value;
      files.push(file);
    } else {
      const module = target.value;
      hostModules.push(module);
    }
  }
  const hostModules2 = sortedSetIn(hostModules);
  const hasEveryTarget = targets.every(x => x !== null);
  const missingTarget = !hasEveryTarget ? ComputedUnknown.ExternalCandidate : null;
  const cause2 = cause ?? missingTarget;
  if (cause2 !== null) return { kind: ComputedTargetsKind.All };
  const spellings2 = pinned(new Vec<[u32, ComputedTarget]>());
  for (const spelling of spellings) {
    const f = (it: ComputedSpelling): [SemaAtom, ComputedTarget] | null => {
      const intern = atoms.intern(it.text);
      const target = targets[it.candidate];
      if (target === null) return null;
      return [intern, target];
    };
    const atom = f(spelling);
    if (atom === null) continue;
    spellings2.push(atom);
  }
  return {
    kind: ComputedTargetsKind.Modules,
    files: sortedSetIn(files),
    hostModules: hostModules2,
    spellings: sliceIn<[SemaAtom, ComputedTarget]>(spellings2.all()),
  };
}

export function constantAnswer(
  atoms: Pinned<Interner>,
  written: SemaAtom | null,
  resolution: CodeResolution,
  targets: Ref<Lasting<(FileId | null)[]>>,
): CodeAnswer {
  switch (resolution.kind) {
    case CodeResolutionKind.File: {
      const file = resolution.value;
      const target = targetFilesNextFile(targets);
      if (target !== null) return { kind: CodeAnswerKind.File, value: target };
      return { kind: CodeAnswerKind.External, specifier: written ?? atoms.intern(file.path), what: ExternalKind.UncompiledCode };
    }
    case CodeResolutionKind.HostModule: {
      const module = resolution.value;
      return { kind: CodeAnswerKind.HostModule, value: module };
    }
    case CodeResolutionKind.External: {
      const { specifier, what: kind } = resolution;
      return { kind: CodeAnswerKind.External, specifier: atoms.intern(specifier), what: kind };
    }
    case CodeResolutionKind.Erased:
      return { kind: CodeAnswerKind.Erased };
    case CodeResolutionKind.NotFound: {
      const failure = resolution.value;
      return { kind: CodeAnswerKind.NotFound, value: failure };
    }
  }
}

export function hostModulesOf(answer: CodeAnswer): Lasting<HostModuleId[]> {
  "use inline";
  if (answer.kind === CodeAnswerKind.HostModule) {
    const module = answer.value;
    return [module];
  }
  return [];
}

export function uniqueFiles(targets: Lasting<(FileId | null)[]>): Vec<FileId> {
  const seen = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  const all = pinned(new Vec<u32>());
  for (const target of targets) {
    if (target === null) continue;
    if (!seen.insert(target)) continue;
    all.push(target);
  }
  return all.moved();
}

export function fileSetIn(fileCount: usize, members: Lasting<FileId[]>): Lasting<boolean[]> {
  if (members.length === 0) return [];
  const isMember = allocSliceFillCopy(fileCount, false);
  for (const file of members) isMember[file] = true;
  return isMember;
}

export function sortedSetIn<T extends number>(members: Pinned<Vec<T>>): Lasting<T[]> {
  sharedSortUnstable<T>(members.all(), u32Cmp);
  members.dedup((x, y) => x === y);
  return sliceIn<T>(members.all());
}
