"use on demand";
"use among threads";
import { failureOf } from "../../rust/core.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import type { AstRef } from "../ast/index.ts";
import { type ArrayHashMap, arrayHashMapAstRefVariableBindingAutoContextAstAllocDefault_Default } from "../collections/array-hash-map.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import { type CompilerError, ErrorCategory, ThrownCompilerError, compilerErrorOrDiagnosticCategory } from "./diagnostics/index.ts";
import { Environment, OutputMode } from "./hir/environment.ts";
import { type EnvironmentConfig, ExhaustiveEffectDepsMode } from "./hir/environment-config.ts";
import {
  type HirFunction,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  type ReactFunctionType,
  type VariableBinding,
} from "./hir/index.ts";
import { ProgramContext } from "./imports.ts";
import { arrayHashMapEntriesInsert_AstRefVariableBinding2, newIndexMap } from "./index.ts";
import { buildHirLower } from "./lowering/build-hir/index.ts";
import type { FunctionNode } from "./lowering/hir-builder.ts";
import { ReactCompilerOptions } from "./options.ts";
import { runAnalysisPasses, runReactiveScopePasses } from "./pipeline.ts";
import type { Host } from "./program.ts";

/** What the compiler says of a function. */
class Linted implements Value {
  constructor(
    /** Upstream's `env.logErrors()`: what is reported whatever becomes of the function. */
    readonly logged: Pinned<CompilerError>,
    /**
     * `Err`: why the function is not compiled. An error that a pass throws is alone in it: what
     * the passes before it have recorded is dropped, as upstream drops it.
     */
    readonly result: true | ThrownCompilerError,
  ) {}
}

/** Categories of what the compiler says. */
export type Categories = u32;

export function categoriesWith(self: Categories, category: ErrorCategory): Categories {
  "use inline";
  return (self | (1 << category)) >>> 0;
}

export function categoriesHas(self: Categories, category: ErrorCategory): boolean {
  "use inline";
  return (self & (1 << category)) !== 0;
}

/** One of those that a pass throws. */
export function categoriesHasThrown(self: Categories): boolean {
  "use inline";
  return categoriesHas(self, ErrorCategory.Todo) || categoriesHas(self, ErrorCategory.Invariant);
}

/** For which functions the passes after the validations run. They take as long as all before them. */
const enum LatePassesKind {
  /**
   * Where they can change what is said in one of these categories, of which `Todo` and
   * `Invariant` are none: an error is recorded, which an error of theirs would drop, or there
   * is manual memoization to validate.
   */
  WhereTheyCount,
  /**
   * Also where they can say a `Todo`, which is about a function declaration that is referred
   * to before it. Their invariants are not looked for.
   */
  AlsoForTodos,
  Always,
}
type LatePasses =
  | { readonly kind: LatePassesKind.WhereTheyCount; readonly value: Categories }
  | { readonly kind: LatePassesKind.AlsoForTodos }
  | { readonly kind: LatePassesKind.Always };

function latePassesRun(self: LatePasses, hir: Pinned<HirFunction>, env: Pinned<Environment>): boolean {
  const isStartOfMemoization = (value: InstructionValue): boolean => {
    if (value.kind === InstructionValueKind.StartMemoize) return true;
    return false;
  };
  const isHoistedFunction = (value: InstructionValue): boolean => {
    if (value.kind === InstructionValueKind.DeclareContext && value.lvalue.kind === InstructionKind.HoistedFunction) return true;
    return false;
  };
  switch (self.kind) {
    case LatePassesKind.Always:
      return true;
    case LatePassesKind.WhereTheyCount: {
      const wanted = self.value;
      const validatesMemoization =
        categoriesHas(wanted, ErrorCategory.PreserveManualMemo) || categoriesHas(wanted, ErrorCategory.MemoDependencies);
      return (
        env.errors.details.all().some(x => categoriesHas(wanted, compilerErrorOrDiagnosticCategory(x))) ||
        (validatesMemoization && hasInstruction(hir, env, isStartOfMemoization))
      );
    }
  }
  if (env.hasErrors() || hasInstruction(hir, env, isStartOfMemoization)) return true;
  switch (self.kind) {
    case LatePassesKind.AlsoForTodos:
      return hasInstruction(hir, env, isHoistedFunction);
  }
}

/**
 * `wanted`: what is said in another category need not be said.
 *
 * `isMoreRecorded`: the caller has errors of its own for the function that are wanted, which
 * an error that a pass throws drops like those that the passes record.
 */
export function lintFunction(
  func: FunctionNode,
  host: Host,
  fnType: ReactFunctionType,
  config: Pinned<EnvironmentConfig>,
  importBindings: Lasting<[AstRef, VariableBinding][]>,
  wanted: Categories,
  isMoreRecorded: boolean,
): Linted {
  const wantsThrown = categoriesHasThrown(wanted);
  const latePasses: LatePasses = isMoreRecorded
    ? { kind: LatePassesKind.Always }
    : wantsThrown
      ? { kind: LatePassesKind.AlsoForTodos }
      : { kind: LatePassesKind.WhereTheyCount, value: wanted };
  const config2 = pinned(config.clone());
  // A validation throws only a `Todo` or an `Invariant`, and that for no reason of its own.
  if (!wantsThrown) {
    config2.validateHooksUsage &&= categoriesHas(wanted, ErrorCategory.Hooks);
    if (!categoriesHas(wanted, ErrorCategory.CapitalizedCalls)) config2.validateNoCapitalizedCalls = null as Pinned<Vec<string>> | null;
    config2.validateNoDerivedComputationsInEffects &&= categoriesHas(wanted, ErrorCategory.EffectDerivationsOfState);
    if (!categoriesHas(wanted, ErrorCategory.EffectExhaustiveDependencies))
      config2.validateExhaustiveEffectDependencies = ExhaustiveEffectDepsMode.Off;
  }
  const bindings = pinned(newIndexMap(arrayHashMapAstRefVariableBindingAutoContextAstAllocDefault_Default));
  for (const [ref_, binding] of importBindings) arrayHashMapEntriesInsert_AstRefVariableBinding2(bindings, ref_, binding);
  const context = pinned(ProgramContext.new(ReactCompilerOptions.default(), null, null, false));
  context.outputMode = OutputMode.Lint;
  const env = pinned(Environment.withConfig(config2));
  env.fnType = fnType;
  env.outputMode = OutputMode.Lint;
  env.seedUidKnownNames(HashSet.default2(OfBytes3));
  const result = failureOf(() => run(func, host, env, context, bindings, latePasses, wantsThrown), ThrownCompilerError);
  return new Linted(context.logged.moved(), result);
}

function run(
  func: FunctionNode,
  host: Host,
  env: Pinned<Environment>,
  context: Pinned<ProgramContext>,
  importBindings: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
  latePasses: LatePasses,
  wantsThrown: boolean,
): void {
  const hir = pinned(buildHirLower(func, null, host, env, importBindings));
  if (env.hasInvariantErrors()) throw new ThrownCompilerError(env.takeInvariantErrors());
  let wasFollowed: boolean = true;
  const isFollowed = (hir: Pinned<HirFunction>, env: Pinned<Environment>): boolean => {
    wasFollowed = latePassesRun(latePasses, hir, env);
    return wasFollowed;
  };
  const isFollowed2: ((a: Pinned<HirFunction>, b: Pinned<Environment>) => boolean) | null = wantsThrown ? null : isFollowed;
  runAnalysisPasses(hir, env, context, isFollowed2);
  if (latePassesRun(latePasses, hir, env)) runReactiveScopePasses(hir, env, context);
  if (env.hasErrors()) throw new ThrownCompilerError(env.takeErrors());
}

/** In the function or in a function in it. */
function hasInstruction(hir: Pinned<HirFunction>, env: Pinned<Environment>, isOne: (a: InstructionValue) => boolean): boolean {
  const hirFunctions = env.functions.all();
  let found: boolean = false;
  outer: {
    for (const item of [hir] as const) {
      if (item.instructions.all().some(x => isOne(x.value))) {
        found = true;
        break outer;
      }
    }
    for (const hirFunction of hirFunctions) {
      if (hirFunction.instructions.all().some(x => isOne(x.value))) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}
