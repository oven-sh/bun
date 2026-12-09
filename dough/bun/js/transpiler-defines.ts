// What is put in the place of identifiers, from bundler/defines.rs
import { Log as DataLog } from "../ast/log.ts";
import { JSONOptions, parseToRows } from "../json/document.ts";
import { bytesOf, isAsciiDigit } from "../rust/bytes.ts";
import { CallUnwrap, eIdentifierInit, eIdentifierSetCanBeRemovedIfUnused } from "./ast-e.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { Target } from "./ast-target.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import type { Log } from "./base/log.ts";
import { KEYWORDS } from "./base/names.ts";
import { NO_REF } from "./base/ref.ts";
import { isIdentifier, utf8Of } from "./base/text.ts";
import { Define, DefineData, DefineOptions } from "./parser.ts";
import { fromData, retell, stringData } from "./transpiler-data.ts";

function valueOf(text: string, log: Log): ExprData {
  const word = text.slice(0, [...text].findIndex(c => !isIdentifier(utf8Of("a" + c))) >>> 0);
  if (word === "true" || word === "false") return { kind: ExprTag.EBoolean, value: word === "true" };
  if (word === "null") return { kind: ExprTag.ENull };
  if (word === "undefined") return { kind: ExprTag.EUndefined };
  const isEscaped = text.startsWith('\\"') || text.startsWith("\\'");
  if (isEscaped) return valueOf(text.endsWith(text.slice(0, 2)) && text.length >= 4 ? text.slice(1, -2) + text[1] : text.slice(1), log);
  const bytes = utf8Of(text);
  const digits = bytes.subarray(text.startsWith("-.") ? 2 : text.startsWith("-") || text.startsWith(".") ? 1 : 0);
  if (text !== "" && !"{[\"'".includes(text[0]) && !(digits.length > 0 && isAsciiDigit(digits[0]))) return stringData(bytes);
  const said = new DataLog();
  const root = parseToRows(bytes, said, new JSONOptions(false, true, true, true, false, false, false), false);
  retell(said, null, log);
  if (root === null) throw new ThrownFailure(Failure.SyntaxError);
  return fromData(root.data);
}

function parseDefine(key: string, value: string, isDropped: boolean, log: Log): DefineData {
  const wrong = key.split(".").find(part => !isIdentifier(utf8Of(part)));
  if (wrong === key) log.errorAt(null, -1, `define key "${key}" must be a valid identifier`);
  else if (wrong !== undefined) log.errorAt(null, -1, `define key "${wrong}" contains invalid identifier "${value}"`);
  const name = value === "" ? null : utf8Of(value);
  if (value.split(".").every(part => isIdentifier(utf8Of(part)) && !KEYWORDS.split(" ").includes(part))) {
    const data: ExprData =
      value === "undefined"
        ? { kind: ExprTag.EUndefined }
        : { kind: ExprTag.EIdentifier, value: eIdentifierSetCanBeRemovedIfUnused(eIdentifierInit(NO_REF), true) };
    return DefineData.init(new DefineOptions(name, data, isDropped, true, CallUnwrap.Never, isDropped));
  }
  const data = valueOf(value, log);
  return DefineData.init(new DefineOptions(name, data, isDropped, new Expr(-1, data).isPrimitiveLiteral(), CallUnwrap.Never, isDropped));
}

export const isBun = (target: Target): boolean =>
  target === Target.Bun || target === Target.BunMacro || target === Target.ServerComponentsSsr;

export function definesOf(
  given: Map<string, string>,
  drop: string[],
  target: Target,
  nodeEnv: string,
  omitsCalls: boolean,
  log: Log,
): Define {
  const all = new Map<string, string>();
  for (const [key, value] of given) all.set(key, value);
  const isQuoted = (nodeEnv.startsWith('"') && nodeEnv.endsWith('"')) || (nodeEnv.startsWith("'") && nodeEnv.endsWith("'"));
  const quoted = isQuoted ? nodeEnv : `"${nodeEnv || "development"}"`;
  if (!all.has("process.env.NODE_ENV")) all.set("process.env.NODE_ENV", quoted);
  if (!all.has("process.env.BUN_ENV")) all.set("process.env.BUN_ENV", quoted);
  if (!all.has("process.browser")) all.set("process.browser", target === Target.Browser ? "true" : "false");
  const define = Define.withPureGlobals(drop.includes("debugger"), omitsCalls);
  for (const [key, value] of all) if (!drop.includes(key)) define.insert(utf8Of(key), parseDefine(key, value, false, log));
  for (const key of drop) if (key !== "") define.insert(utf8Of(key), parseDefine(key, "", true, log));
  if (isBun(target) && !all.has("window")) defineWindow(define);
  return define;
}

function defineWindow(define: Define): void {
  const options = new DefineOptions(bytesOf("window"), { kind: ExprTag.EUndefined }, true, false, CallUnwrap.Never, false);
  define.insert(bytesOf("window"), DefineData.init(options));
}

/** Nothing from the environment is put in. */
export function definesAtRunTime(): Define {
  const define = Define.withPureGlobals(false, true);
  defineWindow(define);
  return define;
}
