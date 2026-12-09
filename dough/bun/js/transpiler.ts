// From the text of a file to the text of a file, after bundler/transpiler.rs
"use on demand";
import { NOTHING, Vec8, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { withRoom } from "../sys/depth.ts";
import { SOURCE_RANGE_NONE, Source } from "./ast.ts";
import { Loader, loaderIsJsx, loaderIsTypescript } from "./ast-loader.ts";
import { ExportsKind } from "./ast-nodes.ts";
import { Ast } from "./ast-result.ts";
import type { ReplaceableExport } from "./ast-runtime.ts";
import { SymbolMap } from "./ast-symbol.ts";
import { Target } from "./ast-target.ts";
import { ThrownFailure, attemptFailure, nameOfFailure } from "./base/failure.ts";
import type { Log } from "./base/log.ts";
import { Path } from "./base/path.ts";
import { trim } from "./base/text.ts";
import { makeTables } from "./by-hand.ts";
import { Format, ModuleType } from "./options-types-bundle-enums.ts";
import { JSXRuntime, Pragma } from "./options-types-jsx.ts";
import { ParserOptions, init, parse, scanImports } from "./parse-entry.ts";
import { ParseResultKind } from "./parser.ts";
import type { Define } from "./parser.ts";
import { ScanPassResult } from "./parser-parser-2.ts";
import { PrintOptions } from "./printer.ts";
import { printAst } from "./printer-8.ts";
import { parseData } from "./transpiler-data.ts";
import { isBun } from "./transpiler-defines.ts";

export const sourceOf = (path: Bytes, contents: Bytes): Source => new Source(Path.of(path), contents, NOTHING, 0);

const isBlank = (source: Source): boolean => source.contents.length < 33 && trim(source.contents, "\n\r ").length === 0;

/** For a file that `bun test` loads */
export class ForTests {
  constructor(
    readonly isEntryPoint: boolean,
    readonly hasGlobalsOfVitest: boolean,
    readonly ownGlobals: u32,
  ) {}
}

export class Transpiler {
  isToBeRun = false;
  wrapsCommonJS = false;
  moduleType: ModuleType = ModuleType.Unknown;
  forTests: ForTests | null = null;
  jsx: Pragma = Pragma.initial();
  autoImportJsx = true;
  allowRuntime = true;
  transformOnly = false;
  treeShaking: boolean;
  inlining: boolean;
  minifySyntax: boolean;
  minifyWhitespace = false;
  minifyIdentifiers = false;
  trimUnusedImports: boolean | null = null;
  deadCodeElimination = true;
  noMacros = false;
  replMode = false;
  ignoreDceAnnotations = false;
  emitDceAnnotations = false;
  experimentalDecorators = false;
  emitDecoratorMetadata = false;
  useDefineForClassFields = true;
  replaceExports = new BytesMap<ReplaceableExport>();
  macroRemap = new BytesMap<BytesMap<Bytes>>();

  constructor(
    readonly target: Target,
    readonly define: Define,
  ) {
    makeTables();
    this.treeShaking = this.inlining = this.minifySyntax = isBun(target);
  }

  private options(loader: Loader): ParserOptions {
    const isTs = loaderIsTypescript(loader);
    const o = ParserOptions.init(this.jsx.copy(), loader);
    if (o.jsx.runtime === JSXRuntime._None) o.jsx.runtime = JSXRuntime.Automatic;
    o.jsx.parse = loaderIsJsx(loader);
    o.ignoreDceAnnotations = this.ignoreDceAnnotations;
    o.useDefineForClassFields = this.useDefineForClassFields;
    o.treeShaking = this.treeShaking;
    o.warnAboutUnbundledModules = !isBun(this.target);
    o.transformOnly = this.transformOnly;
    o.replMode = this.replMode;
    o.macroRemap = this.macroRemap;
    o.features.emitDecoratorMetadata = this.emitDecoratorMetadata;
    o.features.standardDecorators = !isTs || !(this.experimentalDecorators || this.emitDecoratorMetadata);
    o.features.allowRuntime = this.allowRuntime;
    o.features.trimUnusedImports = this.trimUnusedImports ?? isTs;
    o.features.noMacros = this.noMacros;
    o.features.inlining = this.inlining;
    o.features.autoImportJsx = this.autoImportJsx;
    o.features.lowerUsing = !isBun(this.target);
    o.features.asciiOnly = isBun(this.target);
    o.features.minifySyntax = this.minifySyntax;
    o.features.minifyIdentifiers = this.minifyIdentifiers;
    o.features.deadCodeElimination = this.deadCodeElimination;
    o.features.replMode = this.replMode;
    o.features.topLevelAwait = true;
    o.features.isMacroRuntime = this.target === Target.BunMacro;
    o.features.replaceExports = this.replaceExports;
    if (!this.isToBeRun) return o;
    o.moduleType = this.moduleType;
    o.features.commonjsAtRuntime = true;
    o.features.removeCjsModuleWrapper = !this.wrapsCommonJS;
    const forTests = this.forTests;
    if (forTests === null) return o;
    o.features.injectJestGlobals = true;
    o.features.isTestEntryPoint = forTests.isEntryPoint;
    o.features.vitestGlobals = forTests.hasGlobalsOfVitest;
    o.features.ownTestGlobals = forTests.ownGlobals;
    return o;
  }

  /** Null if the log has the reason. */
  parse(source: Source, loader: Loader, log: Log): Ast | null {
    if (loader <= Loader.Tsx) return this.parseScript(source, loader, log);
    return isBlank(source) && loader !== Loader.Text ? Ast.emptyIn() : parseData(source, loader, log);
  }

  parseScript(source: Source, loader: Loader, log: Log): Ast | null {
    if (isBlank(source) || startsWithText(source.contents, "\0asm")) return Ast.emptyIn();
    const result = attemptFailure(() => parse(init(this.options(loader), log, source, this.define)));
    if (!(result instanceof ThrownFailure)) return result.kind === ParseResultKind.Ast ? result.value : Ast.emptyIn();
    if (log.errors === 0) log.error(source, SOURCE_RANGE_NONE, nameOfFailure(result.error));
    return null;
  }

  /** For what makes a tree and is done with it when it returns */
  whileWorkingOn<R>(source: Source, run: () => R): R {
    return withRoom<R>(Math.min(source.contents.length * 32, 0xffffffff), run);
  }

  /** The mappings go to `map`. */
  print(ast: Ast, source: Source, isForRuntime: boolean, out: Own<Vec8>, map: Vec8 | null): Vec8 {
    const o = PrintOptions.initial();
    o.requireRef = ast.requireRef;
    o.minifyWhitespace = this.minifyWhitespace;
    o.minifySyntax = this.minifySyntax;
    o.minifyIdentifiers = this.minifyIdentifiers;
    o.importMetaRef = ast.importMetaRef;
    o.printDceAnnotations = this.emitDceAnnotations;
    o.hmrRef = ast.wrapperRef;
    if (isForRuntime) {
      o.moduleType = ast.exportsKind === ExportsKind.Cjs && !(isBun(this.target) && this.transformOnly) ? Format.Cjs : Format.Esm;
      o.inlineRequireAndImportErrors = false;
      o.target = this.target;
    }
    const symbols = ast.symbols;
    ast.symbols = [];
    return printAst(isForRuntime && isBun(this.target), map, out, ast, SymbolMap.initWithOneList(symbols), source, o);
  }

  scanImports(source: Source, loader: Loader, log: Log): ScanPassResult {
    const found = ScanPassResult.init();
    if (trim(source.contents, "\n\t\r ").length === 0) return found;
    const result = attemptFailure(() => {
      const o = ParserOptions.init(this.jsx.copy(), loader);
      o.macroRemap = this.macroRemap;
      scanImports(init(o, log, source, this.define), found);
    });
    if (result instanceof ThrownFailure && log.errors === 0) log.error(source, SOURCE_RANGE_NONE, nameOfFailure(result.error));
    return found;
  }
}
