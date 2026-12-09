"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, filled, madeTimes, pinned, vecOf } from "../../../rust/vec.ts";
import { findFilesThatUnknownNamesMayRequire } from "../modules/spelled-files.ts";
import { RuntimeModule, runtimeModuleFromRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../../sema/import-sites.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { CodeAnswerKind, ComputedTargetsKind, filesCompiled } from "../../sema/program/code-graph.ts";

const enum Load {
  AheadOfTheBody,
  AtACall,
  NotInTime,
}

function classify(kind: ImportSiteKind, bodiesMayDrainJobs: boolean): Load {
  switch (kind.kind) {
    case ImportSiteKindTag.ImportCall:
      if (bodiesMayDrainJobs) return Load.AtACall;
      return Load.NotInTime;
    case ImportSiteKindTag.ImportEquals:
    case ImportSiteKindTag.Require:
    case ImportSiteKindTag.ImportMetaRequire:
    case ImportSiteKindTag.RequireByTestRunner:
      return Load.AtACall;
    case ImportSiteKindTag.RequireResolve:
    case ImportSiteKindTag.ImportMetaResolve:
    case ImportSiteKindTag.GetBuiltinModule:
    case ImportSiteKindTag.MockModule:
    case ImportSiteKindTag.ImportByTestRunner:
      return Load.NotInTime;
    default:
      return Load.AheadOfTheBody;
  }
}

function importsDrainMicrotasks(files: Files): boolean {
  const all = files.codeGraph.compiledFiles;
  let found: boolean = false;
  outer: for (const part of all) {
    const compiledModule = filesCompiled(files, part);
    if (compiledModule === null) continue;
    for (const codeAnswer of compiledModule.codeAnswers) {
      if (codeAnswer.kind === CodeAnswerKind.HostModule && runtimeModuleFromRegistryId(codeAnswer.value) === RuntimeModule.BunJsc) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

export function findFilesHeldEarly(files: Files): Vec<boolean> {
  const fileCount = files.modules.length;
  const bodiesMayDrainJobs = importsDrainMicrotasks(files);
  const each = pinned(new Vec<u32>());
  const all = pinned(vecOf(madeTimes(fileCount, (): Pinned<Vec<u32>> => each.clone())));
  const each2 = pinned(new Vec<u32>());
  const aheadOfTheBody = pinned(vecOf(madeTimes(fileCount, (): Pinned<Vec<u32>> => each2.clone())));
  const isHeldEarly = pinned(vecOf(filled(fileCount, false)));
  for (const file of files.codeGraph.compiledFiles) {
    const compiled = filesCompiled(files, file)!;
    const importSites = compiled.analysis.importSites;
    const codeAnswers = compiled.codeAnswers;
    const count = Math.min(importSites.length, codeAnswers.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = codeAnswers[i];
      const load = classify(site.kind, bodiesMayDrainJobs);
      let loaded: Lasting<FileId[]>;
      matched: {
        if (load === Load.NotInTime) {
          loaded = [];
          break matched;
        }
        switch (answer.kind) {
          case CodeAnswerKind.File: {
            const answerLoaded = answer.value;
            loaded = [answerLoaded];
            break matched;
          }
          case CodeAnswerKind.Computed:
            if (answer.value.kind === ComputedTargetsKind.Modules) {
              const files = answer.value.files;
              loaded = files;
              break matched;
            }
            if (answer.value.kind === ComputedTargetsKind.All) return vecOf<boolean>(filled(fileCount, true));
            break;
        }
        loaded = [];
      }
      for (const loaded2 of loaded) {
        all.room[file].push(loaded2);
        if (load === Load.AheadOfTheBody) aheadOfTheBody.room[file].push(loaded2);
        isHeldEarly.room[loaded2] ||= load === Load.AtACall;
      }
    }
  }
  const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(all.all());
  const all2 = all.all();
  for (let file = 0; file < all2.length; file++) {
    const targets = all2[file];
    const holds = components.room[componentOf.room[file]].length > 1 || holdsFor(file >>> 0, it => targets.all().includes(it));
    isHeldEarly.room[file] ||= holds;
  }
  for (const loaded of findFilesThatUnknownNamesMayRequire(files).all()) isHeldEarly.room[loaded] = true;
  const isHeldEarlyAll = isHeldEarly.all();
  const count = isHeldEarlyAll.length;
  const pending = pinned(new Vec<u32>());
  for (let item = 0; item < count; item++) {
    if (!isHeldEarlyAll[item]) continue;
    pending.push(item);
  }
  while (pending.length > 0) {
    const file = pending.pop();
    for (const target of aheadOfTheBody.room[file].all()) {
      const old = isHeldEarly.room[target];
      isHeldEarly.room[target] = true;
      if (!old) pending.push(target);
    }
  }
  return isHeldEarly.moved();
}
