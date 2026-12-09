"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { ch } from "dough";
import { i32IntoIndexInt, indexInit } from "../ast/base.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import { ImportKind, LOC_EMPTY, Log, Source, refInnerIndex, refSourceIndex } from "../ast/index.ts";
import { Loader } from "../ast/loader.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import { describedFmt_U8s } from "../bun-core/comptime-string-map.ts";
import { bomDetect, bomRemoveAndConvertToUtf8AndFree } from "../bun-core/string/immutable/unicode.ts";
import { MAX_PATH_BYTES, fdCwd } from "../bun-core/util.ts";
import { genericPathWithPrettyInitialized } from "./bundle-v2.ts";
import { type BundlerErrorError, ThrownBundlerErrorError } from "./error.ts";
import type { Transpiler } from "./transpiler.ts";
import { ComposesGraph, ComposesVisitor, Config, ExportedNameKind, isModulePath, scopedName } from "../css/css-modules.ts";
import { ParserOptions, StyleSheet } from "../css/css-parser.ts";
import { ThrownErrParserError } from "../css/error.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { Path } from "../paths/index.ts";
import { ThrownResolverErrorError } from "../resolver/error.ts";
import { FileSystem, asInternedPath, pathLoader } from "../resolver/index.ts";
import { type Result, resultFlagsIsExternal } from "../resolver/result.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";

export abstract class Host {
  abstract transpiler(): Transpiler;
  abstract watch(a: Bytes): void;
  abstract intern(a: Bytes): Bytes | null;
}

class CssModuleGraphAsComposesGraph extends ComposesGraph {
  constructor(readonly it: Pinned<Vec<Pinned<CssModuleFile>>>) {
    super();
  }

  stylesheet(a: u32): Pinned<StyleSheet> | null {
    return cssModuleGraphStylesheet(this.it, a);
  }

  source(a: u32): Pinned<Source> {
    return cssModuleGraphSource(this.it, a);
  }

  importRecord(a: u32, b: u32): Pinned<ImportRecord> {
    return cssModuleGraphImportRecord(this.it, a, b);
  }
}

export class TranspilerAsHost_2 extends Host {
  constructor(readonly it: Transpiler) {
    super();
  }

  transpiler(): Transpiler {
    return this.it;
  }

  watch(a: Bytes): void {}

  intern(a: Bytes): Bytes | null {
    return intern(this.it, a);
  }
}

export const enum FailureKind {
  StackOverflow,
  Path,
}
export type Failure = { readonly kind: FailureKind.StackOverflow } | { readonly kind: FailureKind.Path; readonly value: BundlerErrorError };

/** For a process that loads a module many times: a path that isn't interned may be added to the `FilenameStore` each time. */
function intern(self: Transpiler, path: Bytes): Bytes | null {
  return null;
}

export function withoutBom(contents: Pinned<Buf>): Buf {
  const bom = bomDetect(contents.bytes());
  if (bom !== null) return bomRemoveAndConvertToUtf8AndFree(bom, contents);
  return contents.moved();
}

/** `null` when the file can't be read. `log` says why. */
export function read(pathText: Bytes, log: Log): Pinned<Buf> | null {
  const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), pathText), ThrownSysErrorError);
  if (!(contents instanceof ThrownSysErrorError)) return withoutBom(contents);
  const err = contents.error;
  log.addErrorFmt<Pinned<Source> | null>(
    null,
    LOC_EMPTY,
    `Could not read "${asUtf8(pathText)}": ${formatted(f => describedFmt_U8s(err.getName(), f))}`,
  );
  return null;
}

class CssModuleFile implements Value {
  constructor(
    readonly source: Inline<Pinned<Source>>,
    /** `null` when the file's loader is not CSS. */
    public sheet: Pinned<StyleSheet> | null,
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    readonly importRecords: Inline<Pinned<Vec<Pinned<ImportRecord>>>>,
  ) {}

  moved(): CssModuleFile {
    return new CssModuleFile(this.source.moved(), this.sheet, this.symbols.moved(), this.importRecords.moved());
  }

  /** Parses like the bundler, but skips invalid CSS the way a browser does instead of failing the import. */
  static parse(host: Host, sourceIndex: usize, pathText: Bytes, contents: Bytes | null, log: Log): CssModuleFile {
    const topLevelDir = FileSystem.get().topLevelDir();
    let path: Pinned<Path> = Path.init(host.intern(pathText) ?? asInternedPath(pathText) ?? allocSliceCopy2(pathText));
    // The pretty path must fit a path buffer. Worst case is "../" per `top_level_dir` component plus `pathText`.
    if (pathText.length + 2 * topLevelDir.length < MAX_PATH_BYTES) {
      let result: Pinned<Path>;
      try {
        result = genericPathWithPrettyInitialized(path, host.transpiler().options.target, topLevelDir);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        throw new ThrownCssModuleGraphFailure({ kind: FailureKind.Path, value: e.error });
      }
      path = result;
    }
    const file = pinned(
      new CssModuleFile(
        new Source(
          path.copy(),
          /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
          /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
          i32IntoIndexInt(0),
        ),
        /* sheet */ null,
        new Vec<Pinned<AstSymbol>>(),
        new Vec<Pinned<ImportRecord>>(),
      ),
    );
    if (contents === null) return file.moved();
    file.source.contents = { kind: CowKind.Borrowed, value: contents } as Cow<Bytes, Pinned<Buf>>;
    const options = pinned(ParserOptions.default(log));
    options.errorRecovery = true;
    if (isModulePath(path.pretty)) {
      options.filename = path.pretty;
      options.cssModules = Config.default();
    }
    const result = caught(
      () => StyleSheet.parseBundler(contents, options, file.importRecords, indexInit<usize>(sourceIndex)),
      ThrownErrParserError,
    );
    if (!(result instanceof ThrownErrParserError)) {
      const [sheet, extra] = result;
      file.sheet = sheet;
      file.symbols.become(extra.symbols);
      return file.moved();
    }
    // With `errorRecovery` on, the parser only fails when it runs out of stack.
    throw new ThrownCssModuleGraphFailure({ kind: FailureKind.StackOverflow });
  }
}

function cssModuleGraphStylesheet(self: Pinned<Vec<Pinned<CssModuleFile>>>, sourceIndex: u32): Pinned<StyleSheet> | null {
  return self.room[sourceIndex].sheet;
}

function cssModuleGraphSource(self: Pinned<Vec<Pinned<CssModuleFile>>>, sourceIndex: u32): Pinned<Source> {
  return self.room[sourceIndex].source;
}

function cssModuleGraphImportRecord(
  self: Pinned<Vec<Pinned<CssModuleFile>>>,
  sourceIndex: u32,
  importRecordIndex: u32,
): Pinned<ImportRecord> {
  return self.room[sourceIndex].importRecords.room[importRecordIndex];
}

function cssModuleGraphLoad(self: Pinned<Vec<Pinned<CssModuleFile>>>, host: Host, pathText: Bytes, contents: Bytes, log: Log): void {
  self.push(CssModuleFile.parse(host, 0, pathText, contents, log));
  let sourceIndex: usize = 0;
  while (sourceIndex < self.length) {
    const end = self.room[sourceIndex].importRecords.length;
    for (let recordIndex = 0; recordIndex < end; recordIndex++) {
      const file = self.room[sourceIndex];
      const record = file.importRecords.room[recordIndex];
      if (record.kind !== ImportKind.Composes) continue;
      const transpiler = host.transpiler();
      const resolver = transpiler.resolver;
      const resolverLog = resolver.log;
      resolver.log = log;
      const resolved = caught(
        (): Pinned<Result> => resolver.resolve(file.source.path.sourceDir(), record.path.text, record.kind),
        ThrownResolverErrorError,
      );
      resolver.log = resolverLog;
      if (resolved instanceof ThrownResolverErrorError) continue;
      if (resultFlagsIsExternal(resolved.flags)) continue;
      const resolvedPath = resolved.path();
      if (resolvedPath === null) continue;
      const path = pinned(resolvedPath.copy());
      const all = self.all();
      const index = positionFrom(0, all.length, i => isSame(all[i].source.path.text, path.text));
      let composedIndex: usize;
      if (index !== null) {
        composedIndex = index;
      } else {
        host.watch(path.text);
        const loaders = host.transpiler().options.loaders;
        let contents: Bytes | null;
        if (pathLoader(path, loaders) === Loader.Css) {
          const contents2 = read(path.text, log);
          if (contents2 !== null) contents = allocSliceCopy2(contents2.bytes());
          else continue;
        } else {
          contents = null;
        }
        const index = self.length;
        self.push(CssModuleFile.parse(host, index, path.text, contents, log));
        composedIndex = index;
      }
      self.room[sourceIndex].importRecords.room[recordIndex].sourceIndex = indexInit<usize>(composedIndex);
    }
    sourceIndex++;
  }
}

/** Pairs each local name in the first file with the space-separated class names it exports. */
function cssModuleGraphExports(self: Pinned<Vec<Pinned<CssModuleFile>>>, log: Log): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const sheet = self.length > 0 ? self.room[0].sheet : null;
  if (sheet === null) return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
  const visitor = pinned(ComposesVisitor.new(new CssModuleGraphAsComposesGraph(self)));
  const exports = pinned(roomy<[Pinned<Buf>, Pinned<Buf>]>(sheet.localScope.inner.count()));
  const all = sheet.localScope.inner.keys.all();
  const localEntrys = sheet.localScope.inner.values.all();
  const count = Math.min(all.length, localEntrys.length);
  for (let i = 0; i < count; i++) {
    const localName = all[i];
    const local = localEntrys[i];
    const value = pinned(new Buf());
    for (const name of visitor.exportedNames(sheet, local.ref_, 0, log)) {
      if (value.length !== 0) value.push(ch(" "));
      if (name.kind === ExportedNameKind.Local) {
        const ref_ = name.value;
        const file = self.room[refSourceIndex(ref_)];
        value.add(scopedName(file.source.path.pretty, file.symbols.room[refInnerIndex(ref_)].originalName));
      } else {
        const name2 = name.value;
        value.add(name2);
      }
    }
    if (visitor.outOfStack) throw new ThrownCssModuleGraphFailure({ kind: FailureKind.StackOverflow });
    exports.push([Buf.of(localName), value]);
  }
  return exports.moved();
}

/** Pairs each local name in the CSS module with what `Bun.build` exports under it. */
export function loadExports(host: Host, pathText: Bytes, contents: Bytes): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const graph = pinned(new Vec<Pinned<CssModuleFile>>());
  const skipped = Log.init();
  cssModuleGraphLoad(graph, host, pathText, contents, skipped);
  const exports = pinned(cssModuleGraphExports(graph, skipped));
  for (const msg of skipped.msgs.all()) {
  }
  return exports.moved();
}

export class ThrownCssModuleGraphFailure {
  constructor(readonly error: Failure) {}
}
