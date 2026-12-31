import { Problems } from "./declarations.ts";
import { namedBuiltinsOf } from "./emit-cpp-names.ts";
import { emitMacroList, joinBlocks } from "./emit-cpp-support.ts";
import { fileHeader } from "./emit-rust-ids.ts";
import type { ModelBuiltin, TableFeature, TableModel } from "./model.ts";
import { compareBytes } from "./paths.ts";
import type { BuiltinKind, FeatureName } from "./vocabulary.ts";

type StubKind = "Throw";

interface GuardedSymbol {
  symbol: string;
  feature: FeatureName;
  stub: StubKind;
  builtin: ModelBuiltin;
}

function stubOfKind(kind: BuiltinKind): StubKind | null {
  switch (kind) {
    case "Constructor":
    case "Function":
    case "Method":
    case "Accessor":
    case "NativeBinding":
      return "Throw";
    case "Namespace":
    case "Prototype":
    case "DataProperty":
    case "Constant":
      return null;
  }
}

function findGuardedSymbols(
  builtin: ModelBuiltin,
  engineFeatures: ReadonlySet<FeatureName>,
  problems: Problems,
): GuardedSymbol[] {
  if (builtin.origin !== "Engine") return [];
  const guard = builtin.attachments.featureUses.find(use => use.isGuard);
  const stub = stubOfKind(builtin.kind);
  if (guard === undefined || stub === null) return [];
  const { feature } = guard;
  if (!engineFeatures.has(feature)) {
    problems.add(null, `${builtin.text} is an engine entry guarded by ${feature}, which is not an engine feature`);
    return [];
  }
  return builtin.attachments.nativeSymbols.map(symbol => ({ symbol, feature, stub, builtin }));
}

const featureOfUnguardedFunctions: FeatureName = "BuiltinFunctions";

export function symbolsOf({ attachments }: ModelBuiltin): string[] {
  return [...new Set([...attachments.nativeSymbols, ...attachments.symbolsInPropertyTables])];
}

// Classes of the host have these under a symbol as well, and no row says so.
const namesUnderSymbols: ReadonlySet<string> = new Set(["entries", "values", "inspect"]);

function isUnguardedFunction(builtin: ModelBuiltin): boolean {
  const { kind, name, origin, sameObjectAs, attachments } = builtin;
  if (origin === "Host" && namesUnderSymbols.has(name.text)) return false;
  if (sameObjectAs !== null || symbolsOf(builtin).length === 0) return false;
  if (attachments.featureUses.some(use => use.isGuard || (use.condition === null && use.overload === null)))
    return false;
  return kind === "Function" || kind === "Method";
}

// The link cuts each from its property tables. A trimmed executable has those of which the facts of its program say that they may run.
export function unguardedFunctionsOf(model: TableModel): ModelBuiltin[] {
  const symbolsOfOthers = new Set(
    model.builtins.filter(builtin => builtin.sameObjectAs === null && !isUnguardedFunction(builtin)).flatMap(symbolsOf),
  );
  return model.builtins.filter(
    builtin => isUnguardedFunction(builtin) && !symbolsOf(builtin).some(symbol => symbolsOfOthers.has(symbol)),
  );
}

function compareGuardedSymbols(left: GuardedSymbol, right: GuardedSymbol): number {
  return compareBytes(left.symbol, right.symbol) || left.builtin.id - right.builtin.id;
}

function isFirstWithSymbol(guarded: GuardedSymbol, index: number, sorted: readonly GuardedSymbol[]): boolean {
  return index === 0 || sorted[index - 1].symbol !== guarded.symbol;
}

export function emitCppFeatures(model: TableModel, features: readonly TableFeature[]): string {
  const engineFeatures = features.filter(feature => feature.isEngine).sort((left, right) => left.index - right.index);
  const engineFeatureNames = new Set(engineFeatures.map(feature => feature.name));
  const problems = new Problems();
  const positions = new Map(namedBuiltinsOf(model).map((builtin, position) => [builtin, position]));
  const unguarded = unguardedFunctionsOf(model).filter(
    builtin =>
      builtin.origin === "Engine" && positions.has(builtin) && engineFeatureNames.has(featureOfUnguardedFunctions),
  );
  const guardedSymbols = [
    ...model.builtins.flatMap(builtin => findGuardedSymbols(builtin, engineFeatureNames, problems)),
    ...unguarded.flatMap(builtin =>
      symbolsOf(builtin).map(
        (symbol): GuardedSymbol => ({ symbol, feature: featureOfUnguardedFunctions, stub: "Throw", builtin }),
      ),
    ),
  ]
    .sort(compareGuardedSymbols)
    .filter(isFirstWithSymbol);
  problems.throwIfAny();
  const formatGuardedSymbol = ({ symbol, feature, stub, builtin }: GuardedSymbol): string =>
    `${symbol}, ${feature}, ${stub}, ${positions.get(builtin)}`;
  const blocks = [
    `${fileHeader}#pragma once`,
    emitMacroList(
      "FOR_EACH_ENGINE_REMOVABLE_FEATURE",
      engineFeatures.map(({ name, index }) => `${name}, ${index}`),
    ),
    emitMacroList("FOR_EACH_GUARDED_ENGINE_SYMBOL", guardedSymbols.map(formatGuardedSymbol)),
    `namespace JSC {\ninline constexpr unsigned numberOfEngineRemovableFeatures = ${engineFeatures.length};\n}`,
  ];
  return `${joinBlocks(blocks)}\n`;
}
