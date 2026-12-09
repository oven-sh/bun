"use on demand";
import { filled, madeTimes } from "../../rust/vec.ts";
import { u64 } from "dough";

const enum FileStep {
  LoadCode,
  ParseCode,
  TransformTree,
  Bind,
  Fold,
  FindImportSites,
  ResolveImports,
  FindBuiltins,
  LoadTypes,
  ParseTypes,
  Check,
  Lower,
  Commit,
  /** Instructions of visits whose task was discarded. */
  Discarded,
}

export const FILE_STEP_ALL: Lasting<FileStep[]> = [
  FileStep.LoadCode,
  FileStep.ParseCode,
  FileStep.TransformTree,
  FileStep.Bind,
  FileStep.Fold,
  FileStep.FindImportSites,
  FileStep.ResolveImports,
  FileStep.FindBuiltins,
  FileStep.LoadTypes,
  FileStep.ParseTypes,
  FileStep.Check,
  FileStep.Lower,
  FileStep.Commit,
  FileStep.Discarded,
];

export function fileStepName(self: FileStep): string {
  switch (self) {
    case FileStep.LoadCode:
      return "load code, the rest";
    case FileStep.ParseCode:
      return "parse code";
    case FileStep.TransformTree:
      return "transform the tree";
    case FileStep.Bind:
      return "bind";
    case FileStep.Fold:
      return "fold";
    case FileStep.FindImportSites:
      return "find import sites";
    case FileStep.ResolveImports:
      return "resolve imports";
    case FileStep.FindBuiltins:
      return "find built-ins";
    case FileStep.LoadTypes:
      return "load types, the rest";
    case FileStep.ParseTypes:
      return "parse and bind types";
    case FileStep.Check:
      return "check";
    case FileStep.Lower:
      return "lower";
    case FileStep.Commit:
      return "commit";
    default:
      return "discarded visits";
  }
}

export const COUNTS: Lasting<Lasting<u64[]>[]> = madeTimes<Lasting<u64[]>>(14, (): Lasting<u64[]> => filled<u64>(2, 0n));

export type InstructionCounter = i32;
