"use on demand";
"use among threads";
import { at5, with5 } from "../../../rust/lists.ts";
import "../../model/rustc-hash.ts";
import { KNOWN_function, KNOWN_object, KNOWN_string, type SemaAtom } from "../atom.ts";
import type { BoundInInArena } from "../bind/index.ts";
import { BindingTag, CodeUnitKind, CommonJsVariable, hasMappedArguments } from "../bind/runtime.ts";
import { Effects, FOLDED_UNKNOWN, type Folded, conditionsGet, conditionsInsert, effectsCmp } from "./folder.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { type ExprId, ExprKindTag } from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import { isFreeCommonJs } from "../import-sites/call-sites.ts";
import { EsmSyntax } from "../module-format.ts";
import { fileEsmSyntax } from "../module-format/esm-syntax.ts";
import { collectThisOfFile } from "../module-format/this-of-file.ts";
import type { FileInInArena } from "../node.ts";
import { positionSetContains } from "../util.ts";

export class LoaderNames implements Value {
  constructor(
    readonly esmSyntax: EsmSyntax,
    readonly isStored: [boolean, boolean, boolean, boolean, boolean],
    readonly isStoredOutOfSight: boolean,
  ) {}

  static of(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): LoaderNames {
    let isStored: [boolean, boolean, boolean, boolean, boolean] = [false, false, false, false, false];
    const all = bound.runtime.unboundNameStores();
    for (const [target] of all) {
      const binding = bound.binding(target);
      if (binding.kind === BindingTag.CommonJs) {
        const variable = binding.value;
        isStored = with5(isStored, variable, true);
      }
    }
    const namesMappedArguments = bound.fileUsesArguments() && hasMappedArguments(hir, { kind: CodeUnitKind.File });
    return new LoaderNames(fileEsmSyntax(hir), isStored, namesMappedArguments || bound.runtime.evalScopes().length !== 0);
  }
}

function folderCommonjsTypeOf(variable: CommonJsVariable): SemaAtom {
  "use inline";
  switch (variable) {
    case CommonJsVariable.Module:
    case CommonJsVariable.Exports:
      return KNOWN_object;
    case CommonJsVariable.Require:
      return KNOWN_function;
    default:
      return KNOWN_string;
  }
}

function loaderNames(self: Pinned<Folder>): LoaderNames {
  "use inline";
  return (self.loaderNames ??= LoaderNames.of(self.hir, self.bound));
}

export function isReplacedByDefine(self: Pinned<Folder>, e: ExprId): boolean {
  const state2 = self.pathStates.get(e);
  return state2 !== null && self.inputs.withValueOf(state2) !== null;
}

export function findLoaderName(self: Pinned<Folder>, e: ExprId): CommonJsVariable | null {
  const binding = self.bound.binding(e);
  if (binding.kind !== BindingTag.CommonJs) return null;
  const variable = binding.value;
  if (!isFreeCommonJs(self.hir, self.bound, e, variable) || isReplacedByDefine(self, e)) return null;
  const names = loaderNames(self);
  const isNameOfCommonjsAlone = variable === CommonJsVariable.Module || variable === CommonJsVariable.Exports;
  const isUnchanged =
    !at5(names.isStored, variable) &&
    !names.isStoredOutOfSight &&
    !(isNameOfCommonjsAlone && names.esmSyntax === EsmSyntax.ExportOrTopLevelAwait);
  return isUnchanged ? variable : null;
}

function isThisOfCommonjsFile(self: Pinned<Folder>, e: ExprId): boolean {
  if (!(self.hir.exprs[e].kind.kind === ExprKindTag.This && loaderNames(self).esmSyntax === EsmSyntax.None)) return false;
  self.thisOfFile ??= collectThisOfFile(self.hir);
  return positionSetContains(self.thisOfFile, e);
}

export function noteLoaderValue(self: Pinned<Folder>, e: ExprId): Folded {
  conditionsInsert(self.conditions, e, true);
  self.effects.room[e] = Effects.None;
  self.markFoldedByBuildAlone(e);
  return FOLDED_UNKNOWN;
}

export function foldLoaderName(self: Pinned<Folder>, e: ExprId): Folded {
  "use inline";
  if (findLoaderName(self, e) !== null) return noteLoaderValue(self, e);
  return FOLDED_UNKNOWN;
}

export function foldThis(self: Pinned<Folder>, e: ExprId): Folded {
  "use inline";
  if (isThisOfCommonjsFile(self, e)) return noteLoaderValue(self, e);
  return FOLDED_UNKNOWN;
}

export function findTypeOfLoaderValue(self: Pinned<Folder>, operand: ExprId): SemaAtom | null {
  const operand2 = fileInSkipTypeAssertions(self.hir, operand);
  if (isThisOfCommonjsFile(self, operand2)) return KNOWN_object;
  const variable = findLoaderName(self, operand2);
  return variable !== null ? folderCommonjsTypeOf(variable) : null;
}

export function isTruthyWithoutEffects(self: Pinned<Folder>, e: ExprId): boolean {
  "use inline";
  return conditionsGet(self.conditions, e) === true && effectsCmp(self.effects.room[e], Effects.MemberRead) >= 0;
}

export function copyLoaderValue(self: Pinned<Folder>, e: ExprId, source: ExprId): void {
  if (isTruthyWithoutEffects(self, source)) {
    noteLoaderValue(self, e);
    self.effects.room[e] = self.effects.room[source];
  }
}
