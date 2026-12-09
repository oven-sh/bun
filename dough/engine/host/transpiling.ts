"use dough";
// For what takes the transpiler of Bun before it is run
import { fixedOf, getenv } from "dough";
import { Loader } from "../../bun/js/ast-loader.ts";
import { ExportsKind } from "../../bun/js/ast-nodes.ts";
import type { Ast } from "../../bun/js/ast-result.ts";
import { Target } from "../../bun/js/ast-target.ts";
import type { Source as Input } from "../../bun/js/ast.ts";
import { attemptFailure, ThrownFailure } from "../../bun/js/base/failure.ts";
import { Log } from "../../bun/js/base/log.ts";
import { utf8Of } from "../../bun/js/base/text.ts";
import { ModuleType } from "../../bun/js/options-types-bundle-enums.ts";
import { JSXRuntime } from "../../bun/js/options-types-jsx.ts";
import { definesAtRunTime } from "../../bun/js/transpiler-defines.ts";
import { sourceOf, Transpiler } from "../../bun/js/transpiler.ts";
import { display, Vec8 } from "../../bun/rust/bytes.ts";
import type { Bytes } from "../../bun/rust/bytes.ts";
import { Err } from "../../bun/rust/core.ts";
import type { Mappings } from "../../bun/sourcemap/list.ts";
import { parse, ParseOptions } from "../../bun/sourcemap/mapping.ts";
import { JsxOptions, Syntax } from "../../compiler/text.ts";
import * as E from "../index.ts";
import { Source } from "../index.ts";
import type { JS } from "../index.ts";
import { builtin } from "./builtins.ts";
import { configure, Rewritten } from "./loader.ts";
import { optionsFor, withoutQuery } from "./resolve.ts";
import { Remapped } from "./source-maps.ts";
import { askTranslated, translated } from "./translated.ts";
import { throwIfAny } from "./transpiler.ts";

export class Written extends E.Original {
  constructor(
    private readonly source: Source,
    readonly mappings: Mappings,
  ) {
    super();
  }

  placeFor(line: int, column: int): E.Location | null {
    const found = this.mappings.find((line - 1) | 0, (column - 1) | 0);
    return found === null ? null : new E.Location(this.source.path, found.original.lines + 1, found.original.columns + 1);
  }

  textOf(path: string): string | null {
    return path === this.source.path ? this.source.text : null;
  }
}

export function transpilerFor(source: Source, syntax: u16, type: string): Transpiler {
  "use gate";
  const t = new Transpiler(Target.Bun, definesAtRunTime());
  t.isToBeRun = true;
  t.moduleType = type === "module" ? ModuleType.Esm : type === "commonjs" ? ModuleType.Cjs : ModuleType.Unknown;
  t.experimentalDecorators = (syntax & Syntax.OldDecorators) !== 0;
  t.emitDecoratorMetadata = (syntax & Syntax.Metadata) !== 0;
  t.useDefineForClassFields = (syntax & Syntax.AssignsFields) === 0;
  if ((syntax & Syntax.Jsx) === 0) return t;
  const jsx = new JsxOptions();
  configure(jsx, optionsFor(source.path));
  t.jsx.runtime = jsx.isClassic ? JSXRuntime.Classic : JSXRuntime.Automatic;
  t.jsx.development = jsx.isDevelopment;
  t.jsx.factory = fixedOf<Bytes>(jsx.factory.split(".").map(utf8Of));
  t.jsx.fragment = fixedOf<Bytes>(jsx.fragment.split(".").map(utf8Of));
  t.jsx.importFrom(utf8Of(jsx.importSource));
  return t;
}

export function loaderFor(syntax: u16): Loader {
  if ((syntax & Syntax.TypeScript) === 0) return (syntax & Syntax.Jsx) !== 0 ? Loader.Jsx : Loader.Js;
  return (syntax & Syntax.Jsx) !== 0 ? Loader.Tsx : Loader.Ts;
}

export function printed(t: Transpiler, ast: Ast, input: Input, source: Source): Rewritten | null {
  const isModule = ast.exportsKind !== ExportsKind.Cjs;
  const map = new Vec8();
  const code = attemptFailure(() => display(t.print(ast, input, true, new Vec8(), map).view()));
  if (code instanceof ThrownFailure) return null;
  const made = new Source(source.path, code, source.base);
  const mappings = parse(map.view(), null, 1, new ParseOptions(false, false));
  made.original = mappings instanceof Err ? null : new Written(source, mappings);
  made.registry = source.registry;
  return new Rewritten(made, isModule);
}

/** What Bun itself would load: the text, the URL, a tag, whether it is CommonJS, the value of what is no code, whether it is as written */
function ask(name: Atom, values: JS[]): JS[] {
  const made = askTranslated(name, values);
  if (!E.isArray(made)) throw made;
  return E.listFrom(made);
}

export function valueByBun(path: string, format: string, given: string | null = null): JS {
  if (given !== null) return ask("transpileGiven", [path, given, LOADERS.split(" ").indexOf(format)])[4];
  return ask("transpile", [path, "", format, false, 255, false])[4];
}

/** Null if it is no code. `evaluated`: the text, if it is the program of the command line */
export function codeByBun(path: string, language: string, isRequired: boolean, evaluated: string | null, isReadAside: boolean): Rewritten | null {
  const answer = ask("transpile", [path, "", language === "" ? undefined : language, isRequired, 255, isReadAside]);
  return codeIn(answer, path, evaluated, evaluated !== null);
}

export function givenCodeByBun(path: string, text: string, loader: string): Rewritten | null {
  return codeIn(ask("transpileGiven", [path, text, loader === "" ? 254 : LOADERS.split(" ").indexOf(loader)]), path, text, false);
}

function codeIn(answer: JS[], path: string, given: string | null, isBare: boolean): Rewritten | null {
  const [code, url, tag, isCommonJS, , isAsWritten] = answer;
  if (![0, 1, 2, 6].includes(E.toInt32(tag))) return null;
  const source = new Source(path, E.toStr(code), withoutQuery(path));
  source.isAsWritten = true;
  if (isAsWritten !== true) source.original = new Remapped(E.toStr(url), given);
  return new Rewritten(source, isCommonJS !== true, isCommonJS === true && isAsWritten !== true && !isBare);
}

const LOADERS = " jsx js ts tsx css file json jsonc toml wasm napi base64 dataurl text sh sqlite sqlite html yaml json5 md xml c";
let loaders: Map<string, string> | null = null;

function readLoaders(): Map<string, string> {
  const options = E.listFrom(askTranslated("optionsForWorker", []));
  const numbers = E.toStr(E.listFrom(options[9])[1]);
  return new Map(E.listFrom(options[8]).map((e, i) => [E.toStr(e), LOADERS.split(" ").at(numbers.charCodeAt(i)) ?? ""]));
}

/** By `--loader` or bunfig.toml */
export function loaderSetFor(extension: string): string {
  return translated.mustTranspile ? ((loaders ??= readLoaders()).get(extension) ?? "") : "";
}

let keeps: boolean | null = null;

/** The command line has a say in what it makes, or it has been told where to keep that. */
export function isAllByBun(): boolean {
  return translated.mustTranspile || (keeps ??= !["", "0"].includes(getenv("BUN_RUNTIME_TRANSPILER_CACHE_PATH") ?? ""));
}

/** It throws what Bun says is wrong. */
export function transpiled(source: Source, syntax: u16, type: string, wrapsCommonJS = false, isQuiet = false): Rewritten | null {
  if (E.ahead.now !== null) E.refuse("it needs the transpiler");
  return transpile(source, syntax, type, wrapsCommonJS, isQuiet);
}

function transpile(source: Source, syntax: u16, type: string, wrapsCommonJS: boolean, isQuiet: boolean): Rewritten | null {
  "use gate";
  const t = transpilerFor(source, syntax, type);
  t.wrapsCommonJS = wrapsCommonJS;
  const input = sourceOf(utf8Of(source.base), utf8Of(source.text));
  const log = new Log();
  const made = t.whileWorkingOn<Rewritten | null>(input, () => {
    const ast = t.parseScript(input, loaderFor(syntax), log);
    return ast === null || log.errors > 0 ? null : printed(t, ast, input, source);
  });
  const summary = Math.min(log.msgs.length, 256) + ' errors building "' + source.path + '"';
  if (log.errors > 0 && !isQuiet) throwIfAny(E.getV(builtin("internal/errors"), "buildMessage"), log, summary);
  return made;
}
