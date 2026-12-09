"use on demand";
"use among threads";
import { type Bytes, cut, isText } from "../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { OfVecSpanSpanAndCowStr } from "../../common/manuals.ts";
import type { Cx, Report as ContextReport } from "../context.ts";
import { type Fix, fixerReplace } from "../fix.ts";
import { fileName } from "../paths.ts";
import { Flavor } from "./compile.ts";
import { render as reactCompilerEslintRender } from "./eslint.ts";
import type { Finding } from "./finding.ts";
import { bunLintReactCompilerFindings, want } from "./index.ts";
import { type Label, type Rendered, isAboutCallbackCapture, isReportedOnce, render as reactCompilerOxlintRender } from "./oxlint.ts";
import { mayHaveReactCode } from "./program.ts";
import { Message } from "../rule.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { type Cow, CowKind, cowDeref2 } from "../../model/alloc/borrow.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { ErrorCategory } from "../../react-compiler/diagnostics/index.ts";

const MESSAGE: Message = Message.new("", "{{message}}");
const DESCRIPTION: Message = Message.new("", "{{description}}");

/** oxlint's `run_react_compiler_rule`. Reports the compiler's diagnostics for the file in `category`. */
export function report<R>(cx: Pinned<Cx<R>>, category: ErrorCategory): void {
  "use inline";
  reportWith(cx.base.file, category, at => pinned(cx.report(at, MESSAGE)));
}

function reportWith(file: File, category: ErrorCategory, reportAt: (a: Span) => Pinned<ContextReport>): void {
  const all = bunLintReactCompilerFindings(file, Flavor.Oxlint);
  const seenLabels = pinned(
    HashSet.default2<Pinned<Vec<[Span, Cow<string, string>]>>, typeof OfVecSpanSpanAndCowStr>(OfVecSpanSpanAndCowStr),
  );
  for (const item of all) {
    if (item.category !== category) continue;
    const f = (finding: Pinned<Finding>): [Pinned<Finding>, Pinned<Rendered>] | null => {
      if (isAboutCallbackCapture(file, finding)) return null;
      const rendered = pinned(reactCompilerOxlintRender(file, finding));
      let isNew = !isReportedOnce(finding);
      if (!isNew) {
        const labels = rendered.labels.all();
        const vec = pinned(new Vec<[Span, Cow<string, string>]>());
        vec.reserve(labels.length);
        for (const label of labels) {
          const { span: x, text: x2 } = label;
          const cow: Cow<string, string> =
            x2.kind === CowKind.Borrowed ? { kind: CowKind.Borrowed, value: x2.value } : { kind: CowKind.Owned, value: x2.value };
          vec.push([x, cow]);
        }
        isNew = seenLabels.insert(vec);
      }
      return isNew ? [finding, rendered] : null;
    };
    const finding = f(item);
    if (finding === null) continue;
    const rendered = finding[1];
    const { message, help, note } = rendered;
    const labels = pinned(rendered.labels.moved());
    let labels2 = vecOf<Label>(labels.all()).all();
    const left = labels2;
    if (left.length > 0) labels2 = subarray(left, 1);
    const first = left.length > 0 ? left[0] : null;
    // oxlint prints a diagnostic that has no label without a location.
    const reportSpan = first !== null ? first.span : Span.empty(0);
    const reportSpanReportAt = reportAt(reportSpan);
    const x = message.kind === CowKind.Borrowed ? message.value : message.value;
    let report: Pinned<ContextReport> = reportSpanReportAt.data("message", x).help(help).note(note);
    let reportLives = true;
    try {
      if (first !== null && cowDeref2<string>(first.text) !== "") {
        reportLives = false;
        const next = pinned(report.firstLabel(first.text));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      for (const label of labels2) {
        reportLives = false;
        const next = pinned(report.labelCow(label.span, label.text));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      reportLives = false;
      report.drop();
    } finally {
      if (reportLives) report.drop();
    }
  }
}

/** eslint-plugin-react-hooks' `makeRule`. Reports the compiler's diagnostics for the file in `category`. */
export function reportAsEslint<R>(cx: Pinned<Cx<R>>, category: ErrorCategory): void {
  "use inline";
  reportAsEslintWith(cx.base.file, category, at => pinned(cx.report(at, MESSAGE)));
}

function reportAsEslintWith(file: File, category: ErrorCategory, reportAt: (a: Span) => Pinned<ContextReport>): void {
  for (const item of bunLintReactCompilerFindings(file, Flavor.Eslint)) {
    if (item.category !== category) continue;
    const rendered = reactCompilerEslintRender(file, item);
    if (rendered === null) continue;
    let report: Pinned<ContextReport> = reportAt(rendered.span).data("message", rendered.message);
    let reportLives = true;
    try {
      for (const suggestion of rendered.suggestions.all()) {
        const description = pinned(suggestion.description.moved());
        const range = suggestion.range;
        const text = pinned(suggestion.text.moved());
        const data: [[string, Bytes]] = [["description", description.bytes()]];
        reportLives = false;
        const next = pinned(report.suggestWith(DESCRIPTION, [data[0]], (fixer: File): Pinned<Fix> => fixerReplace(fixer, range, text)));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      reportLives = false;
      report.drop();
    } finally {
      if (reportLives) report.drop();
    }
  }
}

/** True if the rule for `category` has anything to do in the file. Call it from `Rule.start`. */
export function ruleStarts(file: File, flavor: Flavor, category: ErrorCategory): boolean {
  const starts = mayHaveReactCode(file, flavor) && (flavor === Flavor.Eslint || shouldRun(file));
  if (starts) want(file, flavor, category);
  return starts;
}

/** oxlint's `should_run_react_compiler` */
function shouldRun(file: File): boolean {
  const path = file.path;
  const name = fileName(path);
  const lastIndex = immutableLastIndexOfChar(name, ch("."));
  let extension: Bytes | null;
  if (lastIndex !== null && lastIndex > 0) {
    const from = lastIndex + 1;
    extension = from <= name.length ? cut(name, from) : null;
  } else {
    extension = null;
  }
  return (
    !contains(path, letters("node_modules")) &&
    !(extension !== null && (isText(extension, "vue") || isText(extension, "astro") || isText(extension, "svelte")))
  );
}
