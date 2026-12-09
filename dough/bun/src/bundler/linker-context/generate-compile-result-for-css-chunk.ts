"use on demand";
"use among threads";
import { Buf, trimAsciiEnd } from "../../../rust/buf.ts";
import { failsWith, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { pinned } from "../../../rust/vec.ts";
import { Relaxed, bitOf, ch, letters, oneAt, subarray } from "dough";
import { INDEX_INVALID, type Index, indexIsValid } from "../../ast/base.ts";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import { immutableLastIndexOfChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { VecU8AsWrite } from "../../bun-core/util.ts";
import { type CompileResult, CompileResultKind } from "../bundle-v2.ts";
import { multiArrayListItemsImportRecords, multiArrayListItemsUrlForCss } from "../bundled-ast.ts";
import { type Chunk, ContentKind, type CssImportOrder, CssImportOrderKindTag, type ImportConditionsRef, layersNames } from "../chunk.ts";
import { ErrorKind, ThrownBundlerErrorError } from "../error.ts";
import { multiArrayListItemsUniqueKeyForAdditionalFile } from "../graph.ts";
import type { LinkerContext } from "../linker-context.ts";
import type { Worker } from "../thread-pool.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import type { StyleSheet } from "../../css/css-parser.ts";
import { ThrownErrPrinterErrorKind } from "../../css/error.ts";
import { ImportInfo, Printer, PrinterOptions } from "../../css/printer.ts";
import { ruleToCss } from "../../css/rules/import.ts";
import { type CssRule, CssRuleKind, CssRuleList, PreviousRule } from "../../css/rules/index.ts";
import { statementToCss } from "../../css/rules/layer.ts";
import { Targets } from "../../css/targets.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { bunThreadingAfterTasks } from "../../model/threading.ts";
import { Path } from "../../paths/index.ts";
import { aliasableBoxAsPtr } from "../../ptr/index.ts";
import { DataURL } from "../../resolver/data-url.ts";

export function generateCompileResultForCssChunk(
  worker: Worker,
  c: LinkerContext,
  chunk: Pinned<Chunk>,
  importsInChunkIndex: usize,
): CompileResult {
  // `defer trace.end()` — RAII; Drop ends the trace.
  // Frees what JS part ranges retained; CSS does not allocate here.
  aliasableBoxAsPtr();
  const allocatingWriter = pinned(new Buf());
  const content = chunk.content;
  if (content.kind !== ContentKind.Css) unreachable();
  const cssContent = content.value;
  const order = cssContent.importsInChunkInOrder;
  const cssImport = order.room[importsInChunkIndex];
  const shared = sharedAnonymousConditions(order.all(), importsInChunkIndex);
  const blocks = sharedBlockEdges(c, cssImport.conditions, shared);
  if (blocks === null) {
    return {
      kind: CompileResultKind.Css,
      result: new ThrownBundlerErrorError({ kind: ErrorKind.PrintError }),
      sourceIndex: INDEX_INVALID,
      sourceMap: null,
    };
  }
  const conditions = subarray(cssImport.conditions, Math.max(shared.before, shared.after));
  allocatingWriter.add(blocks.open.bytes());
  // TODO: make this more configurable
  const kind = cssImport.kind;
  let sourceIndex: Index;
  switch (kind.kind) {
    case CssImportOrderKindTag.Layers: {
      const layers = kind.value;
      const names = layersNames(layers);
      const hasRules = names.length !== 0;
      if (!c.options.minifyWhitespace && (hasRules || conditions.some(x => x.deref().layerName() !== null))) {
        const count = blocks.indent;
        for (let i = 0; i < count; i++) allocatingWriter.push(ch(" "));
      }
      const base = pinned(PrinterOptions.defaultDefault());
      const options = pinned(
        new PrinterOptions(
          c.options.minifyWhitespace,
          base.projectRoot,
          Targets.forBundlerTarget(c.options.target),
          base.pseudoClasses,
          blocks.indent,
        ),
      );
      const printer = pinned(newPrinter(c, allocatingWriter, options, null));
      let printed: true | ThrownPrintErr;
      if (names.length === 0) {
        const printed2 = layerOrderToCss(conditions, printer);
        printed = printed2;
      } else {
        const result = blocksToCss(conditions, printer, d => {
          const statement = statementToCss(names, d);
          if (statement instanceof ThrownPrintErr) return statement;
          return true;
        });
        printed = result;
      }
      let result: true | ThrownErrPrinterErrorKind;
      try {
        printer.finish(printed);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrPrinterErrorKind)) throw e;
        result = e;
      }
      if (result instanceof ThrownErrPrinterErrorKind) {
        return {
          kind: CompileResultKind.Css,
          result: new ThrownBundlerErrorError({ kind: ErrorKind.PrintError }),
          sourceIndex: INDEX_INVALID,
          sourceMap: null,
        };
      }
      sourceIndex = INDEX_INVALID;
      break;
    }
    case CssImportOrderKindTag.ExternalPath: {
      const path = kind.value;
      const base = pinned(PrinterOptions.defaultDefault());
      const options = pinned(
        new PrinterOptions(
          c.options.minifyWhitespace,
          base.projectRoot,
          Targets.forBundlerTarget(c.options.target),
          base.pseudoClasses,
          blocks.indent,
        ),
      );
      const printer = pinned(newPrinter(c, allocatingWriter, options, null));
      const outermost = conditions.length > 0 ? conditions[0].deref() : null;
      const printed = ruleToCss(path.pretty, outermost, printer);
      const result = failureOf(() => printer.finish(printed), ThrownErrPrinterErrorKind);
      if (result instanceof ThrownErrPrinterErrorKind) {
        return {
          kind: CompileResultKind.Css,
          result: new ThrownBundlerErrorError({ kind: ErrorKind.PrintError }),
          sourceIndex: INDEX_INVALID,
          sourceMap: null,
        };
      }
      sourceIndex = INDEX_INVALID;
      break;
    }
    case CssImportOrderKindTag.SourceIndex: {
      const idx = kind.value;
      const sheet = (idx < c.bundle.graph.cssAsts.length ? c.bundle.graph.cssAsts.room[idx] : null)!;
      const runs = pinned(rulesToBundle(sheet));
      const iterator = pinned(runs.clone());
      let found: boolean = false;
      outer: for (let next: Lasting<CssRule[]> | null = iterator.next(); next !== null; next = iterator.next()) {
        for (const item of next) {
          if (item.kind !== CssRuleKind.Ignored) {
            found = true;
            break outer;
          }
        }
      }
      if (!c.options.minifyWhitespace && (found || conditions.some(x => x.deref().layerName() !== null))) {
        const count = blocks.indent;
        for (let i = 0; i < count; i++) allocatingWriter.push(ch(" "));
      }
      const parseGraph = c.bundle.graph;
      const importInfo = new ImportInfo(
        multiArrayListItemsImportRecords(c.graph.ast)[idx].all(),
        multiArrayListItemsUrlForCss(parseGraph.ast),
        multiArrayListItemsUniqueKeyForAdditionalFile(parseGraph.inputFiles),
      );
      const base = pinned(PrinterOptions.defaultDefault());
      const options = pinned(
        new PrinterOptions(
          /* minify */ minifiesAnything(c),
          base.projectRoot,
          Targets.forBundlerTarget(c.options.target),
          base.pseudoClasses,
          blocks.indent,
        ),
      );
      const printer = pinned(newPrinter(c, allocatingWriter, options, importInfo));
      let e: ThrownPrintErr;
      let printed: true | ThrownPrintErr;
      tried: {
        failed: {
          const headerToCss = sheet.headerToCss(printer, null);
          if (headerToCss instanceof ThrownPrintErr) {
            e = headerToCss;
            break failed;
          }
          if (found) {
            const result = blocksToCss(conditions, printer, d => {
              const iterator = pinned(runs.clone());
              let sum = PreviousRule.None;
              for (let run = iterator.next(); run !== null; run = iterator.next()) {
                const rulesToCss = CssRuleList.rulesToCss(run, sum, d, null);
                if (rulesToCss instanceof ThrownPrintErr) return rulesToCss;
                sum = rulesToCss;
              }
              return true;
            });
            if (result instanceof ThrownPrintErr) {
              e = result;
              break failed;
            }
          } else {
            const layerOrder = layerOrderToCss(conditions, printer);
            if (layerOrder instanceof ThrownPrintErr) {
              e = layerOrder;
              break failed;
            }
          }
          printed = true;
          break tried;
        }
        printed = e;
      }
      let result: true | ThrownErrPrinterErrorKind;
      try {
        printer.finish(printed);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrPrinterErrorKind)) throw e;
        result = e;
      }
      if (result instanceof ThrownErrPrinterErrorKind) {
        return {
          kind: CompileResultKind.Css,
          result: new ThrownBundlerErrorError({ kind: ErrorKind.PrintError }),
          sourceIndex: idx,
          sourceMap: null,
        };
      }
      sourceIndex = idx;
      break;
    }
  }
  blocks.closeInto(allocatingWriter);
  const output = allocatingWriter.bytes();
  // Update bytesInOutput for this source in the chunk (for metafile)
  if (indexIsValid(sourceIndex) && output.length !== 0) {
    // CONCURRENCY: the key set is frozen, and other workers may update the same counter.
    const indexU32 = chunk.filesWithPartsInChunk.getIndexU32(sourceIndex);
    if (indexU32 !== null) {
      const count = output.length;
      bunThreadingAfterTasks(() => {
        let was: usize = chunk.filesWithPartsInChunk.values.room[indexU32];
        let isDone = false;
        while (!isDone) {
          const old = Relaxed.compareExchange(chunk.filesWithPartsInChunk.values.room, indexU32, was, was + count);
          isDone = old === was;
          was = old;
        }
      });
    }
  }
  return { kind: CompileResultKind.Css, result: output, sourceIndex, sourceMap: null };
}

function minifiesAnything(c: LinkerContext): boolean {
  "use inline";
  return c.options.minifyWhitespace || c.options.minifySyntax || c.options.minifyIdentifiers;
}

function newPrinter(c: LinkerContext, writer: Pinned<Buf>, options: Pinned<PrinterOptions>, importInfo: ImportInfo | null): Printer {
  return Printer.new(new Buf(), new VecU8AsWrite(writer), options, importInfo, c.mangledProps, c.graph.symbols);
}

/** The rules without the `@import`s and the `@layer` statements before the first one, which have their own `CssImportOrder` entries. */
function rulesToBundle(sheet: Pinned<StyleSheet>): Split<CssRule, Lasting<CssRule[]>> {
  let rules = sheet.rules.v.all();
  if (sheet.layersPreImport.length !== 0) {
    while (rules.length >= 1 && (rules[0].kind === CssRuleKind.Ignored || rules[0].kind === CssRuleKind.LayerStatement)) {
      const rest = subarray(rules, 1);
      rules = rest;
    }
  }
  return new Split<CssRule, Lasting<CssRule[]>>(
    rules,
    rule => {
      if (rule.kind === CssRuleKind.Import) return true;
      return false;
    },
    false,
  );
}

function blocksToCss(
  conditions: Lasting<ImportConditionsRef[]>,
  dest: Pinned<Printer>,
  body: (a: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  if (conditions.length === 0) return body(dest);
  const outer = conditions[0];
  const inner = subarray(conditions, 1);
  return outer.deref().blocksToCss(dest, (d: Pinned<Printer>): true | ThrownPrintErr => {
    const result2 = blocksToCss(inner, d, body);
    if (result2 instanceof ThrownPrintErr) return result2;
    return true;
  });
}

/** Empty blocks have no effect, but the name of a layer still sets the layer order. */
function layerOrderToCss(conditions: Lasting<ImportConditionsRef[]>, dest: Pinned<Printer>): true | ThrownPrintErr {
  let outer = conditions;
  while (outer.length >= 1) {
    const last = outer[outer.length - 1];
    const rest = subarray(outer, 0, outer.length - 1);
    outer = rest;
    const name = last.deref().layerName();
    if (name !== null) {
      return blocksToCss(outer, dest, d => {
        const lastResult = last.deref().conditionalBlocksToCss(d, d2 => {
          const result = statementToCss(oneAt(name), d2);
          if (result instanceof ThrownPrintErr) return result;
          return true;
        });
        if (lastResult instanceof ThrownPrintErr) return lastResult;
        return true;
      });
    }
  }
  return true;
}

/** An "@import" takes one set of conditions, so the inner ones go into nested data URL imports. */
export function nestExternalImports(c: LinkerContext, log: Log, order: Lasting<Pinned<CssImportOrder>[]>): void {
  for (const entry of order) {
    const kind = entry.kind;
    if (kind.kind !== CssImportOrderKindTag.ExternalPath) continue;
    const path = kind.value;
    const all = entry.conditions;
    for (let i = all.length - 1; i >= 1; i--) {
      const condition = all[i];
      const base = pinned(PrinterOptions.defaultDefault());
      const targets = pinned(Targets.forBundlerTarget(c.options.target));
      const minify = minifiesAnything(c);
      const options = pinned(new PrinterOptions(minify, base.projectRoot, targets.moved(), base.pseudoClasses, base.indent));
      const code = pinned(new Buf());
      const printer = pinned(newPrinter(c, code, options, null));
      const printed = ruleToCss(path.pretty, condition.deref(), printer);
      const result = failureOf(() => printer.finish(printed), ThrownErrPrinterErrorKind);
      if (result instanceof ThrownErrPrinterErrorKind) {
        const e = result.error;
        log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Error generating CSS for import: ${displayed(e)}`);
        continue;
      }
      const encoded = pinned(DataURL.encodeStringAsShortestDataUrl(letters("text/css"), trim(code.bytes(), letters(" \n\r\t"))));
      path.become(Path.init(allocSliceCopy2(encoded.bytes())));
    }
  }
}

/** The number of leading conditions that an entry shares with its neighbours. */
class SharedAnonymousConditions implements Value {
  constructor(
    readonly before: usize,
    readonly after: usize,
  ) {}
}

/** The entries of one anonymous layer print in one block, so they open and close it only once. */
function sharedAnonymousConditions(order: Lasting<Pinned<CssImportOrder>[]>, i: usize): SharedAnonymousConditions {
  let before: usize;
  if (i >= 1) {
    const a = order[i - 1];
    const b = order[i];
    if (a.kind.kind === CssImportOrderKindTag.ExternalPath || b.kind.kind === CssImportOrderKindTag.ExternalPath) {
      before = 0;
    } else {
      const all = a.conditions;
      const conditions = b.conditions;
      const count = Math.min(all.length, conditions.length);
      const x = lastPositionFrom(0, count, i2 => {
        const a = all[i2];
        return a.anonymousLayerId !== null && a.anonymousLayerId === conditions[i2].anonymousLayerId;
      });
      before = x !== null ? x + 1 : 0;
    }
  } else {
    before = 0;
  }
  const at = i + 1;
  let after: usize;
  if (at < order.length) {
    const a = order[i];
    const b = order[at];
    if (a.kind.kind === CssImportOrderKindTag.ExternalPath || b.kind.kind === CssImportOrderKindTag.ExternalPath) {
      after = 0;
    } else {
      const all = a.conditions;
      const conditions = b.conditions;
      const count = Math.min(all.length, conditions.length);
      const x = lastPositionFrom(0, count, i2 => {
        const a = all[i2];
        return a.anonymousLayerId !== null && a.anonymousLayerId === conditions[i2].anonymousLayerId;
      });
      after = x !== null ? x + 1 : 0;
    }
  } else {
    after = 0;
  }
  return new SharedAnonymousConditions(before, after);
}

class SharedBlockEdges implements Value {
  constructor(
    readonly open: Pinned<Buf>,
    readonly close: Pinned<Buf>,
    readonly indent: u32,
  ) {}

  static default(): SharedBlockEdges {
    "use inline";
    return new SharedBlockEdges(new Buf(), new Buf(), 0);
  }

  closeInto(output: Pinned<Buf>): void {
    "use inline";
    if (this.indent !== 0) {
      output.truncate(Math.min(trimAsciiEnd(output.bytes()).length + 1, output.length));
      output.add(this.close.bytes());
    }
  }
}

/**
 * An entry that shares blocks with a neighbour prints only the edges that are
 * its own: it opens what the next entry goes on to use, or closes what the
 * previous entry opened. Both edges come from one print of the empty blocks,
 * and every rule printer writes a block the same way.
 */
function sharedBlockEdges(
  c: LinkerContext,
  conditions: Lasting<ImportConditionsRef[]>,
  given: SharedAnonymousConditions,
): SharedBlockEdges | null {
  const { before, after } = given;
  const outer = Math.min(before, after);
  const inner = Math.max(before, after);
  if (inner === 0) return SharedBlockEdges.default();
  const conditions2 = subarray(conditions, 0, inner);
  let sum: u32 = 0;
  for (const item of conditions2) {
    sum += bitOf(item.deref().layer !== null) + bitOf(item.deref().supports !== null) + bitOf(item.deref().media.mediaQueries.length !== 0);
  }
  const edges = new SharedBlockEdges(new Buf(), new Buf(), Math.imul(sum, 2) >>> 0);
  if (outer === inner) return edges;
  const minify = c.options.minifyWhitespace;
  const conditions3 = subarray(conditions, 0, outer);
  let sum2: u32 = 0;
  for (const item of conditions3) {
    sum2 +=
      bitOf(item.deref().layer !== null) + bitOf(item.deref().supports !== null) + bitOf(item.deref().media.mediaQueries.length !== 0);
  }
  const outerIndent = Math.imul(sum2, 2) >>> 0;
  const base = pinned(PrinterOptions.defaultDefault());
  const printerOptions = pinned(
    new PrinterOptions(minify, base.projectRoot, Targets.forBundlerTarget(c.options.target), base.pseudoClasses, outerIndent),
  );
  const printed = pinned(new Buf());
  const printer = pinned(newPrinter(c, printed, printerOptions, null));
  const blocks = blocksToCss(subarray(conditions, outer, inner), printer, given => true);
  if (failsWith(() => printer.finish(blocks), ThrownErrPrinterErrorKind)) return null;
  const lastIndex = immutableLastIndexOfChar(printed.bytes(), ch("{"));
  const split = lastIndex !== null ? lastIndex + 1 : 0;
  const open = printed.room.subarray(0, split);
  const close = printed.room.subarray(split, printed.length);
  if (before < after) {
    if (!minify) {
      for (let i = 0; i < outerIndent; i++) edges.open.push(ch(" "));
    }
    edges.open.add(open);
    if (!minify) edges.open.push(10);
  } else {
    const firstBrace = indexOfCharUsize(close, ch("}")) ?? 0;
    const lastIndex = immutableLastIndexOfChar(close.subarray(0, firstBrace), 10);
    const line = lastIndex !== null ? lastIndex + 1 : 0;
    edges.close.add(trimAsciiEnd(close.subarray(line)));
    if (!minify) edges.close.push(10);
  }
  return edges;
}
