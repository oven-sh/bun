"use on demand";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isText, kept } from "../../rust/bytes.ts";
import { failureOf, unreachable } from "../../rust/core.ts";
import { numberIsFinite, u16OfFloat, u32OfFloat, usizeOfFloat } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, aim } from "../../rust/pointers.ts";
import { Vec, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Relaxed, ch, letters } from "dough";
import { TriState, setEnabled } from "../analytics/index.ts";
import type { EArray, EObject, EString } from "../ast/e.ts";
import {
  type Data,
  DataKind,
  type Expr,
  Tag as ExprTag,
  dataEArray,
  dataEObject,
  dataEString,
  dataTag,
  dataTagName,
  tagTypeName,
} from "../ast/expr.ts";
import type { Property } from "../ast/g.ts";
import { AddErrorOptions, type Loc, Log, type Source, locDefault } from "../ast/index.ts";
import { loaderFromString } from "../ast/loader.ts";
import { storeRefAsPtr, storeRefGet } from "../ast/nodes.ts";
import { parseSeconds } from "../bun-core/fmt.ts";
import { BUNFIG, MACROS } from "../bun-core/global.ts";
import { indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { MS_PER_S as UTIL_MS_PER_S } from "../bun-core/util.ts";
import { ErrorKind, ThrownBunfigErrorError, errorFrom } from "./error.ts";
import { ArrayHashMap, AutoContext, autoContextEql_U8s, autoContextHash_U8s } from "../collections/array-hash-map.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import { ThrownLocAndVecU8 } from "../common/records.ts";
import { DotEnvBehavior, dotEnvBehaviorParseStr } from "../dotenv/env-loader.ts";
import { FromExprError, PnpmMatcher, ThrownFromExprError, nodeLinkerFromStr } from "../install-types/node-linker.ts";
import { CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { len } from "../model/ast/e.ts";
import { enable } from "../model/io/parent-death-watchdog.ts";
import { BundlePackage, loaderToApi } from "../options-types/bundle-enums.ts";
import { Reporters } from "../options-types/code-coverage-options.ts";
import { Tag as OptionsTypesCommandTagTag, tagIsNpmRelated } from "../options-types/command-tag.ts";
import {
  BundlerOptions,
  ContextData,
  DebugOptions,
  type JunitSuites,
  type MacroOptions,
  MacroOptionsKind,
  RESETS_BEFORE_EACH_TEST,
  ReactCompilerScope,
  RuntimeOptions,
  type TestEnvironment,
  type TestGlobals,
  TestOptions,
  junitSuitesFromName,
  testEnvironmentFromName,
  testGlobalsFromName,
} from "../options-types/context.ts";
import { GlobalCache, mapGet } from "../options-types/global-cache.ts";
import { type OfflineMode, preferGet } from "../options-types/offline-mode.ts";
import {
  BunInstall,
  type Ca,
  CaKind,
  Jsx,
  JsxRuntime,
  type Loader as SchemaLoader,
  LoaderMap,
  MessageLevel,
  NpmRegistry,
  NpmRegistryMap,
  SourceMapMode,
  StringMap,
  ToPasswordOfNpmRegistry,
  ToTokenOfNpmRegistry,
  ToUsernameOfNpmRegistry,
  TransformOptions,
} from "../options-types/schema.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { parseTsConfig } from "../parsers/json.ts";
import { tomlParse } from "../parsers/toml.ts";
import { dirname, isPackagePath } from "../paths/index.ts";
import { fromPortable, fromPortableSpecifier, toPortableInPlace } from "../paths/portable.ts";

const COVERAGEPATHIGNOREPATTERNS_MUST_BE: Bytes = letters("coveragePathIgnorePatterns must be a string or array of strings");
const EXPECTED_SOURCEMAP_TO: Bytes = letters("Expected sourcemap to be one of 'none', 'linked', 'inline', or 'external'");
const INVALID_AUTO_INSTALL: Bytes = letters('Invalid auto install setting, must be true, false, "force", "fallback" or "disable"');
const INVALID_ENV_BEHAVIOR: Bytes = letters("Invalid env behavior, must be 'inline', 'disable', or a string with a '*' character");
const INVALID_JSX_RUNTIME: Bytes = letters("Invalid jsx runtime, only 'react', 'react-jsx', and 'react-jsxDEV' are supported");

const REACTCOMPILER_MUST_BE: Bytes = letters(
  'reactCompiler must be a boolean, an array of folders, or a table with "include" and "exclude"',
);

const PARSE_TABLE_9: Lasting<string[]> = [
  RESETS_BEFORE_EACH_TEST[0],
  RESETS_BEFORE_EACH_TEST[1],
  RESETS_BEFORE_EACH_TEST[2],
  RESETS_BEFORE_EACH_TEST[3],
  RESETS_BEFORE_EACH_TEST[4],
];

/** Owned clone of an `EString` payload (transcoding UTF-16 → UTF-8 if needed). */
function estringToOwned(s: Pinned<EString>): Bytes {
  "use inline";
  return kept(s.string());
}

function estringToPath(s: Pinned<EString>): Bytes {
  const portable = fromPortable(s.string());
  const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
  return buf.bytes();
}

function estringToSpecifier(s: Pinned<EString>): Bytes {
  const text = s.string();
  const query = indexOfCharUsize(text, ch("?")) ?? text.length;
  const path = cut(text, 0, query);
  const query2 = cut(text, query);
  const buffer = pinned(concat(cowDeref_U8s(fromPortableSpecifier(path)), query2));
  return buffer.bytes();
}

/**
 * Macro-remap parsing (the `PackageJSON.parseMacrosJSON` shape),
 * implemented here against the value-shaped `Expr` (the
 * tree produced by the TOML/JSON parsers) and returning the
 * `MacroMap` shape so the result slots directly
 * into `ctx.debug.macros` without crossing the `Expr` /
 * `StringArrayHashMap` newtype boundary that `bun_resolver`'s copy uses.
 */
function parseMacrosJson(macros: Expr, log: Log, jsonSource: Pinned<Source>): ArrayHashMap<Bytes, Pinned<ArrayHashMap<Bytes, Bytes>>> {
  const macroMap = pinned(ArrayHashMap.default2<Bytes, Pinned<ArrayHashMap<Bytes, Bytes>>, AutoContext, typeof AutoContext>(AutoContext));
  const data = macros.data;
  if (data.kind !== DataKind.EObject) return macroMap.moved();
  const obj = data.value;
  for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
    const keyExpr = property.key;
    if (keyExpr === null) continue;
    const key = keyExpr.asString();
    if (key === null) continue;
    if (!isPackagePath(key)) {
      log.addRangeWarningFmt(
        jsonSource,
        jsonSource.rangeOfString(keyExpr.loc),
        `"${asUtf8(key)}" is not a package path. "macros" remaps package paths to macros. Skipping.`,
      );
      continue;
    }
    const value = property.value;
    if (value === null) continue;
    const data = value.data;
    if (data.kind !== DataKind.EObject) {
      log.addWarningFmt(
        jsonSource,
        value.loc,
        `Invalid macro remapping in "${asUtf8(key)}": expected object where the keys are import names and the value is a string path to replace`,
      );
      continue;
    }
    const valueObj = data.value;
    const remapProperties = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(valueObj)!.properties);
    if (remapProperties.length === 0) continue;
    const map = pinned(ArrayHashMap.default2<Bytes, Bytes, AutoContext, typeof AutoContext>(AutoContext));
    map.reserve(remapProperties.length);
    for (const remap of remapProperties) {
      const remapKey = remap.key;
      if (remapKey === null) continue;
      const importName = remapKey.asString();
      if (importName === null) continue;
      const remapValue = remap.value;
      if (remapValue === null) continue;
      const data = remapValue.data;
      if (!(data.kind === DataKind.EString && len(storeRefAsPtr<Pinned<EString>>(data.value)!) > 0)) {
        log.addWarningFmt(
          jsonSource,
          remapValue.loc,
          `Invalid macro remapping for import "${asUtf8(importName)}": expected string to remap to. e.g. "graphql": "bun-macro-relay" `,
        );
        continue;
      }
      const remapValueStr = estringToSpecifier(storeRefAsPtr<Pinned<EString>>(data.value)!);
      map.insert(kept(importName), remapValueStr, autoContextHash_U8s, autoContextEql_U8s);
    }
    if (map.len() > 0) macroMap.insert(kept(key), map, autoContextHash_U8s, autoContextEql_U8s);
  }
  return macroMap.moved();
}

class Parser implements Value {
  constructor(
    readonly json: Expr,
    public source: Pinned<Source>,
    readonly log: Log,
    readonly ctx: ContextData,
    /**
     * True for `./bunfig.toml`, which comes with the project. False for the user's own file and
     * for `--config`.
     */
    readonly isProjectFile: boolean,
    /** Reads `[lint]` and `[fmt]`. */
    public tool: ((a: Expr) => void) | null,
    readonly counts: Counts,
  ) {}

  /** A string or an array of strings. */
  strings(this: Pinned<Parser>, expr: Expr, error: Bytes): Pinned<Vec<Bytes>> | ThrownBunfigErrorError {
    const data = expr.data;
    if (data.kind === DataKind.EString) return vecOf<Bytes>([estringToOwned(storeRefAsPtr<Pinned<EString>>(data.value)!)]);
    if (data.kind === DataKind.EArray) {
      const array = data.value;
      const strings = pinned(roomy<Bytes>(vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items).length));
      for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items)) {
        const data = item.data;
        if (data.kind !== DataKind.EString) {
          const result = this.addError(item.loc, error);
          if (result instanceof ThrownBunfigErrorError) return result;
          unreachable();
        }
        strings.push(estringToOwned(storeRefAsPtr<Pinned<EString>>(data.value)!));
      }
      return strings;
    }
    const result = this.addError(expr.loc, error);
    if (result instanceof ThrownBunfigErrorError) return result;
    unreachable();
  }

  addError(this: Pinned<Parser>, loc: Loc, text: Bytes): true | ThrownBunfigErrorError {
    "use inline";
    this.log.addErrorOpts(text, new AddErrorOptions(this.source, loc, /* len */ 0, /* redactSensitiveInformation */ true));
    return new ThrownBunfigErrorError({ kind: ErrorKind.InvalidBunfig });
  }

  addErrorFormat(this: Pinned<Parser>, loc: Loc, args: string): true | ThrownBunfigErrorError {
    "use inline";
    this.log.addErrorFmtOpts(args, new AddErrorOptions(this.source, loc, /* len */ 0, /* redactSensitiveInformation */ true));
    return new ThrownBunfigErrorError({ kind: ErrorKind.InvalidBunfig });
  }

  expectString(this: Pinned<Parser>, expr: Expr): true | ThrownBunfigErrorError {
    if (expr.data.kind === DataKind.EString) return true;
    return this.addErrorFormat(expr.loc, `expected string but received ${dataTagName(expr.data)}`);
  }

  applyCoverageReporterItem(this: Pinned<Parser>, expr: Expr): true | ThrownBunfigErrorError {
    const itemStr = expr.asString() ?? NOTHING;
    if (isText(itemStr, "text")) {
      this.ctx.testOptions.coverage.reporters = this.ctx.testOptions.coverage.reporters.withText(true);
    } else if (isText(itemStr, "lcov")) {
      this.ctx.testOptions.coverage.reporters = this.ctx.testOptions.coverage.reporters.withLcov(true);
    } else {
      const result = this.addErrorFormat(expr.loc, `Invalid coverage reporter "${asUtf8(itemStr)}"`);
      if (result instanceof ThrownBunfigErrorError) return result;
    }
    return true;
  }

  expect(this: Pinned<Parser>, expr: Expr, token: ExprTag): true | ThrownBunfigErrorError {
    if (dataTag(expr.data) !== token) {
      return this.addErrorFormat(expr.loc, `expected ${tagTypeName(token)} but received ${dataTagName(expr.data)}`);
    }
    return true;
  }

  loadLogLevel(this: Pinned<Parser>, expr: Expr): true | ThrownBunfigErrorError {
    const result = this.expectString(expr);
    if (result instanceof ThrownBunfigErrorError) return result;
    const exprString = expr.asString() ?? NOTHING;
    let level: MessageLevel;
    if (isText(exprString, "debug")) level = MessageLevel.Debug;
    else if (isText(exprString, "error")) level = MessageLevel.Err;
    else if (isText(exprString, "warn")) level = MessageLevel.Warn;
    else if (isText(exprString, "info")) level = MessageLevel.Info;
    else return this.addError(expr.loc, letters("Invalid log level, must be one of debug, error, or warn"));
    this.ctx.args.logLevel = level as MessageLevel | null;
    return true;
  }

  loadPreload(this: Pinned<Parser>, expr: Expr): true | ThrownBunfigErrorError {
    const data = expr.data;
    switch (data.kind) {
      case DataKind.EArray: {
        const array = data.value;
        const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items);
        const preloads = pinned(roomy<Bytes>(items.length));
        for (const item of items) {
          const result = this.expectString(item);
          if (result instanceof ThrownBunfigErrorError) return result;
          const data = item.data;
          if (data.kind === DataKind.EString) {
            const s = data.value;
            if (len(storeRefAsPtr<Pinned<EString>>(s)!) > 0) preloads.push(estringToSpecifier(storeRefAsPtr<Pinned<EString>>(s)!));
          }
        }
        this.ctx.preloads.become(preloads);
        break;
      }
      case DataKind.EString: {
        const s = data.value;
        if (len(storeRefAsPtr<Pinned<EString>>(s)!) > 0)
          this.ctx.preloads.become(vecOf([estringToSpecifier(storeRefAsPtr<Pinned<EString>>(s)!)]));
        break;
      }
      case DataKind.ENull:
        break;
      default: {
        const result = this.addError(expr.loc, letters("Expected preload to be an array"));
        if (result instanceof ThrownBunfigErrorError) return result;
      }
    }
    return true;
  }

  loadEnvConfig(this: Pinned<Parser>, expr: Expr): true | ThrownBunfigErrorError {
    const data = expr.data;
    switch (data.kind) {
      case DataKind.ENull:
        // env = null -> disable default .env files
        this.ctx.args.disableDefaultEnvFiles = true;
        break;
      case DataKind.EBoolean: {
        const boolean_ = data.value;
        if (!boolean_) this.ctx.args.disableDefaultEnvFiles = true;
        break;
      }
      case DataKind.EObject: {
        const obj = data.value;
        const fileExpr = storeRefGet(obj).get(letters("file"));
        if (fileExpr !== null) {
          const data = fileExpr.data;
          if (data.kind === DataKind.ENull) {
            this.ctx.args.disableDefaultEnvFiles = true;
          } else if (data.kind === DataKind.EBoolean) {
            const boolean_ = data.value;
            if (!boolean_) this.ctx.args.disableDefaultEnvFiles = true;
          } else {
            const result = this.addError(fileExpr.loc, letters("Expected 'file' to be a boolean or null"));
            if (result instanceof ThrownBunfigErrorError) return result;
          }
        }
        break;
      }
      default: {
        const result = this.addError(expr.loc, letters("Expected 'env' to be a boolean, null, or an object"));
        if (result instanceof ThrownBunfigErrorError) return result;
      }
    }
    return true;
  }

  parseDefineMap(this: Pinned<Parser>, expr: Expr): Pinned<StringMap> | ThrownBunfigErrorError {
    const result = this.expect(expr, ExprTag.EObject);
    if (result instanceof ThrownBunfigErrorError) return result;
    const obj = dataEObject(expr.data)!;
    const properties = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties);
    let count = 0;
    for (const property of properties) {
      if (property.value!.data.kind !== DataKind.EString) continue;
      count++;
    }
    const keys = pinned(roomy<Bytes>(count));
    const values = pinned(roomy<Bytes>(count));
    for (const prop of properties) {
      const data = prop.value!.data;
      if (data.kind !== DataKind.EString) continue;
      const v = data.value;
      const propData = prop.key!.data;
      if (propData.kind !== DataKind.EString) continue;
      keys.push(estringToOwned(storeRefAsPtr<Pinned<EString>>(propData.value)!));
      values.push(estringToOwned(storeRefAsPtr<Pinned<EString>>(v)!));
    }
    return new StringMap(keys.moved(), values.moved());
  }

  readForTool(this: Pinned<Parser>, json: Expr): true | ThrownBunfigErrorError {
    const read: ((a: Expr) => void) | null = this.tool;
    if (read !== null) {
      const result = failureOf(() => read(json), ThrownLocAndVecU8);
      if (result instanceof ThrownLocAndVecU8) {
        const loc = result.error[0];
        const message = result.error[1];
        const addErrorFormat = this.addErrorFormat(loc, asUtf8(message.bytes()));
        if (addErrorFormat instanceof ThrownBunfigErrorError) return addErrorFormat;
      }
    }
    return true;
  }

  parse(this: Pinned<Parser>, cmd: OptionsTypesCommandTagTag): true | ThrownBunfigErrorError {
    let was: usize = BUNFIG[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(BUNFIG, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    const json = this.json;
    if (json.data.kind !== DataKind.EObject) {
      const result = this.addError(json.loc, letters("bunfig expects an object { } at the root"));
      if (result instanceof ThrownBunfigErrorError) return result;
    }
    if (this.counts === Counts.OnlyForTheTool) return this.readForTool(json);
    if ((this.counts as Counts) === Counts.OnlyInstall) {
      const installObj = json.getObject(letters("install"));
      if (installObj !== null) {
        this.ctx.install = BunInstall.default();
        const result = this.parseInstall(installObj);
        if (result instanceof ThrownBunfigErrorError) return result;
      }
      return true;
    }
    const expr = json.get(letters("logLevel"));
    if (expr !== null) {
      const result = this.loadLogLevel(expr);
      if (result instanceof ThrownBunfigErrorError) return result;
    }
    const jsonExpr = json.get(letters("define"));
    if (jsonExpr !== null) {
      const define = this.parseDefineMap(jsonExpr);
      if (define instanceof ThrownBunfigErrorError) return define;
      this.ctx.args.define = define;
    }
    const expr2 = json.get(letters("origin"));
    if (expr2 !== null) {
      const result = this.expectString(expr2);
      if (result instanceof ThrownBunfigErrorError) return result;
      this.ctx.args.origin = estringToOwned(storeRefGet(dataEString(expr2.data)!));
    }
    const envExpr = json.get(letters("env"));
    if (envExpr !== null) {
      const result = this.loadEnvConfig(envExpr);
      if (result instanceof ThrownBunfigErrorError) return result;
    }
    if (cmd === OptionsTypesCommandTagTag.RunCommand || (cmd as OptionsTypesCommandTagTag) === OptionsTypesCommandTagTag.AutoCommand) {
      const expr = json.get(letters("serve"));
      if (expr !== null) {
        const port = expr.get(letters("port"));
        if (port !== null) {
          const result = this.expect(port, ExprTag.ENumber);
          if (result instanceof ThrownBunfigErrorError) return result;
          const p = u16OfFloat(port.asNumber()!);
          this.ctx.args.port = p === 0 ? 3000 : p;
        }
      }
      const jsonExpr = json.get(letters("preload"));
      if (jsonExpr !== null) {
        const result = this.loadPreload(jsonExpr);
        if (result instanceof ThrownBunfigErrorError) return result;
      }
      const expr2 = json.get(letters("telemetry"));
      if (expr2 !== null) {
        const result = this.expect(expr2, ExprTag.EBoolean);
        if (result instanceof ThrownBunfigErrorError) return result;
        setEnabled(expr2.asBool()! ? TriState.Yes : TriState.No);
      }
    }
    if (cmd === OptionsTypesCommandTagTag.RunCommand || cmd === OptionsTypesCommandTagTag.AutoCommand) {
      const expr = json.get(letters("smol"));
      if (expr !== null) {
        const result = this.expect(expr, ExprTag.EBoolean);
        if (result instanceof ThrownBunfigErrorError) return result;
        this.ctx.runtimeOptions.smol = expr.asBool()!;
      }
    }
    const result = this.readForTool(json);
    if (result instanceof ThrownBunfigErrorError) return result;
    if (cmd === OptionsTypesCommandTagTag.TestCommand) {
      const test = json.get(letters("test"));
      if (test !== null) {
        const root = test.get(letters("root"));
        if (root !== null) {
          const portable = fromPortable(root.asString() ?? NOTHING);
          const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
          this.ctx.debug.testDirectory = buf.bytes();
        }
        const expr = test.get(letters("preload"));
        if (expr !== null) {
          const loadPreload = this.loadPreload(expr);
          if (loadPreload instanceof ThrownBunfigErrorError) return loadPreload;
        }
        const testExpr = test.get(letters("smol"));
        if (testExpr !== null) {
          const expect = this.expect(testExpr, ExprTag.EBoolean);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          this.ctx.runtimeOptions.smol = testExpr.asBool()!;
        }
        const expr2 = test.get(letters("environment"));
        if (expr2 !== null) {
          const expectString = this.expectString(expr2);
          if (expectString instanceof ThrownBunfigErrorError) return expectString;
          const name = expr2.asString() ?? NOTHING;
          const environment = testEnvironmentFromName(name);
          if (environment === null) {
            return this.addErrorFormat(
              expr2.loc,
              `expected "environment" to be "node", "jsdom" or "happy-dom" but received "${asUtf8(name)}"`,
            );
          }
          // --environment is parsed first and wins.
          if (this.ctx.testOptions.environment === null) this.ctx.testOptions.environment = environment as TestEnvironment | null;
        }
        // Vitest's `globals` is a boolean, and Bun always defines the globals.
        const expr3 = test.get(letters("globals"));
        if (expr3 !== null) {
          if (expr3.data.kind !== DataKind.EBoolean) {
            const expectString = this.expectString(expr3);
            if (expectString instanceof ThrownBunfigErrorError) return expectString;
            const name = expr3.asString() ?? NOTHING;
            const globals = testGlobalsFromName(name);
            if (globals === null) {
              return this.addErrorFormat(expr3.loc, `expected "globals" to be "bun" or "vitest" but received "${asUtf8(name)}"`);
            }
            // --globals is parsed first and wins.
            if (this.ctx.testOptions.globals === null) this.ctx.testOptions.globals = globals as TestGlobals | null;
          }
        }
        const expr4 = test.get(letters("reactCompiler"));
        if (expr4 !== null) {
          const scope = ReactCompilerScope.default();
          const data = expr4.data;
          if (data.kind === DataKind.EBoolean) {
            const enabled = data.value;
            // --react-compiler is parsed first and wins.
            if (enabled && this.ctx.testOptions.reactCompiler === null) this.ctx.testOptions.reactCompiler = scope;
          } else if (data.kind === DataKind.EObject) {
            const include = expr4.get(letters("include"));
            if (include !== null) {
              const strings = this.strings(include, letters("reactCompiler.include must be a string or array of strings"));
              if (strings instanceof ThrownBunfigErrorError) return strings;
              scope.include.become(strings);
            }
            const exclude = expr4.get(letters("exclude"));
            if (exclude !== null) {
              const strings = this.strings(exclude, letters("reactCompiler.exclude must be a string or array of strings"));
              if (strings instanceof ThrownBunfigErrorError) return strings;
              scope.exclude.become(strings);
            }
            this.ctx.testOptions.reactCompiler = scope;
          } else {
            const strings = this.strings(expr4, REACTCOMPILER_MUST_BE);
            if (strings instanceof ThrownBunfigErrorError) return strings;
            scope.include.become(strings);
            this.ctx.testOptions.reactCompiler = scope;
          }
        }
        const expr5 = test.get(letters("coverage"));
        if (expr5 !== null) {
          const expect = this.expect(expr5, ExprTag.EBoolean);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          this.ctx.testOptions.coverage.enabled = expr5.asBool()!;
        }
        const expr10 = test.get(letters("onlyFailures"));
        if (expr10 !== null) {
          const expect = this.expect(expr10, ExprTag.EBoolean);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          this.ctx.testOptions.reporters.onlyFailures = expr10.asBool()!;
        }
        const expr11 = test.get(letters("reporter"));
        if (expr11 !== null) {
          const expect = this.expect(expr11, ExprTag.EObject);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          const junitExpr = expr11.get(letters("junit"));
          if (junitExpr !== null) {
            const expectString = this.expectString(junitExpr);
            if (expectString instanceof ThrownBunfigErrorError) return expectString;
            const data = junitExpr.data;
            if (data.kind === DataKind.EString) {
              const s = data.value;
              if (len(storeRefAsPtr<Pinned<EString>>(s)!) > 0) {
                this.ctx.testOptions.reporters.junit = true;
                this.ctx.testOptions.reporterOutfile = estringToPath(storeRefAsPtr<Pinned<EString>>(s)!);
              }
            }
          }
          const suitesExpr = expr11.get(letters("junitSuites"));
          if (suitesExpr !== null) {
            const expectString = this.expectString(suitesExpr);
            if (expectString instanceof ThrownBunfigErrorError) return expectString;
            const name = suitesExpr.asString() ?? NOTHING;
            const suites = junitSuitesFromName(name);
            if (suites === null) {
              return this.addErrorFormat(suitesExpr.loc, `expected "junitSuites" to be "nested" or "flat" but received "${asUtf8(name)}"`);
            }
            // --reporter-junit-suites is parsed first and wins.
            if (this.ctx.testOptions.reporters.junitSuites === null)
              this.ctx.testOptions.reporters.junitSuites = suites as JunitSuites | null;
          }
          const dotsExpr = expr11.get(letters("dots")) ?? expr11.get(letters("dot"));
          if (dotsExpr !== null) {
            const expect = this.expect(dotsExpr, ExprTag.EBoolean);
            if (expect instanceof ThrownBunfigErrorError) return expect;
            this.ctx.testOptions.reporters.dots = dotsExpr.asBool()!;
          }
        }
        const expr12 = test.get(letters("coverageReporter"));
        if (expr12 !== null) {
          this.ctx.testOptions.coverage.reporters = new Reporters(false, false);
          if (expr12.data.kind === DataKind.EString) {
            const applyCoverageReporterItem = this.applyCoverageReporterItem(expr12);
            if (applyCoverageReporterItem instanceof ThrownBunfigErrorError) return applyCoverageReporterItem;
          } else {
            const expect = this.expect(expr12, ExprTag.EArray);
            if (expect instanceof ThrownBunfigErrorError) return expect;
            const arr = dataEArray(expr12.data)!;
            for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items)) {
              const expectString = this.expectString(item);
              if (expectString instanceof ThrownBunfigErrorError) return expectString;
              const applyCoverageReporterItem = this.applyCoverageReporterItem(item);
              if (applyCoverageReporterItem instanceof ThrownBunfigErrorError) return applyCoverageReporterItem;
            }
          }
        }
        const expr13 = test.get(letters("coverageDir"));
        if (expr13 !== null) {
          const expectString = this.expectString(expr13);
          if (expectString instanceof ThrownBunfigErrorError) return expectString;
          this.ctx.testOptions.coverage.reportsDirectory = estringToPath(storeRefGet(dataEString(expr13.data)!));
        }
        const expr14 = test.get(letters("coverageThreshold"));
        if (expr14 !== null) {
          const data = expr14.data;
          if (data.kind === DataKind.ENumber) {
            const n = data.value;
            this.ctx.testOptions.coverage.fractions = this.ctx.testOptions.coverage.fractions.withFunctions(n);
            this.ctx.testOptions.coverage.fractions = this.ctx.testOptions.coverage.fractions.withLines(n);
            this.ctx.testOptions.coverage.fractions = this.ctx.testOptions.coverage.fractions.withStmts(n);
            this.ctx.testOptions.coverage.failOnLowCoverage = true;
          } else {
            const expect = this.expect(expr14, ExprTag.EObject);
            if (expect instanceof ThrownBunfigErrorError) return expect;
            const functions = expr14.get(letters("functions"));
            if (functions !== null) {
              const expect = this.expect(functions, ExprTag.ENumber);
              if (expect instanceof ThrownBunfigErrorError) return expect;
              this.ctx.testOptions.coverage.fractions = this.ctx.testOptions.coverage.fractions.withFunctions(functions.asNumber()!);
              this.ctx.testOptions.coverage.failOnLowCoverage = true;
            }
            const lines = expr14.get(letters("lines"));
            if (lines !== null) {
              const expect = this.expect(lines, ExprTag.ENumber);
              if (expect instanceof ThrownBunfigErrorError) return expect;
              this.ctx.testOptions.coverage.fractions = this.ctx.testOptions.coverage.fractions.withLines(lines.asNumber()!);
              this.ctx.testOptions.coverage.failOnLowCoverage = true;
            }
            const stmts = expr14.get(letters("statements"));
            if (stmts !== null) {
              const expect = this.expect(stmts, ExprTag.ENumber);
              if (expect instanceof ThrownBunfigErrorError) return expect;
              this.ctx.testOptions.coverage.fractions = this.ctx.testOptions.coverage.fractions.withStmts(stmts.asNumber()!);
              this.ctx.testOptions.coverage.failOnLowCoverage = true;
            }
          }
        }
        // This mostly exists for debugging.
        const expr15 = test.get(letters("coverageIgnoreSourcemaps"));
        if (expr15 !== null) {
          const expect = this.expect(expr15, ExprTag.EBoolean);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          this.ctx.testOptions.coverage.ignoreSourcemap = expr15.asBool()!;
        }
        const expr16 = test.get(letters("coverageSkipTestFiles"));
        if (expr16 !== null) {
          const expect = this.expect(expr16, ExprTag.EBoolean);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          this.ctx.testOptions.coverage.skipTestFiles = expr16.asBool()!;
        }
        for (let index = 0; index < 5; index++) {
          const name = PARSE_TABLE_9[index];
          const expr17 = test.get(bytesNear(name));
          if (expr17 !== null) {
            const expect = this.expect(expr17, ExprTag.EBoolean);
            if (expect instanceof ThrownBunfigErrorError) return expect;
            this.ctx.testOptions.resetsBeforeEachTest[index] = expr17.asBool();
          }
        }
        let randomizeFromConfig: boolean | null = null;
        const expr17 = test.get(letters("randomize"));
        if (expr17 !== null) {
          const expect = this.expect(expr17, ExprTag.EBoolean);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          randomizeFromConfig = expr17.asBool();
          this.ctx.testOptions.randomize = expr17.asBool()!;
        }
        const expr18 = test.get(letters("seed"));
        if (expr18 !== null) {
          const expect = this.expect(expr18, ExprTag.ENumber);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          const seedValue = u32OfFloat(expr18.asNumber()!);
          // Validate that randomize is true when seed is specified
          const hasRandomizeTrue = randomizeFromConfig ?? this.ctx.testOptions.randomize;
          if (!hasRandomizeTrue) {
            const addError = this.addError(expr18.loc, letters('"seed" can only be used when "randomize" is true'));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
          this.ctx.testOptions.seed = seedValue;
        }
        const expr19 = test.get(letters("rerunEach"));
        if (expr19 !== null) {
          const expect = this.expect(expr19, ExprTag.ENumber);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          if (this.ctx.testOptions.retry !== 0) return this.addError(expr19.loc, letters('"rerunEach" cannot be used with "retry"'));
          this.ctx.testOptions.repeatCount = u32OfFloat(expr19.asNumber()!);
        }
        const expr20 = test.get(letters("retry"));
        if (expr20 !== null) {
          const expect = this.expect(expr20, ExprTag.ENumber);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          if (this.ctx.testOptions.repeatCount !== 0) return this.addError(expr20.loc, letters('"retry" cannot be used with "rerunEach"'));
          this.ctx.testOptions.retry = u32OfFloat(expr20.asNumber()!);
        }
        const expr21 = test.get(letters("concurrentTestGlob"));
        if (expr21 !== null) {
          const data = expr21.data;
          if (data.kind === DataKind.EString) {
            const s = data.value;
            if (len(storeRefAsPtr<Pinned<EString>>(s)!) === 0) {
              return this.addError(expr21.loc, letters("concurrentTestGlob cannot be an empty string"));
            }
            const pattern = estringToOwned(storeRefAsPtr<Pinned<EString>>(s)!);
            this.ctx.testOptions.concurrentTestGlob = vecOf([pattern]);
          } else if (data.kind === DataKind.EArray) {
            const arr = data.value;
            const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
            if (items.length === 0) return this.addError(expr21.loc, letters("concurrentTestGlob array cannot be empty"));
            const patterns = pinned(roomy<Bytes>(items.length));
            for (const item of items) {
              const data = item.data;
              if (data.kind !== DataKind.EString) {
                return this.addError(item.loc, letters("concurrentTestGlob array must contain only strings"));
              }
              const s = data.value;
              if (len(storeRefAsPtr<Pinned<EString>>(s)!) === 0) {
                return this.addError(item.loc, letters("concurrentTestGlob patterns cannot be empty strings"));
              }
              patterns.push(estringToOwned(storeRefAsPtr<Pinned<EString>>(s)!));
            }
            this.ctx.testOptions.concurrentTestGlob = patterns;
          } else {
            return this.addError(expr21.loc, letters("concurrentTestGlob must be a string or array of strings"));
          }
        }
        const expr22 = test.get(letters("coveragePathIgnorePatterns"));
        if (expr22 !== null) {
          const data = expr22.data;
          if (data.kind === DataKind.EString) {
            const s = data.value;
            this.ctx.testOptions.coverage.ignorePatterns.become(vecOf([estringToOwned(storeRefAsPtr<Pinned<EString>>(s)!)]));
          } else if (data.kind === DataKind.EArray) {
            const arr = data.value;
            const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
            if (items.length !== 0) {
              const patterns = pinned(roomy<Bytes>(items.length));
              for (const item of items) {
                const data = item.data;
                if (data.kind !== DataKind.EString) {
                  return this.addError(item.loc, letters("coveragePathIgnorePatterns array must contain only strings"));
                }
                patterns.push(estringToOwned(storeRefAsPtr<Pinned<EString>>(data.value)!));
              }
              this.ctx.testOptions.coverage.ignorePatterns.become(patterns);
            }
          } else {
            return this.addError(expr22.loc, COVERAGEPATHIGNOREPATTERNS_MUST_BE);
          }
        }
        const expr23 = test.get(letters("pathIgnorePatterns"));
        if (expr23 !== null) {
          // Only skip if --path-ignore-patterns was explicitly passed via CLI
          if (!this.ctx.testOptions.pathIgnorePatternsFromCli) {
            const data = expr23.data;
            if (data.kind === DataKind.EString) {
              const s = data.value;
              this.ctx.testOptions.pathIgnorePatterns.become(vecOf([estringToOwned(storeRefAsPtr<Pinned<EString>>(s)!)]));
            } else if (data.kind === DataKind.EArray) {
              const arr = data.value;
              const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
              if (items.length !== 0) {
                const patterns = pinned(roomy<Bytes>(items.length));
                for (const item of items) {
                  const data = item.data;
                  if (data.kind !== DataKind.EString) {
                    return this.addError(item.loc, letters("pathIgnorePatterns array must contain only strings"));
                  }
                  patterns.push(estringToOwned(storeRefAsPtr<Pinned<EString>>(data.value)!));
                }
                this.ctx.testOptions.pathIgnorePatterns.become(patterns);
              }
            } else {
              return this.addError(expr23.loc, letters("pathIgnorePatterns must be a string or array of strings"));
            }
          }
        }
      }
    }
    if (
      tagIsNpmRelated(cmd) ||
      cmd === OptionsTypesCommandTagTag.RunCommand ||
      cmd === OptionsTypesCommandTagTag.AutoCommand ||
      cmd === OptionsTypesCommandTagTag.TestCommand
    ) {
      const installObj = json.getObject(letters("install"));
      if (installObj !== null) {
        // Ensure ctx.install is allocated so later passes can write into it
        // once api::BunInstall fields land.
        if (this.ctx.install === null) this.ctx.install = BunInstall.default();
        const autoInstallExpr = installObj.get(letters("auto"));
        if (autoInstallExpr !== null) {
          if (autoInstallExpr.data.kind === DataKind.EString) {
            const key = autoInstallExpr.asString() ?? NOTHING;
            const v = mapGet(true, key);
            if (v === null) return this.addError(autoInstallExpr.loc, INVALID_AUTO_INSTALL);
            this.ctx.debug.globalCache = v;
          } else {
            const data = autoInstallExpr.data as Data;
            if (data.kind === DataKind.EBoolean) {
              const b = data.value;
              this.ctx.debug.globalCache = b ? GlobalCache.allow_install : GlobalCache.disable;
            } else {
              return this.addError(autoInstallExpr.loc, INVALID_AUTO_INSTALL);
            }
          }
        }
        const preferExpr = installObj.get(letters("prefer"));
        if (preferExpr !== null) {
          const expectString = this.expectString(preferExpr);
          if (expectString instanceof ThrownBunfigErrorError) return expectString;
          const key = preferExpr.asString() ?? NOTHING;
          const setting = preferGet(key);
          if (setting !== null) {
            this.ctx.debug.offlineModeSetting = setting as OfflineMode | null;
          } else {
            const addError = this.addError(preferExpr.loc, letters("Invalid prefer setting, must be one of online or offline"));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
        }
        const expr = installObj.get(letters("logLevel"));
        if (expr !== null) {
          const loadLogLevel = this.loadLogLevel(expr);
          if (loadLogLevel instanceof ThrownBunfigErrorError) return loadLogLevel;
        }
        // Only the package manager reads these two.
        if (this.isProjectFile && tagIsNpmRelated(cmd)) {
          const all: Lasting<[string, string][]> = [
            ["globalDir", "BUN_INSTALL_GLOBAL_DIR"],
            ["globalBinDir", "BUN_INSTALL_BIN"],
          ];
          for (const [key, envVar] of all) {
            const expr = installObj.get(bytesNear(key));
            if (expr !== null) {
              this.log.addWarningFmt(
                this.source,
                expr.loc,
                `ignoring "${key}" in project bunfig.toml, set it in $HOME/.bunfig.toml or $${envVar}`,
              );
            }
          }
        }
        const install = this.parseInstall(installObj);
        if (install instanceof ThrownBunfigErrorError) return install;
      }
      const runExpr = json.get(letters("run"));
      if (runExpr !== null) {
        const silent = runExpr.get(letters("silent"));
        if (silent !== null) {
          const value = silent.asBool();
          if (value !== null) {
            this.ctx.debug.silent = value;
          } else {
            const addError = this.addError(silent.loc, letters("Expected boolean"));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
        }
        const elideLines = runExpr.get(letters("elide-lines"));
        if (elideLines !== null) {
          const n = elideLines.asNumber();
          if (n !== null) {
            // Note: Rust `as` saturates on overflow/NaN
            this.ctx.bundlerOptions.elideLines = usizeOfFloat(n);
          } else {
            const addError = this.addError(elideLines.loc, letters("Expected number"));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
        }
        const shell = runExpr.get(letters("shell"));
        if (shell !== null) {
          const value = shell.asString();
          if (value !== null) {
            if (isText(value, "bun")) {
              this.ctx.debug.useSystemShell = false;
            } else if (isText(value, "system")) {
              this.ctx.debug.useSystemShell = true;
            } else {
              const addError = this.addError(shell.loc, letters("Invalid shell, only 'bun' and 'system' are supported"));
              if (addError instanceof ThrownBunfigErrorError) return addError;
            }
          } else {
            const addError = this.addError(shell.loc, letters("Expected string"));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
        }
        const bunFlag = runExpr.get(letters("bun"));
        if (bunFlag !== null) {
          const value = bunFlag.asBool();
          if (value !== null) {
            this.ctx.debug.runInBun = value;
          } else {
            const addError = this.addError(bunFlag.loc, letters("Expected boolean"));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
        }
        const noOrphans = runExpr.get(letters("noOrphans"));
        if (noOrphans !== null) {
          const value = noOrphans.asBool();
          if (value !== null) {
            if (value) enable();
          } else {
            const addError = this.addError(noOrphans.loc, letters("Expected boolean"));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
        }
      }
      const consoleExpr = json.get(letters("console"));
      if (consoleExpr !== null) {
        const depth = consoleExpr.get(letters("depth"));
        if (depth !== null) {
          const n = depth.asNumber();
          if (n !== null) {
            const depthValue = u16OfFloat(n);
            // Treat depth=0 as maxInt(u16) for infinite depth
            this.ctx.runtimeOptions.consoleDepth = depthValue === 0 ? 0xffff : depthValue;
          } else {
            const addError = this.addError(depth.loc, letters("Expected number"));
            if (addError instanceof ThrownBunfigErrorError) return addError;
          }
        }
      }
    }
    const serveObj = json.getObject(letters("serve"));
    if (serveObj !== null) {
      const serveObj2 = serveObj.getObject(letters("static"));
      if (serveObj2 !== null) {
        const serveStatic = this.parseServeStatic(serveObj2);
        if (serveStatic instanceof ThrownBunfigErrorError) return serveStatic;
      }
    }
    const bun = json.get(letters("bundle"));
    if (bun !== null) {
      if (
        cmd === OptionsTypesCommandTagTag.BuildCommand ||
        cmd === OptionsTypesCommandTagTag.CompileCommand ||
        cmd === OptionsTypesCommandTagTag.RunCommand ||
        cmd === OptionsTypesCommandTagTag.AutoCommand
      ) {
        const dir = bun.get(letters("outdir"));
        if (dir !== null) {
          const expectString = this.expectString(dir);
          if (expectString instanceof ThrownBunfigErrorError) return expectString;
          this.ctx.args.outputDir = estringToPath(storeRefGet(dataEString(dir.data)!));
        }
      }
      if (cmd === OptionsTypesCommandTagTag.BuildCommand || cmd === OptionsTypesCommandTagTag.CompileCommand) {
        const expr22 = bun.get(letters("logLevel"));
        if (expr22 !== null) {
          const loadLogLevel = this.loadLogLevel(expr22);
          if (loadLogLevel instanceof ThrownBunfigErrorError) return loadLogLevel;
        }
        const entryPoints = bun.get(letters("entryPoints"));
        if (entryPoints !== null) {
          const expect = this.expect(entryPoints, ExprTag.EArray);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          const arr = dataEArray(entryPoints.data)!;
          const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
          const names = pinned(roomy<Bytes>(items.length));
          for (const item of items) {
            const expectString = this.expectString(item);
            if (expectString instanceof ThrownBunfigErrorError) return expectString;
            names.push(estringToOwned(storeRefGet(dataEString(item.data)!)));
          }
          this.ctx.args.entryPoints.become(names);
        }
        const expr = bun.get(letters("packages"));
        if (expr !== null) {
          const expect = this.expect(expr, ExprTag.EObject);
          if (expect instanceof ThrownBunfigErrorError) return expect;
          const object = dataEObject(expr.data)!;
          const properties = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(object)!.properties);
          let validCount: usize = 0;
          for (const prop of properties) {
            if (prop.value!.data.kind !== DataKind.EBoolean) continue;
            validCount++;
          }
          this.ctx.debug.packageBundleMap.reserve(Math.max(validCount - this.ctx.debug.packageBundleMap.len(), 0));
          for (const prop of properties) {
            const data = prop.value!.data;
            if (data.kind !== DataKind.EBoolean) continue;
            const b = data.value;
            const keyExpr = prop.key!;
            const keyExprData = keyExpr.data;
            if (keyExprData.kind !== DataKind.EString) continue;
            const path = estringToOwned(storeRefAsPtr<Pinned<EString>>(keyExprData.value)!);
            if (!isPackagePath(path)) {
              const addError = this.addError(keyExpr.loc, letters("Expected package name"));
              if (addError instanceof ThrownBunfigErrorError) return addError;
            }
            this.ctx.debug.packageBundleMap.insert(
              path,
              b ? BundlePackage.Always : BundlePackage.Never,
              autoContextHash_U8s,
              autoContextEql_U8s,
            );
          }
        }
      }
    }
    // ── jsx ──────────────────────────────────────────────────────────────
    let jsxFactory = NOTHING;
    let jsxFragment = NOTHING;
    let jsxImportSource = NOTHING;
    let jsxRuntime = JsxRuntime.Automatic;
    let jsxDev: boolean = true;
    const expr3 = json.get(letters("jsx"));
    if (expr3 !== null) {
      const value = expr3.asString();
      if (value !== null) {
        if (isText(value, "react")) {
          jsxRuntime = JsxRuntime.Classic;
        } else if (isText(value, "react-jsx")) {
          jsxRuntime = JsxRuntime.Automatic;
          jsxDev = false;
        } else if (isText(value, "react-jsxDEV")) {
          jsxRuntime = JsxRuntime.Automatic;
          jsxDev = true;
        } else {
          const addError = this.addError(expr3.loc, INVALID_JSX_RUNTIME);
          if (addError instanceof ThrownBunfigErrorError) return addError;
        }
      }
    }
    const expr4 = json.get(letters("jsxImportSource"));
    if (expr4 !== null) {
      const value = expr4.asString();
      if (value !== null) {
        const portableSpecifier = fromPortableSpecifier(value);
        const buf: Pinned<Buf> = portableSpecifier.kind === CowKind.Borrowed ? Buf.of(portableSpecifier.value) : portableSpecifier.value;
        jsxImportSource = buf.bytes();
      }
    }
    const expr5 = json.get(letters("jsxFragment"));
    if (expr5 !== null) {
      const value = expr5.asString();
      if (value !== null) jsxFragment = kept(value);
    }
    const expr6 = json.get(letters("jsxFactory"));
    if (expr6 !== null) {
      const value = expr6.asString();
      if (value !== null) jsxFactory = kept(value);
    }
    const jsx = this.ctx.args.jsx;
    if (jsx !== null) {
      if (jsxFactory.length !== 0) jsx.factory = jsxFactory;
      if (jsxFragment.length !== 0) jsx.fragment = jsxFragment;
      if (jsxImportSource.length !== 0) jsx.importSource = jsxImportSource;
      jsx.runtime = jsxRuntime;
      jsx.development = jsxDev;
    } else {
      this.ctx.args.jsx = new Jsx(jsxFactory, jsxRuntime, jsxFragment, /* development */ jsxDev, jsxImportSource, /* sideEffects */ false);
    }
    const expr7 = json.get(letters("debug"));
    if (expr7 !== null) {
      const editor = expr7.get(letters("editor"));
      if (editor !== null) {
        const value = editor.asString();
      }
    }
    const expr8 = json.get(letters("macros"));
    if (expr8 !== null) {
      const data = expr8.data;
      if (data.kind === DataKind.EBoolean) {
        if (!data.value) this.ctx.debug.macros = { kind: MacroOptionsKind.Disable } as MacroOptions;
      } else {
        this.ctx.debug.macros = {
          kind: MacroOptionsKind.Map,
          value: parseMacrosJson(expr8, this.log, this.source),
        } as MacroOptions;
      }
      let was: usize = MACROS[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(MACROS, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
    }
    const expr10 = json.get(letters("external"));
    if (expr10 !== null) {
      const data = expr10.data;
      if (data.kind === DataKind.EString) {
        const s = data.value;
        this.ctx.args.external.become(vecOf([estringToOwned(storeRefAsPtr<Pinned<EString>>(s)!)]));
      } else if (data.kind === DataKind.EArray) {
        const array = data.value;
        const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items);
        const externals = pinned(roomy<Bytes>(items.length));
        for (const item of items) {
          const expectString = this.expectString(item);
          if (expectString instanceof ThrownBunfigErrorError) return expectString;
          const data = item.data;
          if (data.kind !== DataKind.EString) unreachable();
          externals.push(estringToOwned(storeRefAsPtr<Pinned<EString>>(data.value)!));
        }
        this.ctx.args.external.become(externals);
      } else {
        const addError = this.addError(expr10.loc, letters("Expected string or array"));
        if (addError instanceof ThrownBunfigErrorError) return addError;
      }
    }
    const expr11 = json.get(letters("loader"));
    if (expr11 !== null) {
      const expect = this.expect(expr11, ExprTag.EObject);
      if (expect instanceof ThrownBunfigErrorError) return expect;
      const obj = dataEObject(expr11.data)!;
      const properties = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties);
      const loaderNames = pinned(roomy<Bytes>(properties.length));
      const loaderValues = pinned(roomy<SchemaLoader>(properties.length));
      for (const property of properties) {
        const keyExpr = property.key!;
        const key = keyExpr.asString()!;
        if (key.length === 0) continue;
        if (key[0] !== ch(".")) {
          const addError = this.addError(keyExpr.loc, letters("file extension for loader must start with a '.'"));
          if (addError instanceof ThrownBunfigErrorError) return addError;
        }
        const value = property.value!;
        const expectString = this.expectString(value);
        if (expectString instanceof ThrownBunfigErrorError) return expectString;
        const loader = loaderFromString(value.asString()!);
        if (loader === null) {
          const addError = this.addError(value.loc, letters("Invalid loader"));
          if (addError instanceof ThrownBunfigErrorError) return addError;
          continue;
        }
        loaderNames.push(kept(key));
        loaderValues.push(loaderToApi(loader));
      }
      this.ctx.args.loaders = new LoaderMap(loaderNames.moved(), loaderValues.moved());
    }
    return true;
  }

  parseRegistryObject(this: Pinned<Parser>, obj: EObject): Pinned<NpmRegistry> | ThrownBunfigErrorError {
    // `user:pass@` / `:token@` in the URL are credentials, as in the string form.
    const url = obj.get(letters("url"));
    let npmRegistry: Pinned<NpmRegistry>;
    if (url !== null) {
      const result = this.expectString(url);
      if (result instanceof ThrownBunfigErrorError) return result;
      const url2 = url.asString()!;
      npmRegistry = NpmRegistry.fromUrl(url2);
    } else {
      npmRegistry = NpmRegistry.default();
    }
    let registry = npmRegistry;
    const username = obj.get(letters("username"));
    const password = obj.get(letters("password"));
    const token = obj.get(letters("token"));
    // Keys replace the URL's credentials as a set: from_api would favor a URL token over keys.
    if (username !== null || password !== null || token !== null)
      registry = new NpmRegistry(
        registry.url,
        /* username */ NOTHING,
        /* password */ NOTHING,
        /* token */ NOTHING,
        /* auth */ NOTHING,
        /* declaredInNpmrc */ false,
      );
    const all: Lasting<[Expr | null, Aim<Bytes>][]> = [
      [username, new ToUsernameOfNpmRegistry(registry)],
      [password, new ToPasswordOfNpmRegistry(registry)],
      [token, new ToTokenOfNpmRegistry(registry)],
    ];
    for (const [value, field] of all) {
      if (value !== null) {
        const result = this.expectString(value);
        if (result instanceof ThrownBunfigErrorError) return result;
        aim<Bytes>(field, kept(value.asString()!));
      }
    }
    return registry;
  }

  parseRegistry(this: Pinned<Parser>, expr: Expr): Pinned<NpmRegistry> | ThrownBunfigErrorError {
    const data = expr.data;
    if (data.kind === DataKind.EString) return NpmRegistry.fromUrl(storeRefAsPtr<Pinned<EString>>(data.value)!.string());
    if (data.kind === DataKind.EObject) {
      const result = this.parseRegistryObject(storeRefAsPtr<EObject>(data.value)!);
      if (result instanceof ThrownBunfigErrorError) return result;
      return result;
    }
    const result = this.addError(expr.loc, letters("Expected registry to be a URL string or an object"));
    if (result instanceof ThrownBunfigErrorError) return result;
    return NpmRegistry.default();
  }

  /** Resolves a relative path in `[install]` against the directory that contains the bunfig.toml. */
  installPath(this: Pinned<Parser>, path: Bytes): Bytes {
    const dir = dirname(this.source.path.text) ?? NOTHING;
    return BunInstall.resolvePath(dir, cowDeref_U8s(fromPortable(path)));
  }

  parseInstall(this: Pinned<Parser>, installObj: Expr): true | ThrownBunfigErrorError {
    // The helper methods (`expect*`, `addError`, `parseRegistry`) take
    // `&mut self`, which under Stacked Borrows would invalidate any
    // long-lived `&mut` derived from `this.ctx.install`. Move the box
    // out so the install borrow is provably disjoint from `self`, then
    // restore it on every exit path.
    const old = this.ctx.install;
    this.ctx.install = null as Pinned<BunInstall> | null;
    const install = old!;
    const result = this.parseInstallInner(install, installObj);
    this.ctx.install = install;
    if (result instanceof ThrownBunfigErrorError) return result;
    return true;
  }

  parseInstallInner(this: Pinned<Parser>, install: Pinned<BunInstall>, installObj: Expr): true | ThrownBunfigErrorError {
    const cafile = installObj.get(letters("cafile"));
    const ca = installObj.get(letters("ca"));
    // `ca` and `cafile` are one setting, so a file that sets either one replaces both.
    if (cafile !== null || ca !== null) {
      install.cafile = null as Bytes | null;
      install.ca = null as Ca | null;
    }
    if (cafile !== null) {
      const s = cafile.asString();
      if (s === null) return this.addError(cafile.loc, letters("Invalid cafile. Expected a string."));
      install.cafile = this.installPath(s);
    }
    if (ca !== null) {
      const data = ca.data;
      if (data.kind === DataKind.EArray) {
        const arr = data.value;
        const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
        const list = pinned(roomy<Bytes>(items.length));
        for (const item of items) {
          const s = item.asString();
          if (s !== null) list.push(kept(s));
          else return this.addError(item.loc, letters("Invalid CA. Expected a string."));
        }
        install.ca = { kind: CaKind.List, value: list.all() } as Ca | null;
      } else if (data.kind === DataKind.EString) {
        install.ca = { kind: CaKind.Str, value: estringToOwned(storeRefAsPtr<Pinned<EString>>(data.value)!) } as Ca | null;
      } else {
        return this.addError(ca.loc, letters("Invalid CA. Expected a string or an array of strings."));
      }
    }
    const exact = installObj.get(letters("exact"));
    if (exact !== null) {
      const v = exact.asBool();
      if (v !== null) install.exact = v as boolean | null;
    }
    const registry = installObj.get(letters("registry"));
    if (registry !== null) {
      const defaultRegistry = this.parseRegistry(registry);
      if (defaultRegistry instanceof ThrownBunfigErrorError) return defaultRegistry;
      install.defaultRegistry = defaultRegistry;
    }
    const scopes = installObj.get(letters("scopes"));
    if (scopes !== null) {
      const old = install.scoped;
      install.scoped = null as Pinned<NpmRegistryMap> | null;
      const registryMap = old ?? NpmRegistryMap.default();
      const result = this.expect(scopes, ExprTag.EObject);
      if (result instanceof ThrownBunfigErrorError) return result;
      const obj = dataEObject(scopes.data)!;
      registryMap.scopes.inner.reserve(vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties).length);
      for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
        const key = prop.key;
        const name_ = key !== null ? key.asString() : null;
        if (name_ === null) continue;
        const value = prop.value;
        if (value === null) continue;
        if (name_.length === 0) continue;
        const name = name_[0] === ch("@") ? cut(name_, 1) : name_;
        const registry = this.parseRegistry(value);
        if (registry instanceof ThrownBunfigErrorError) return registry;
        registryMap.scopes.insert(name, registry);
      }
      install.scoped = registryMap;
    }
    const installObjLetters = installObj.get(letters("dryRun"));
    const v = installObjLetters !== null ? installObjLetters.asBool() : null;
    if (v !== null) install.dryRun = v as boolean | null;
    const letters2 = installObj.get(letters("production"));
    const v2 = letters2 !== null ? letters2.asBool() : null;
    if (v2 !== null) install.production = v2 as boolean | null;
    const letters3 = installObj.get(letters("frozenLockfile"));
    const v3 = letters3 !== null ? letters3.asBool() : null;
    if (v3 !== null) install.frozenLockfile = v3 as boolean | null;
    const letters4 = installObj.get(letters("saveTextLockfile"));
    const v4 = letters4 !== null ? letters4.asBool() : null;
    if (v4 !== null) install.saveTextLockfile = v4 as boolean | null;
    const jobs = installObj.get(letters("concurrentScripts"));
    if (jobs !== null) {
      const n = jobs.asNumber();
      if (n !== null) {
        const n2 = u32OfFloat(n);
        install.concurrentScripts = n2 === 0 ? null : n2;
      }
    }
    const letters5 = installObj.get(letters("ignoreScripts"));
    const v5 = letters5 !== null ? letters5.asBool() : null;
    if (v5 !== null) install.ignoreScripts = v5 as boolean | null;
    const nodeLinkerExpr = installObj.get(letters("linker"));
    if (nodeLinkerExpr !== null) {
      const result = this.expectString(nodeLinkerExpr);
      if (result instanceof ThrownBunfigErrorError) return result;
      const s = nodeLinkerExpr.asString();
      if (s !== null) {
        install.nodeLinker = nodeLinkerFromStr(s);
        if (install.nodeLinker === null) {
          const addError = this.addError(nodeLinkerExpr.loc, letters('Expected one of "isolated" or "hoisted"'));
          if (addError instanceof ThrownBunfigErrorError) return addError;
        }
      }
    }
    const letters6 = installObj.get(letters("globalStore"));
    const v6 = letters6 !== null ? letters6.asBool() : null;
    if (v6 !== null) install.globalStore = v6 as boolean | null;
    const lockfileExpr = installObj.get(letters("lockfile"));
    if (lockfileExpr !== null) {
      const lockfile = lockfileExpr.get(letters("print"));
      if (lockfile !== null) {
        const result = this.expectString(lockfile);
        if (result instanceof ThrownBunfigErrorError) return result;
        const value = lockfile.asString();
        if (value !== null) {
          if (!isText(value, "bun")) {
            if (!isText(value, "yarn")) {
              const addError = this.addError(lockfile.loc, letters("Invalid lockfile format, only 'yarn' output is implemented"));
              if (addError instanceof ThrownBunfigErrorError) return addError;
            }
            install.saveYarnLockfile = true;
          }
        }
      }
      const lockfileExprLetters = lockfileExpr.get(letters("save"));
      const v = lockfileExprLetters !== null ? lockfileExprLetters.asBool() : null;
      if (v !== null) install.saveLockfile = v as boolean | null;
      const letters2 = lockfileExpr.get(letters("path"));
      const v2 = letters2 !== null ? letters2.asString() : null;
      if (v2 !== null) install.lockfilePath = kept(v2);
      const letters3 = lockfileExpr.get(letters("savePath"));
      const v3 = letters3 !== null ? letters3.asString() : null;
      if (v3 !== null) install.saveLockfilePath = kept(v3);
    }
    const letters7 = installObj.get(letters("optional"));
    const v7 = letters7 !== null ? letters7.asBool() : null;
    if (v7 !== null) install.saveOptional = v7 as boolean | null;
    const letters8 = installObj.get(letters("peer"));
    const v8 = letters8 !== null ? letters8.asBool() : null;
    if (v8 !== null) install.savePeer = v8 as boolean | null;
    const letters9 = installObj.get(letters("dev"));
    const v9 = letters9 !== null ? letters9.asBool() : null;
    if (v9 !== null) install.saveDev = v9 as boolean | null;
    const letters10 = installObj.get(letters("globalDir"));
    const v10 = letters10 !== null && !this.isProjectFile ? letters10.asString() : null;
    if (v10 !== null) install.globalDir = this.installPath(v10);
    const letters11 = installObj.get(letters("globalBinDir"));
    const v11 = letters11 !== null && !this.isProjectFile ? letters11.asString() : null;
    if (v11 !== null) install.globalBinDir = this.installPath(v11);
    const cache = installObj.get(letters("cache"));
    if (cache !== null) {
      const value = cache.asBool();
      if (value !== null) {
        if (!value) {
          install.disableCache = true as boolean | null;
          install.disableManifestCache = true as boolean | null;
        }
      } else {
        const value = cache.asString();
        if (value !== null) {
          install.cacheDirectory = this.installPath(value);
        } else if (cache.data.kind === DataKind.EObject) {
          const cacheLetters = cache.get(letters("disable"));
          const v12 = cacheLetters !== null ? cacheLetters.asBool() : null;
          if (v12 !== null) install.disableCache = v12 as boolean | null;
          const letters2 = cache.get(letters("disableManifest"));
          const v13 = letters2 !== null ? letters2.asBool() : null;
          if (v13 !== null) install.disableManifestCache = v13 as boolean | null;
          const letters3 = cache.get(letters("dir"));
          const v14 = letters3 !== null ? letters3.asString() : null;
          if (v14 !== null) install.cacheDirectory = this.installPath(v14);
        }
      }
    }
    const letters12 = installObj.get(letters("linkWorkspacePackages"));
    const v12 = letters12 !== null ? letters12.asBool() : null;
    if (v12 !== null) install.linkWorkspacePackages = v12 as boolean | null;
    const securityObj = installObj.get(letters("security"));
    if (securityObj !== null) {
      if (securityObj.data.kind === DataKind.EObject) {
        const scanner = securityObj.get(letters("scanner"));
        if (scanner !== null) {
          const result = this.expectString(scanner);
          if (result instanceof ThrownBunfigErrorError) return result;
          const eString2 = dataEString(scanner.data);
          let securityScanner: Bytes | null;
          if (eString2 !== null) {
            const f = (name: Pinned<EString>): Bytes => {
              // The scanner process runs in the project directory, so a relative path
              // from the project's own bunfig.toml already resolves correctly.
              const name2 = estringToSpecifier(storeRefGet(name));
              if (this.isProjectFile || isPackagePath(name2)) return name2;
              const path = this.installPath(name2);
              toPortableInPlace(path);
              return path;
            };
            securityScanner = f(eString2);
          } else {
            securityScanner = null;
          }
          install.securityScanner = securityScanner;
        }
      } else {
        const result = this.addError(securityObj.loc, letters("Invalid security config, expected an object"));
        if (result instanceof ThrownBunfigErrorError) return result;
      }
    }
    const minAge = installObj.get(letters("minimumReleaseAge"));
    if (minAge !== null) {
      const minAgeString = minAge.asString();
      const duration = minAgeString !== null ? parseSeconds(minAgeString) : null;
      const data = minAge.data;
      if (data.kind === DataKind.ENumber) {
        const seconds = data.value;
        if (!(seconds >= 0 && numberIsFinite(+seconds))) {
          return this.addError(minAge.loc, letters("Expected positive number of seconds for minimumReleaseAge"));
        }
        install.minimumReleaseAgeMs = seconds * MS_PER_S;
      } else if (duration !== null) {
        install.minimumReleaseAgeMs = duration !== null ? duration * MS_PER_S : null;
      } else {
        const result = this.addError(minAge.loc, letters("Expected number of seconds for minimumReleaseAge"));
        if (result instanceof ThrownBunfigErrorError) return result;
      }
    }
    const exclusions = installObj.get(letters("minimumReleaseAgeExcludes"));
    if (exclusions !== null) {
      const data = exclusions.data;
      if (data.kind === DataKind.EArray) {
        const arr = data.value;
        const raw = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
        if (raw.length !== 0) {
          const minimumReleaseAgeExcludes = pinned(roomy<Bytes>(raw.length));
          for (const p of raw) {
            const result = this.expectString(p);
            if (result instanceof ThrownBunfigErrorError) return result;
            minimumReleaseAgeExcludes.push(estringToOwned(storeRefGet(dataEString(p.data)!)));
          }
          install.minimumReleaseAgeExcludes = minimumReleaseAgeExcludes;
        }
      } else {
        // Remap PnpmMatcher errors so callers (and the
        // crash handler's `"Invalid Bunfig"` match) see the canonical
        // bunfig error; only OOM passes through unchanged.
        const result = this.addError(exclusions.loc, letters("Expected array for minimumReleaseAgeExcludes"));
        if (result instanceof ThrownBunfigErrorError) return result;
      }
    }
    const publicHoistPatternExpr = installObj.get(letters("publicHoistPattern"));
    if (publicHoistPatternExpr !== null) {
      let publicHoistPattern: PnpmMatcher;
      try {
        publicHoistPattern = PnpmMatcher.fromExpr(publicHoistPatternExpr, this.log, this.source);
      } catch (e) {
        if (!(e instanceof ThrownFromExprError)) throw e;
        return new ThrownBunfigErrorError(
          e.error === FromExprError.OutOfMemory ? { kind: ErrorKind.Alloc } : { kind: ErrorKind.InvalidBunfig },
        );
      }
      install.publicHoistPattern = publicHoistPattern;
    }
    const hoistPatternExpr = installObj.get(letters("hoistPattern"));
    if (hoistPatternExpr !== null) {
      let hoistPattern: PnpmMatcher;
      try {
        hoistPattern = PnpmMatcher.fromExpr(hoistPatternExpr, this.log, this.source);
      } catch (e) {
        if (!(e instanceof ThrownFromExprError)) throw e;
        return new ThrownBunfigErrorError(
          e.error === FromExprError.OutOfMemory ? { kind: ErrorKind.Alloc } : { kind: ErrorKind.InvalidBunfig },
        );
      }
      install.hoistPattern = hoistPattern;
    }
    const letters13 = installObj.get(letters("hoist"));
    const v13 = letters13 !== null ? letters13.asBool() : null;
    if (v13 !== null) install.hoist = v13 as boolean | null;
    const letters14 = installObj.get(letters("offline"));
    const v14 = letters14 !== null ? letters14.asBool() : null;
    if (v14 !== null) install.offline = v14 as boolean | null;
    return true;
  }

  parseServeStatic(this: Pinned<Parser>, serveObj: Expr): true | ThrownBunfigErrorError {
    const configPlugins = serveObj.get(letters("plugins"));
    if (configPlugins !== null) {
      const data = configPlugins.data;
      let plugins: Pinned<Vec<Bytes>> | null;
      if (data.kind === DataKind.EArray) {
        const arr = data.value;
        const raw = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
        if (raw.length === 0) {
          plugins = null;
        } else {
          const plugins2 = pinned(roomy<Bytes>(raw.length));
          for (const p of raw) {
            const result = this.expectString(p);
            if (result instanceof ThrownBunfigErrorError) return result;
            plugins2.push(estringToSpecifier(storeRefGet(dataEString(p.data)!)));
          }
          plugins = plugins2;
        }
      } else {
        const result = this.expectString(configPlugins);
        if (result instanceof ThrownBunfigErrorError) return result;
        const s = dataEString(configPlugins.data)!;
        plugins = vecOf([estringToSpecifier(storeRefGet(s))]);
      }
      // TODO: accept entire config object.
      this.ctx.args.servePlugins = plugins;
    }
    const hmr = serveObj.get(letters("hmr"));
    if (hmr !== null) {
      const v = hmr.asBool();
      if (v !== null) this.ctx.args.serveHmr = v as boolean | null;
    }
    const minify = serveObj.get(letters("minify"));
    if (minify !== null) {
      const v = minify.asBool();
      if (v !== null) {
        this.ctx.args.serveMinifySyntax = v as boolean | null;
        this.ctx.args.serveMinifyWhitespace = v as boolean | null;
        this.ctx.args.serveMinifyIdentifiers = v as boolean | null;
      } else if (minify.isObject()) {
        const syntax = minify.get(letters("syntax"));
        if (syntax !== null) this.ctx.args.serveMinifySyntax = syntax.asBool() ?? false;
        const whitespace = minify.get(letters("whitespace"));
        if (whitespace !== null) this.ctx.args.serveMinifyWhitespace = whitespace.asBool() ?? false;
        const identifiers = minify.get(letters("identifiers"));
        if (identifiers !== null) this.ctx.args.serveMinifyIdentifiers = identifiers.asBool() ?? false;
      } else {
        const result = this.addError(minify.loc, letters("Expected minify to be boolean or object"));
        if (result instanceof ThrownBunfigErrorError) return result;
      }
    }
    const sourcemap = serveObj.get(letters("sourcemap"));
    if (sourcemap !== null) {
      const v = sourcemap.asBool();
      if (v !== null) {
        this.ctx.args.serveSourcemap = v ? SourceMapMode.Linked : SourceMapMode.None;
      } else {
        const s = sourcemap.asString();
        if (s !== null) {
          if (isText(s, "none")) {
            this.ctx.args.serveSourcemap = SourceMapMode.None as SourceMapMode | null;
          } else if (isText(s, "linked")) {
            this.ctx.args.serveSourcemap = SourceMapMode.Linked as SourceMapMode | null;
          } else if (isText(s, "inline")) {
            this.ctx.args.serveSourcemap = SourceMapMode.Inline as SourceMapMode | null;
          } else if (isText(s, "external")) {
            this.ctx.args.serveSourcemap = SourceMapMode.External;
          } else {
            const result = this.addError(sourcemap.loc, EXPECTED_SOURCEMAP_TO);
            if (result instanceof ThrownBunfigErrorError) return result;
          }
        } else {
          const result = this.addError(sourcemap.loc, letters("Expected sourcemap to be boolean or string"));
          if (result instanceof ThrownBunfigErrorError) return result;
        }
      }
    }
    const expr = serveObj.get(letters("define"));
    if (expr !== null) {
      const serveDefine = this.parseDefineMap(expr);
      if (serveDefine instanceof ThrownBunfigErrorError) return serveDefine;
      this.ctx.args.serveDefine = serveDefine;
    }
    this.ctx.args.bunfigPath = kept(this.source.path.text);
    const publicPath = serveObj.get(letters("publicPath"));
    if (publicPath !== null) {
      const v = publicPath.asString();
      if (v !== null) this.ctx.args.servePublicPath = kept(v);
    }
    const env = serveObj.get(letters("env"));
    if (env !== null) {
      const data = env.data;
      switch (data.kind) {
        case DataKind.ENull:
          this.ctx.args.serveEnvBehavior = DotEnvBehavior.disable;
          break;
        case DataKind.EBoolean: {
          const b = data.value;
          this.ctx.args.serveEnvBehavior = b ? DotEnvBehavior.load_all : DotEnvBehavior.disable;
          break;
        }
        case DataKind.EString: {
          const str = data.value;
          const slice = storeRefAsPtr<Pinned<EString>>(str)!.string();
          const dotEnvBehavior = dotEnvBehaviorParseStr(slice);
          if (dotEnvBehavior !== null) {
            const [behavior, prefix] = dotEnvBehavior;
            if (prefix !== null) this.ctx.args.serveEnvPrefix = kept(prefix);
            this.ctx.args.serveEnvBehavior = behavior;
          } else {
            const result = this.addError(env.loc, INVALID_ENV_BEHAVIOR);
            if (result instanceof ThrownBunfigErrorError) return result;
          }
          break;
        }
        default: {
          const result = this.addError(env.loc, INVALID_ENV_BEHAVIOR);
          if (result instanceof ThrownBunfigErrorError) return result;
        }
      }
    }
    return true;
  }
}

/** What of a bunfig.toml counts. */
export const enum Counts {
  Everything,
  /** `[lint]` and `[fmt]`: the file is above the working directory. */
  OnlyForTheTool,
  /** Only the `[install]` section, which holds the package manager's settings. */
  OnlyInstall,
}

export function bunfigParse(
  cmd: OptionsTypesCommandTagTag,
  source: Pinned<Source>,
  isProjectFile: boolean,
  ctx: ContextData,
  tool: ((a: Expr) => void) | null,
  counts: Counts,
): true | ThrownBunfigErrorError {
  const logPtr = ctx.log;
  const log = logPtr!;
  const logCount = (log.errors + log.warnings) >>> 0;
  // This previously called `Arena.new()` (= `mi_heap_new` +
  // `mi_heap_destroy` on drop), which perf attributed ~1.6% of
  // `bun -e ''` startup to. Borrow the process default heap instead so
  // TOML/JSON parse allocations route through plain `mi_malloc`.
  // Parsed config lives for the process lifetime either way.
  const ext = source.path.getName().ext;
  const isToml = ext.length > 1 && isText(cut(ext, 1), "toml");
  let expr: Expr;
  if (isToml) {
    const result = tomlParse(source, log, true);
    if (!(result instanceof ThrownParsersErrorError)) {
      expr = result;
    } else {
      const e = result.error;
      if ((log.errors + log.warnings) >>> 0 === logCount)
        log.addErrorOpts(
          letters("Failed to parse"),
          new AddErrorOptions(source, locDefault(), /* len */ 0, /* redactSensitiveInformation */ true),
        );
      return new ThrownBunfigErrorError(errorFrom(e));
    }
  } else {
    const result = parseTsConfig(source, log);
    if (!(result instanceof ThrownParsersErrorError)) {
      expr = result;
    } else {
      const e = result.error;
      if ((log.errors + log.warnings) >>> 0 === logCount)
        log.addErrorOpts(
          letters("Failed to parse"),
          new AddErrorOptions(source, locDefault(), /* len */ 0, /* redactSensitiveInformation */ true),
        );
      return new ThrownBunfigErrorError(errorFrom(e));
    }
  }
  // Parser cannot hold both `&mut ctx` and `&mut ctx.args`
  // simultaneously, so bunfig
  // writes route through `this.ctx.args` directly. `log` is derived from the
  // copied raw pointer above so it does not overlap the `&mut ctx` borrow.
  const parser = pinned(new Parser(/* json */ expr, source, log, ctx, isProjectFile, tool, counts));
  return parser.parse(cmd);
}

/** Checks whether the file sets `[install.security] scanner` without applying any settings. */
export function bunfigHasSecurityScanner(source: Pinned<Source>): boolean | ThrownBunfigErrorError {
  // The AST store is not reset afterwards, because the caller may be in the middle of
  // parsing a module whose nodes live in the same store.
  let e: ThrownParsersErrorError;
  const result = tomlParse(source, Log.init(), true);
  if (result instanceof ThrownParsersErrorError) {
    e = result;
    return new ThrownBunfigErrorError(errorFrom(e.error));
  }
  const letters2 = result.get(letters("install"));
  const security = letters2 !== null ? letters2.get(letters("security")) : null;
  return security !== null && security.get(letters("scanner")) !== null;
}

/** Returns the settings in the file's `[install]` section without applying them. */
export function bunfigParseInstallSection(source: Pinned<Source>): Pinned<BunInstall> | null | ThrownBunfigErrorError {
  // The AST store is not reset afterwards, because the caller may be in the middle of
  // parsing a module whose nodes live in the same store.
  const log = Log.init();
  const ctx = new ContextData(
    /* startTime */ new Wide(0n, 0n),
    /* args */ TransformOptions.default().moved(),
    log,
    /* positionals */ new Vec<Bytes>(),
    /* passthrough */ new Vec<Bytes>(),
    /* install */ null,
    DebugOptions.default().moved(),
    TestOptions.default().moved(),
    BundlerOptions.default().moved(),
    RuntimeOptions.default().moved(),
    /* filters */ new Vec<Bytes>(),
    /* workspaces */ false,
    /* ifPresent */ false,
    /* parallel */ false,
    /* sequential */ false,
    /* noExitOnError */ false,
    /* preloads */ new Vec<Bytes>(),
    /* hasLoadedGlobalConfig */ false,
    /* originalCwd */ null,
  );
  const result = bunfigParse(OptionsTypesCommandTagTag.InstallCommand, source, true, ctx, null, Counts.OnlyInstall);
  if (result instanceof ThrownBunfigErrorError) return result;
  return ctx.install;
}

const MS_PER_S: number = Number(UTIL_MS_PER_S);
