"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Cx } from "../../context.ts";
import { Flavor } from "../../react-compiler/compile.ts";
import { report, reportAsEslint, ruleStarts } from "../../react-compiler/rule.ts";
import { Fixable, Kind, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ErrorCategory } from "../../../react-compiler/diagnostics/index.ts";
import type { Json } from "../../../sema/json.ts";

/** (name, category, its kind in oxlint, whether it's in the plugin's `recommended` config) */
const RULES: Lasting<[string, ErrorCategory, Kind, boolean][]> = [
  ["capitalized-calls", ErrorCategory.CapitalizedCalls, Kind.Problem, false],
  ["config", ErrorCategory.Config, Kind.Problem, true],
  ["error-boundaries", ErrorCategory.ErrorBoundaries, Kind.Problem, true],
  ["exhaustive-effect-dependencies", ErrorCategory.EffectExhaustiveDependencies, Kind.Problem, false],
  ["fbt", ErrorCategory.FBT, Kind.Problem, false],
  ["gating", ErrorCategory.Gating, Kind.Problem, true],
  ["globals", ErrorCategory.Globals, Kind.Problem, true],
  ["hooks", ErrorCategory.Hooks, Kind.Problem, false],
  ["immutability", ErrorCategory.Immutability, Kind.Problem, true],
  ["incompatible-library", ErrorCategory.IncompatibleLibrary, Kind.Problem, true],
  ["invariant", ErrorCategory.Invariant, Kind.Suggestion, false],
  ["memo-dependencies", ErrorCategory.MemoDependencies, Kind.Problem, false],
  ["memoized-effect-dependencies", ErrorCategory.EffectDependencies, Kind.Problem, false],
  ["no-deriving-state-in-effects", ErrorCategory.EffectDerivationsOfState, Kind.Suggestion, false],
  ["preserve-manual-memoization", ErrorCategory.PreserveManualMemo, Kind.Problem, true],
  ["purity", ErrorCategory.Purity, Kind.Problem, true],
  ["refs", ErrorCategory.Refs, Kind.Problem, true],
  ["rule-suppression", ErrorCategory.Suppression, Kind.Suggestion, false],
  ["set-state-in-effect", ErrorCategory.EffectSetState, Kind.Problem, true],
  ["set-state-in-render", ErrorCategory.RenderSetState, Kind.Problem, true],
  ["static-components", ErrorCategory.StaticComponents, Kind.Problem, true],
  ["syntax", ErrorCategory.Syntax, Kind.Suggestion, false],
  ["todo", ErrorCategory.Todo, Kind.Suggestion, false],
  ["unsupported-syntax", ErrorCategory.UnsupportedSyntax, Kind.Suggestion, true],
  ["use-memo", ErrorCategory.UseMemo, Kind.Problem, true],
  ["void-use-memo", ErrorCategory.VoidUseMemo, Kind.Problem, false],
];

const REACT_CAPITALIZED_CALLS_RULES_AT_HAND: Inline<Lasting<[string, ErrorCategory, Kind, boolean][]>, 26> = RULES.slice();

/**
 * A React Compiler rule, which reports the diagnostics of one category. `RULE` below `RULES.len()` is oxlint's
 * `react/..` rule for that entry of `RULES`. From `RULES.len()` on it's eslint-plugin-react-hooks' `react-hooks/..`
 * rule for the same entries.
 *
 * The plugin's rule has one option, an object that's merged into the compiler's options. It's ignored here.
 */
export class CompilerRule<RULE_ extends Exact<number>> implements Value {
  constructor(readonly rule: RULE_) {}

  static META<RULE_ extends Exact<number>>(rule: RULE_): Pinned<Meta> {
    "use inline";
    const [name, category, kind, isRecommended] = REACT_CAPITALIZED_CALLS_RULES_AT_HAND[rule % 26];
    const suggests =
      category === ErrorCategory.MemoDependencies ||
      category === ErrorCategory.EffectExhaustiveDependencies ||
      category === ErrorCategory.Syntax;
    const pluginMeta = pinned(
      Meta.withPlugin(Plugin.ReactHooks, name, Kind.Problem)
        .withFixable(Fixable.Code)
        .getHasSuggestions()
        .getNeverFixes()
        .reportsOnCreation(),
    );
    const pluginMeta2 = suggests ? pinned(pluginMeta.copy()) : pinned(pluginMeta.getNeverSuggests());
    const x = rule < 26 ? Flavor.Oxlint : Flavor.Eslint;
    return x === Flavor.Oxlint
      ? Meta.oxlint(Plugin.React, name, kind)
      : x === Flavor.Eslint && isRecommended
        ? pluginMeta2.recommended()
        : pluginMeta2.copy();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RULE_ extends Exact<number>>(given: Lasting<Json[]>, rule: RULE_): CompilerRule<RULE_> {
    return new CompilerRule<RULE_>(rule);
  }

  start(file: File): true | null {
    "use inline";
    return (
      ruleStarts(file, this.rule < 26 ? Flavor.Oxlint : Flavor.Eslint, REACT_CAPITALIZED_CALLS_RULES_AT_HAND[this.rule % 26][1]) || null
    );
  }

  finish(cx: Pinned<Cx<CompilerRule<RULE_>>>): void {
    if ((this.rule < 26 ? Flavor.Oxlint : Flavor.Eslint) === Flavor.Oxlint) {
      report(cx, REACT_CAPITALIZED_CALLS_RULES_AT_HAND[this.rule % 26][1]);
      return;
    }
    reportAsEslint(cx, REACT_CAPITALIZED_CALLS_RULES_AT_HAND[this.rule % 26][1]);
  }
}
