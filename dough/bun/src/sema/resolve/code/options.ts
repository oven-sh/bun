"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { loadHostParseRuntimePackageJson } from "../../../ahead.ts";
import type { LoadHost } from "../../../aot/load/host.ts";
import type { Cow } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../json.ts";
import { CodeImportKind } from "../code.ts";
import type { FileSearch, FoundCode } from "../code-host.ts";
import { JsxSettings } from "./config.ts";
import { PlainSearch } from "./search.ts";

export class ExtensionOrders implements Value {
  constructor(
    readonly import_: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly require: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly nodeModulesImport: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly nodeModulesRequire: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): ExtensionOrders {
    return new ExtensionOrders(this.import_.moved(), this.require.moved(), this.nodeModulesImport.moved(), this.nodeModulesRequire.moved());
  }

  clone(this: Pinned<ExtensionOrders>): ExtensionOrders {
    return new ExtensionOrders(
      vecOf(this.import_.all().map(x => pinned(x.clone()))),
      vecOf(this.require.all().map(x => pinned(x.clone()))),
      vecOf(this.nodeModulesImport.all().map(x => pinned(x.clone()))),
      vecOf(this.nodeModulesRequire.all().map(x => pinned(x.clone()))),
    );
  }

  static bunRun(): ExtensionOrders {
    "use inline";
    return new ExtensionOrders(
      /* import_ */ byteStrings([".tsx", ".jsx", ".mts", ".ts", ".mjs", ".js", ".cts", ".cjs", ".json"]),
      /* require */ byteStrings([".tsx", ".ts", ".jsx", ".cts", ".cjs", ".js", ".mjs", ".mts", ".json", ".node"]),
      /* nodeModulesImport */ byteStrings([".mjs", ".jsx", ".mts", ".js", ".cjs", ".tsx", ".ts", ".cts", ".json"]),
      /* nodeModulesRequire */ byteStrings([".jsx", ".cjs", ".js", ".mjs", ".mts", ".tsx", ".ts", ".cts", ".json", ".node"]),
    );
  }

  forKind(this: Pinned<ExtensionOrders>, kind: CodeImportKind, isInNodeModules: boolean): Lasting<Pinned<Buf>[]> {
    if ((kind === CodeImportKind.EntryPoint || kind === CodeImportKind.Import) && !isInNodeModules) return this.import_.all();
    if ((kind === CodeImportKind.EntryPoint || kind === CodeImportKind.Import) && isInNodeModules) return this.nodeModulesImport.all();
    if (kind === CodeImportKind.Require && !isInNodeModules) return this.require.all();
    return this.nodeModulesRequire.all();
  }
}

export class CodeOptions implements Value {
  constructor(
    readonly workingDirectory: Inline<Pinned<Buf>>,
    readonly conditions: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly customConditions: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public prefersModuleField: boolean,
    readonly extensionOrders: Inline<Pinned<ExtensionOrders>>,
    public preservesSymlinks: boolean,
    readonly nodePaths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public tsconfigOverride: Pinned<Buf> | null,
    public transpilesByWorkingDirectory: boolean,
    public allowsEsModuleMark: boolean,
    public jsx: JsxSettings,
    public forcedJsxDevelopment: boolean | null,
    readonly mocksAnyFile: boolean,
    readonly followsPathsToFunctionsOfOtherFiles: boolean,
    public buildsExecutable: boolean,
    readonly entryPointsThatRunFirst: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public ignoresDeclaredSideEffects: boolean,
    readonly looksForTypeErrors: boolean,
    /** `bun check --aot`: also reports type errors in the TypeScript sources of dependencies. */
    readonly checksDependencySources: boolean,
  ) {}

  moved(): CodeOptions {
    return new CodeOptions(
      this.workingDirectory.moved(),
      this.conditions.moved(),
      this.customConditions.moved(),
      this.prefersModuleField,
      this.extensionOrders.moved(),
      this.preservesSymlinks,
      this.nodePaths.moved(),
      this.tsconfigOverride,
      this.transpilesByWorkingDirectory,
      this.allowsEsModuleMark,
      this.jsx,
      this.forcedJsxDevelopment,
      this.mocksAnyFile,
      this.followsPathsToFunctionsOfOtherFiles,
      this.buildsExecutable,
      this.entryPointsThatRunFirst.moved(),
      this.ignoresDeclaredSideEffects,
      this.looksForTypeErrors,
      this.checksDependencySources,
    );
  }

  clone(this: Pinned<CodeOptions>): CodeOptions {
    const tsconfigOverride = this.tsconfigOverride;
    return new CodeOptions(
      this.workingDirectory.clone(),
      vecOf(this.conditions.all().map(x => pinned(x.clone()))),
      vecOf(this.customConditions.all().map(x => pinned(x.clone()))),
      this.prefersModuleField,
      this.extensionOrders.clone(),
      this.preservesSymlinks,
      vecOf(this.nodePaths.all().map(x => pinned(x.clone()))),
      tsconfigOverride !== null ? tsconfigOverride.clone() : null,
      this.transpilesByWorkingDirectory,
      this.allowsEsModuleMark,
      this.jsx.clone(),
      this.forcedJsxDevelopment,
      this.mocksAnyFile,
      this.followsPathsToFunctionsOfOtherFiles,
      this.buildsExecutable,
      vecOf(this.entryPointsThatRunFirst.all().map(x => pinned(x.clone()))),
      this.ignoresDeclaredSideEffects,
      this.looksForTypeErrors,
      this.checksDependencySources,
    );
  }

  static bunRun(workingDirectory: Bytes): CodeOptions {
    const options = pinned(
      new CodeOptions(
        Buf.of(workingDirectory),
        /* conditions */ byteStrings(["bun", "node", "node-addons"]),
        /* customConditions */ new Vec<Pinned<Buf>>(),
        /* prefersModuleField */ false,
        ExtensionOrders.bunRun(),
        /* preservesSymlinks */ false,
        /* nodePaths */ new Vec<Pinned<Buf>>(),
        /* tsconfigOverride */ null,
        /* transpilesByWorkingDirectory */ false,
        /* allowsEsModuleMark */ false,
        JsxSettings.default(),
        /* forcedJsxDevelopment */ null,
        /* mocksAnyFile */ false,
        /* followsPathsToFunctionsOfOtherFiles */ false,
        /* buildsExecutable */ false,
        /* entryPointsThatRunFirst */ new Vec<Pinned<Buf>>(),
        /* ignoresDeclaredSideEffects */ false,
        /* looksForTypeErrors */ false,
        /* checksDependencySources */ false,
      ),
    );
    options.addCustomCondition(AOT_CONDITION);
    return options.moved();
  }

  removeCondition(this: Pinned<CodeOptions>, condition: Bytes): void {
    "use inline";
    const all: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = [this.conditions, this.customConditions];
    for (const list of all) list.retain(it => !isSame(it.bytes(), condition));
  }

  addCustomCondition(this: Pinned<CodeOptions>, condition: Bytes): void {
    const all: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = [this.conditions, this.customConditions];
    for (const list of all) if (!list.all().some(x => isSame(x.bytes(), condition))) list.push(Buf.of(condition));
  }

  matchesCondition(this: Pinned<CodeOptions>, condition: Bytes, kind: CodeImportKind): boolean {
    const kindCondition = kind === CodeImportKind.EntryPoint || kind === CodeImportKind.Import ? letters("import") : letters("require");
    return (
      isText(condition, "default") || isSame(condition, kindCondition) || this.conditions.all().some(x => isSame(x.bytes(), condition))
    );
  }

  findFilePlainly(this: Pinned<CodeOptions>, host: Pinned<LoadHost>, search: FileSearch): FoundCode {
    return this.findFile(host, loadHostParseRuntimePackageJson, search);
  }

  findFile<
    H extends {
      isDir(path: Bytes): boolean;
      isFile(path: Bytes): boolean;
      read(path: Bytes): Cow<Bytes, Pinned<Buf>> | null;
      entries(path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>];
    },
  >(this: Pinned<CodeOptions>, host: H, parseManifest: (a: H, b: Bytes) => Json | null, search: FileSearch): FoundCode {
    "use inline";
    const plain = pinned(
      new PlainSearch<H>(
        host,
        parseManifest,
        this.extensionOrders,
        search.kind,
        search.prefersModuleField,
        /* holds */ (condition: Bytes): boolean => this.matchesCondition(condition, search.kind),
        /* arena */ null,
      ),
    );
    return plain.find(search.specifier, search.directory);
  }
}

export const AOT_CONDITION: Bytes = bytesOf("aot");

function byteStrings(texts: Lasting<string[]>): Vec<Pinned<Buf>> {
  "use inline";
  return mappedList<string, Pinned<Buf>>(texts, item => Buf.ofText(item)).moved();
}
