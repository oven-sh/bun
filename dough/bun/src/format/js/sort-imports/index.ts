"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { int, letters } from "dough";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { Model } from "./babel.ts";
import { type Options as SortImportsIanvsOptions, preprocess as sortImportsIanvsPreprocess } from "./ianvs.ts";
import { keepsImports, preprocess as sortImportsNativePreprocess } from "./native.ts";
import { type Options as SortImportsOrganizeOptions, preprocess as sortImportsOrganizePreprocess } from "./organize.ts";
import type { Options as OptionsOptions } from "./oxfmt/options.ts";
import { type Options as SortImportsTrivagoOptions, preprocess as sortImportsTrivagoPreprocess } from "./trivago.ts";
import type { File } from "../../../lint/runner.ts";
import { arraySortBy } from "../../../lint/utils/array.ts";

/**
 * Sorts `items` the way V8 does. Equal items keep their order.
 *
 * Unlike `slice::sortBy`, it accepts a `compare` that isn't a total order, which the plugins' comparers aren't for
 * all text. The result then depends on which items get compared. For fewer than 64 items, which V8 (14.6, in Node.js
 * 26) sorts as one run, the same items are compared here. Takes `n - 1` comparisons if 8 or more `items` are already
 * sorted.
 */
export function stableSortBy<T>(items: Lasting<T[]>, compare: (a: T, b: T) => int): void {
  "use inline";
  arraySortBy<T>(items, (a, b) => compare(a, b) === -1);
}

export const enum HowKind {
  Trivago,
  Ianvs,
  Oxfmt,
  /** `sortImports` from bunfig.toml or `--sort-imports`. Runs oxfmt's sorter plus `native.rs`. */
  Native,
  Organize,
}
export type How =
  | { readonly kind: HowKind.Trivago; readonly value: Pinned<SortImportsTrivagoOptions> }
  | { readonly kind: HowKind.Ianvs; readonly value: SortImportsIanvsOptions }
  | { readonly kind: HowKind.Oxfmt; readonly value: Pinned<OptionsOptions> }
  | { readonly kind: HowKind.Native; readonly value: Pinned<OptionsOptions> }
  | { readonly kind: HowKind.Organize; readonly value: SortImportsOrganizeOptions };

/**
 * How to sort imports: validated `Settings` with their regular expressions compiled. One is built per run and shared
 * by all files and threads.
 */
export class SortImports implements Value {
  unused: u8 = 0;

  constructor(readonly how: How) {}

  asOxfmt(this: Pinned<SortImports>): Pinned<OptionsOptions> | null {
    "use inline";
    const how = this.how;
    if (how.kind === HowKind.Oxfmt || how.kind === HowKind.Native) return how.value;
    return null;
  }

  /**
   * True if `format` sorts the imports instead of `sortedText`. Its output then has the file's tokens in a
   * different order.
   */
  isAppliedByFormat(this: Pinned<SortImports>): boolean {
    "use inline";
    const how = this.how;
    if (how.kind === HowKind.Oxfmt || how.kind === HowKind.Native) return true;
    return false;
  }

  /** True if `ImportRun` is all there is to it. */
  onlyMovesImports(this: Pinned<SortImports>): boolean {
    "use inline";
    if (this.how.kind === HowKind.Oxfmt) return true;
    return false;
  }

  /** True if nothing after the last import and the comments that follow it matters. */
  onlyLooksAtImports(this: Pinned<SortImports>): boolean {
    return this.how.kind !== HowKind.Organize;
  }

  /**
   * Checks that `after`, the parsed output of `sortedText`, still imports what `before` does. Always true for the
   * Prettier plugins, which may remove imports on purpose.
   */
  keepsImports(this: Pinned<SortImports>, before: File, after: File): boolean {
    "use inline";
    return this.how.kind !== HowKind.Native || keepsImports(before, after);
  }

  /**
   * True if `sortedText` needs to know which imports are used, so the file has to be bound with its symbols and
   * scopes. Without them, all imports count as used.
   */
  needsSymbols(this: Pinned<SortImports>): boolean {
    "use inline";
    const how = this.how;
    if (how.kind === HowKind.Organize) {
      const options = how.value;
      if (!options.skipsDestructiveCodeActions) return true;
    }
    return false;
  }

  /**
   * True if imports are sorted in code embedded in a file of another language. `prettier-plugin-organize-imports`
   * asks TypeScript about the file at `filepath`, which isn't the embedded code, and gets no changes.
   */
  appliesToEmbeddedCode(this: Pinned<SortImports>): boolean {
    return this.how.kind !== HowKind.Organize;
  }
}

/**
 * `file`'s text with its imports sorted. It has to be parsed and formatted in place of `file`. Returns `null` if
 * formatting `file` gives the same result.
 */
export function sortedText(file: File, how: Pinned<SortImports>): Pinned<Buf> | null {
  if (file.hasParseErrors || how.how.kind === HowKind.Oxfmt) return null;
  if ((how.how as How).kind === HowKind.Native) return sortImportsNativePreprocess(file);
  // Prettier's `guessEndOfLine`
  const text = file.hir.text;
  const at = indexOfCharUsize(text, 10);
  const endOfLine = at !== null && at > 0 && text[at - 1] === 13 ? letters("\r\n") : letters("\n");
  const how2 = how.how as How;
  if (how2.kind === HowKind.Organize) {
    const options = how2.value;
    return sortImportsOrganizePreprocess(file, options, endOfLine);
  }
  const model = Model.new(file);
  if (model === null) return null;
  const how3 = how.how as How;
  switch (how3.kind) {
    case HowKind.Trivago: {
      const options = how3.value;
      return sortImportsTrivagoPreprocess(model, options, endOfLine);
    }
    case HowKind.Ianvs: {
      const options = how3.value;
      return sortImportsIanvsPreprocess(model, options, endOfLine);
    }
    case HowKind.Oxfmt:
    case HowKind.Native:
    case HowKind.Organize:
      return null;
  }
}
