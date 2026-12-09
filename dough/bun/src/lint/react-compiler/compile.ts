"use on demand";
"use among threads";
import { bytesNear } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { stripPrefixOfText } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { isCharBoundary } from "../../../rust/texts.ts";
import { Vec, mappedList, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch } from "dough";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { OfString2 } from "../../common/manuals.ts";
import type { Func } from "../ast/decl.ts";
import { nodeAsExpr } from "../ast/node.ts";
import {
  ConvertError,
  type Converted,
  type Recorded,
  RecordedKind,
  RootKind,
  ThrownConvertError,
  type WrappedDefault,
  convert,
} from "./convert.ts";
import { type Detail, DetailKind, Finding, Suggestion, getSpanOfDetail, withSpanOfDetail } from "./finding.ts";
import { LintHost, LintHostAsHost_5 } from "./host.ts";
import { find } from "./oxlint.ts";
import { ThrownVecFindingFinding } from "./records.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import {
  type CompilerDiagnostic,
  type CompilerDiagnosticDetail,
  CompilerDiagnosticDetailKind,
  type CompilerErrorOrDiagnostic,
  CompilerErrorOrDiagnosticKind,
  type CompilerSuggestion,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerError,
} from "../../react-compiler/diagnostics/index.ts";
import { EnvironmentConfig, ExhaustiveEffectDepsMode } from "../../react-compiler/hir/environment-config.ts";
import type { ReactFunctionType } from "../../react-compiler/hir/index.ts";
import { type Categories, categoriesHas, categoriesHasThrown, lintFunction } from "../../react-compiler/lint.ts";
import { type FunctionNode, FunctionNodeKind } from "../../react-compiler/lowering/hir-builder.ts";
import type { Host } from "../../react-compiler/program.ts";
import { BinOp } from "../../sema/hir.ts";

/**
 * Which tool's rules the compiler runs for. Each tool has its own fork of the compiler and compiles different
 * functions.
 */
export const enum Flavor {
  /** oxlint's `react/*` */
  Oxlint,
  /** eslint-plugin-react-hooks' `react-hooks/*` */
  Eslint,
}

/** Per-file state. */
export class Compiler implements Value {
  constructor(
    readonly file: File,
    readonly flavor: Flavor,
    readonly wanted: Categories,
    readonly config: Inline<Pinned<EnvironmentConfig>>,
  ) {}

  static new(file: File, flavor: Flavor, wanted: Categories): Compiler {
    "use inline";
    return new Compiler(file, flavor, wanted, configOf(flavor, file.language.hasNoForeignConfig));
  }

  /**
   * oxc's `pipeline::compileFn::<false>`. `Err` has the failed attempt's diagnostics. Whatever the pipeline logs is
   * appended to `logged` in both cases.
   */
  compileFn(this: Pinned<Compiler>, func: Func, fnType: ReactFunctionType, logged: Pinned<Records<Finding>>): void {
    // Nothing from the previous function is still in use. Most functions are small, so a new heap for each would
    // cost more than it's worth.
    const converted = convert(this.file, func, this.flavor);
    if (converted instanceof ThrownConvertError) {
      if (converted instanceof ThrownConvertError && converted.error === ConvertError.Using) return;
      if (converted instanceof ThrownConvertError && converted.error === ConvertError.ThisParameter)
        throw new ThrownVecFindingFinding(new Records<Finding>());
      throw new ThrownVecFindingFinding(recordsOver(recordsOf([tooDeep()])));
    }
    const host = pinned(LintHost.new(converted, this.file.hir.text));
    const root = converted.root;
    const node: FunctionNode =
      root.kind === RootKind.Function
        ? { kind: FunctionNodeKind.Function, value: root.value }
        : { kind: FunctionNodeKind.Arrow, value: root.value };
    const wanted = this.wanted;
    const lintHostAsHost: Host = new LintHostAsHost_5(host);
    const all = converted.recorded.all();
    const linted = lintFunction(
      node,
      lintHostAsHost,
      fnType,
      this.config,
      converted.importBindings.all(),
      wanted,
      all.some(
        x =>
          categoriesHasThrown(wanted) ||
          categoriesHas(wanted, x.kind === RecordedKind.ImplicitArguments ? ErrorCategory.UnsupportedSyntax : ErrorCategory.Todo),
      ),
    );
    for (const detail of linted.logged.details.all()) {
      let it: Pinned<Finding>;
      if (detail.kind === CompilerErrorOrDiagnosticKind.Diagnostic) {
        const detailIt = detail.value;
        const category = detailIt.category;
        const description = descriptionOf(converted, detailIt);
        const reason = detailIt.reason;
        const compilerDiagnosticDetails = detailIt.details.all();
        const vec = pinned(new Vec<Detail>());
        vec.reserve(compilerDiagnosticDetails.length);
        for (const compilerDiagnosticDetail of compilerDiagnosticDetails) {
          const detail: Detail =
            compilerDiagnosticDetail.kind === CompilerDiagnosticDetailKind.Error
              ? { kind: DetailKind.Error, span: spanOf(converted, compilerDiagnosticDetail.loc), message: compilerDiagnosticDetail.message }
              : { kind: DetailKind.Hint, message: compilerDiagnosticDetail.message };
          vec.push(detail);
        }
        const suggestions = pinned(compileSuggestions(converted, detailIt.suggestions));
        it = new Finding(
          category,
          reason,
          description,
          /* details */ vec.moved(),
          suggestions.moved(),
          /* isErrorDetail */ false,
          /* functionSpan */ null,
        );
      } else {
        const detailIt = detail.value;
        it = new Finding(
          detailIt.category,
          detailIt.reason,
          detailIt.description,
          vecOf([{ kind: DetailKind.Error, span: spanOf(converted, detailIt.loc), message: null }]),
          compileSuggestions(converted, detailIt.suggestions),
          /* isErrorDetail */ true,
          /* functionSpan */ null,
        );
      }
      logged.push(it);
    }
    const recordeds = converted.recorded.all();
    // The JSX is a call in the converted tree, and this is the lowering's diagnostic for that call. `recorded`
    // already has the right one.
    const file = this.file;
    const error = linted.result;
    if (!(error instanceof ThrownCompilerError) && converted.recorded.length === 0) return;
    let all2: Pinned<Records<Finding>>;
    if (!(error instanceof ThrownCompilerError)) {
      const records = pinned(new Records<Finding>());
      records.reserve(recordeds.length);
      for (const recorded of recordeds) {
        let it: Pinned<Finding>;
        switch (recorded.kind) {
          case RecordedKind.DuplicateFbtTags:
            it = duplicateFbtTags(recorded.tag, recorded.name, recorded.tagSpans.all());
            break;
          case RecordedKind.ImplicitArguments: {
            const span = recorded.value;
            it = implicitArguments(span);
            break;
          }
          case RecordedKind.DynamicImport: {
            const span = recorded.value;
            it = todo("(BuildHIR::lowerExpression) Handle Import expressions", span);
            break;
          }
          case RecordedKind.DefaultIsJsx: {
            const span = recorded.span;
            const kind = recorded.isFragment ? "JSXFragment" : "JSXElement";
            it = todo(`${CANNOT_BE_REORDERED}${kind}\` cannot be safely reordered`, span);
            break;
          }
        }
        records.push(it);
      }
      all2 = records;
    } else {
      if (error instanceof ThrownCompilerError && error.error.isThrown) {
        const compilerErrorOrDiagnostics: Lasting<CompilerErrorOrDiagnostic[]> = error.error.details.all();
        const records = pinned(new Records<Finding>());
        for (const compilerErrorOrDiagnostic of compilerErrorOrDiagnostics) {
          let it: Pinned<Finding>;
          if (compilerErrorOrDiagnostic.kind === CompilerErrorOrDiagnosticKind.Diagnostic) {
            const it2 = compilerErrorOrDiagnostic.value;
            const category = it2.category;
            const description: string | null = descriptionOf(converted, it2);
            const reason = it2.reason;
            const compilerDiagnosticDetails: Lasting<CompilerDiagnosticDetail[]> = it2.details.all();
            const vec = pinned(new Vec<Detail>());
            vec.reserve(compilerDiagnosticDetails.length);
            for (const compilerDiagnosticDetail of compilerDiagnosticDetails) {
              const detail: Detail =
                compilerDiagnosticDetail.kind === CompilerDiagnosticDetailKind.Error
                  ? {
                      kind: DetailKind.Error,
                      span: spanOf(converted, compilerDiagnosticDetail.loc),
                      message: compilerDiagnosticDetail.message,
                    }
                  : { kind: DetailKind.Hint, message: compilerDiagnosticDetail.message };
              vec.push(detail);
            }
            const suggestions = pinned(compileSuggestions(converted, it2.suggestions));
            it = new Finding(
              category,
              reason,
              description,
              /* details */ vec.moved(),
              suggestions.moved(),
              /* isErrorDetail */ false,
              /* functionSpan */ null,
            );
          } else {
            const it2 = compilerErrorOrDiagnostic.value;
            it = new Finding(
              it2.category,
              it2.reason,
              it2.description,
              vecOf<Detail>([{ kind: DetailKind.Error, span: spanOf(converted, it2.loc), message: null }]),
              compileSuggestions(converted, it2.suggestions),
              /* isErrorDetail */ true,
              /* functionSpan */ null,
            );
          }
          if (it.reason.startsWith(CANNOT_BE_REORDERED)) {
            const recordeds: Lasting<Recorded[]> = converted.recorded.all();
            let found: boolean = false;
            for (const recorded of recordeds) {
              if (recorded.kind === RecordedKind.DefaultIsJsx) {
                const span = recorded.span;
                const detail: Detail | null = it.details.length > 0 ? it.details.room[0] : null;
                if (detail !== null && detail.kind === DetailKind.Error && detail.span !== null && detail.span.equals(span)) {
                  found = true;
                  break;
                }
              }
            }
            if (found) continue;
          }
          records.push(withEstreeKind(file, it));
        }
        all2 = records;
      } else {
        if (!(error instanceof ThrownCompilerError)) unreachable();
        const compilerErrorOrDiagnostics: Lasting<CompilerErrorOrDiagnostic[]> = error.error.details.all();
        const records = pinned(new Records<Finding>());
        for (const recorded of recordeds) {
          let it: Pinned<Finding>;
          switch (recorded.kind) {
            case RecordedKind.DuplicateFbtTags:
              it = duplicateFbtTags(recorded.tag, recorded.name, recorded.tagSpans.all());
              break;
            case RecordedKind.ImplicitArguments: {
              const span = recorded.value;
              it = implicitArguments(span);
              break;
            }
            case RecordedKind.DynamicImport: {
              const span = recorded.value;
              it = todo("(BuildHIR::lowerExpression) Handle Import expressions", span);
              break;
            }
            case RecordedKind.DefaultIsJsx: {
              const span = recorded.span;
              const kind = recorded.isFragment ? "JSXFragment" : "JSXElement";
              it = todo(`${CANNOT_BE_REORDERED}${kind}\` cannot be safely reordered`, span);
              break;
            }
          }
          records.push(it);
        }
        for (const compilerErrorOrDiagnostic of compilerErrorOrDiagnostics) {
          let it: Pinned<Finding>;
          if (compilerErrorOrDiagnostic.kind === CompilerErrorOrDiagnosticKind.Diagnostic) {
            const it2 = compilerErrorOrDiagnostic.value;
            const category = it2.category;
            const description = descriptionOf(converted, it2);
            const reason = it2.reason;
            const compilerDiagnosticDetails = it2.details.all();
            const vec = pinned(new Vec<Detail>());
            vec.reserve(compilerDiagnosticDetails.length);
            for (const compilerDiagnosticDetail of compilerDiagnosticDetails) {
              const detail: Detail =
                compilerDiagnosticDetail.kind === CompilerDiagnosticDetailKind.Error
                  ? {
                      kind: DetailKind.Error,
                      span: spanOf(converted, compilerDiagnosticDetail.loc),
                      message: compilerDiagnosticDetail.message,
                    }
                  : { kind: DetailKind.Hint, message: compilerDiagnosticDetail.message };
              vec.push(detail);
            }
            const suggestions = pinned(compileSuggestions(converted, it2.suggestions));
            it = new Finding(
              category,
              reason,
              description,
              /* details */ vec.moved(),
              suggestions.moved(),
              /* isErrorDetail */ false,
              /* functionSpan */ null,
            );
          } else {
            const it2 = compilerErrorOrDiagnostic.value;
            it = new Finding(
              it2.category,
              it2.reason,
              it2.description,
              vecOf([{ kind: DetailKind.Error, span: spanOf(converted, it2.loc), message: null }]),
              compileSuggestions(converted, it2.suggestions),
              /* isErrorDetail */ true,
              /* functionSpan */ null,
            );
          }
          if (it.reason.startsWith(CANNOT_BE_REORDERED)) {
            const recordeds = converted.recorded.all();
            let found: boolean = false;
            for (const recorded of recordeds) {
              if (recorded.kind === RecordedKind.DefaultIsJsx) {
                const span = recorded.span;
                const detail = it.details.length > 0 ? it.details.room[0] : null;
                if (detail !== null && detail.kind === DetailKind.Error && detail.span !== null && detail.span.equals(span)) {
                  found = true;
                  break;
                }
              }
            }
            if (found) continue;
          }
          records.push(withEstreeKind(file, it));
        }
        all2 = records;
      }
    }
    const wrapped = converted.wrappedDefaults;
    const findings = all2.all();
    const records = pinned(new Records<Finding>());
    records.reserve(findings.length);
    for (const finding of findings) records.push(withWrapperSpan(wrapped.all(), finding));
    throw new ThrownVecFindingFinding(records);
  }
}

/**
 * oxlint's `react_compiler_plugin_options`, or the plugin's `COMPILER_OPTIONS`. With `hasNoForeignConfig` we don't
 * follow the plugin where that would make a rule useless.
 */
function configOf(flavor: Flavor, hasNoForeignConfig: boolean): EnvironmentConfig {
  const isOxlint = flavor === Flavor.Oxlint;
  // Globals that oxc's compiler knows and Bun's doesn't.
  // The plugin keeps this behind a flag that's off, so its `exhaustive-effect-dependencies` never reports.
  const x = isOxlint || hasNoForeignConfig;
  const x2 = isOxlint || hasNoForeignConfig;
  return new EnvironmentConfig(
    /* customHooks */ HashMap.default2(OfString2),
    /* moduleTypeProvider */ null,
    /* customMacros */ null,
    /* enablePreserveExistingMemoizationGuarantees */ true,
    /* validatePreserveExistingMemoizationGuarantees */ true,
    /* validateExhaustiveMemoizationDependencies */ true,
    /* validateExhaustiveEffectDependencies */ x2 ? ExhaustiveEffectDepsMode.All : ExhaustiveEffectDepsMode.Off,
    /* enableNameAnonymousFunctions */ false,
    /* validateHooksUsage */ true,
    /* validateRefAccessDuringRender */ true,
    /* joinedRefValuesKeepTheirPlace */ isOxlint,
    /* effectsKeepTheirPlace */ isOxlint,
    /* jsxCanBeReordered */ false,
    /* argumentsOfNoAliasMethodsEscape */ false,
    /* capturedTargetsWithKeysForceTemporaries */ isOxlint,
    /* unreachableCodeIsReportedAtItsFunction */ isOxlint,
    /* taggedTemplatesAreAlwaysCalled */ isOxlint,
    /* reactIsKnownByItsModule */ false,
    /* dependenciesAreSortedByBytes */ isOxlint,
    /* validateNoSetStateInRender */ true,
    /* enableUseKeyedState */ false,
    /* validateNoSetStateInEffects */ true,
    /* validateNoDerivedComputationsInEffects */ true,
    /* validateNoJsxInTryStatements */ true,
    /* validateStaticComponents */ true,
    /* validateNoCapitalizedCalls */ x ? vecOf<string>(["BigInt", "Symbol"]) : new Vec<string>(),
    /* validateBlocklistedImports */ null,
    /* validateNoImpureFunctionsInRender */ true,
    /* enableAssumeHooksFollowRulesOfReact */ true,
    /* enableTransitivelyFreezeFunctionExpressions */ true,
    /* enableEmitInstrumentForget */ null,
    /* enableFunctionOutlining */ true,
    /* enableCustomTypeDefinitionForReanimated */ false,
    /* enableTreatRefLikeIdentifiersAsRefs */ true,
    /* enableTreatSetIdentifiersAsStateSetters */ false,
    /* validateNoVoidUseMemo */ true,
    /* enableAllowSetStateFromRefsInEffects */ true,
    /* enableVerboseNoSetStateInEffect */ false,
    /* enableForest */ false,
  );
}

/** oxc's `unsupported_implicit_arguments` */
function implicitArguments(span: Span): Finding {
  "use inline";
  return new Finding(
    ErrorCategory.UnsupportedSyntax,
    /* reason */ "Implicit 'arguments' is not supported",
    /* description */ "React Compiler does not support compiling functions that reference the implicit arguments object",
    vecOf([{ kind: DetailKind.Error, span, message: "Implicit 'arguments' is not supported" }]),
    /* suggestions */ new Vec<Suggestion>(),
    /* isErrorDetail */ false,
    /* functionSpan */ null,
  );
}

const CANNOT_BE_REORDERED: string = "(BuildHIR::node.lowerReorderableExpression) Expression type `";

/**
 * `a || b` is a `BinaryExpression` in Bun's tree, so that's what the lowering calls it. ESTree has a
 * `LogicalExpression`.
 */
function withEstreeKind(file: File, finding: Pinned<Finding>): Finding {
  const rest = stripPrefixOfText(finding.reason, CANNOT_BE_REORDERED);
  if (rest !== null) {
    const rest2 = stripPrefixOfText(rest, "BinaryExpression");
    if (rest2 !== null) {
      const detail = finding.details.length > 0 ? finding.details.room[0] : null;
      if (detail !== null && detail.kind === DetailKind.Error && detail.span !== null) {
        const binOp = find(file, detail.span, (node): BinOp | null => {
          const expr = nodeAsExpr(node);
          if (expr === null) return null;
          return expr.binaryOp();
        });
        if (binOp !== null && (binOp === BinOp.And || binOp === BinOp.Or || binOp === BinOp.Nullish)) {
          finding.reason = `${CANNOT_BE_REORDERED}LogicalExpression${rest2}`;
        }
      }
    }
  }
  return finding.moved();
}

function withWrapperSpan(wrapped: Lasting<WrappedDefault[]>, finding: Pinned<Finding>): Finding {
  const rest = stripPrefixOfText(finding.reason, CANNOT_BE_REORDERED);
  if (rest !== null) {
    const tick: usize | null = indexOfCharUsize(bytesNear(rest), ch("`"));
    if (tick !== null) {
      const from = tick + 1;
      const to = rest.length;
      if (from <= to && isCharBoundary(rest, from) && isCharBoundary(rest, to)) {
        const rest2 = rest.slice(from, to);
        const x = finding.details.length > 0 ? finding.details.room[0] : null;
        if (x !== null && x.kind === DetailKind.Error && x.span !== null) {
          const it: WrappedDefault | null = wrapped.find(item => item.inner.equals(getSpanOfDetail(finding.details.room[0])!)) ?? null;
          if (it !== null) {
            finding.reason = `${CANNOT_BE_REORDERED}${it.kind}\`${rest2}`;
            finding.details.room[0] = withSpanOfDetail(finding.details.room[0], it.whole);
          }
        }
      }
    }
  }
  return finding.moved();
}

/** A `CompilerError.throwTodo()` or similar from upstream's lowering. */
function todo(reason: string, span: Span): Finding {
  "use inline";
  return new Finding(
    ErrorCategory.Todo,
    reason,
    /* description */ null,
    vecOf([{ kind: DetailKind.Error, span, message: null }]),
    /* suggestions */ new Vec<Suggestion>(),
    /* isErrorDetail */ true,
    /* functionSpan */ null,
  );
}

function duplicateFbtTags(tag: string, name: string, tagSpans: Lasting<Span[]>): Finding {
  const reason = "Support duplicate fbt tags";
  const description = `Support \`<${tag}>\` tags with multiple \`<${tag}:${name}>\` values`;
  const all = mappedList<Span, Detail>(tagSpans, item => ({
    kind: DetailKind.Error,
    span: item,
    message: `Multiple \`<${tag}:${name}>\` tags found`,
  }));
  return new Finding(
    ErrorCategory.Todo,
    reason,
    description,
    /* details */ all.moved(),
    /* suggestions */ new Vec<Suggestion>(),
    /* isErrorDetail */ false,
    /* functionSpan */ null,
  );
}

/** The diagnostic for a function that's nested too deeply for the stack. */
function tooDeep(): Finding {
  "use inline";
  // It has no span, so it's reported at the start of the function.
  return new Finding(
    ErrorCategory.Todo,
    /* reason */ "Support functions of this size",
    /* description */ "The function body is nested too deeply",
    new Vec<Detail>(),
    /* suggestions */ new Vec<Suggestion>(),
    /* isErrorDetail */ true,
    /* functionSpan */ null,
  );
}

function spanOf(converted: Pinned<Converted>, loc: SourceLocation | null): Span | null {
  if (loc === null) return null;
  const start = loc.start;
  if (start === null) return null;
  const convertedStart = converted.spanOf(start);
  if (convertedStart === null) return null;
  const end = loc.end;
  if (end === null) return null;
  const convertedEnd = converted.spanOf(end);
  if (convertedEnd === null) return null;
  return Span.new(convertedStart.start, Math.max(convertedEnd.end, convertedStart.start));
}

function compileSuggestions(converted: Pinned<Converted>, all: Pinned<Vec<CompilerSuggestion>> | null): Vec<Suggestion> {
  const compilerSuggestions: Lasting<Pinned<Vec<CompilerSuggestion>>[]> = all !== null ? [all] : [];
  const vec = pinned(new Vec<Suggestion>());
  for (const part of compilerSuggestions) {
    for (const item of part.all()) {
      const f = (it: CompilerSuggestion): Suggestion | null => {
        const x = it.range[0];
        if (x > 0xffffffff) return null;
        const start = converted.spanOf(x);
        if (start === null) return null;
        const x2 = it.range[1];
        if (x2 > 0xffffffff) return null;
        const end = converted.spanOf(x2);
        if (end === null) return null;
        return new Suggestion(it.op, /* range */ Span.new(start.start, Math.max(end.end, start.start)), it.description, it.text);
      };
      const suggestion = f(item);
      if (suggestion === null) continue;
      vec.push(suggestion);
    }
  }
  return vec.moved();
}

/** The description, with `Date.now` changed back to `Date` where the source has `new Date()`. */
function descriptionOf(converted: Pinned<Converted>, it: Pinned<CompilerDiagnostic>): string | null {
  const description = it.description;
  if (description === null) return null;
  const primarySpan = spanOf(converted, it.primaryLocation());
  const rest = stripPrefixOfText(description, "`Date.now`");
  if (rest !== null && primarySpan !== null && !(searchBy(converted.clockReads.all(), x => x.cmp(primarySpan)) instanceof ThrownUsize)) {
    return `\`Date\`${rest}`;
  }
  return description;
}
