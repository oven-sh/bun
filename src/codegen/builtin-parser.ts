import { registerNativeCall } from "./generate-js2native.ts";
import { replacements } from "./replacements.ts";

export interface MacroOptions {
  debug: boolean;
  /** Schemas this build only takes types from (`isCompiled` in scripts/build/codegen.ts). `$bindgen` of one is `void 0`, which the minifier folds. */
  typesOnly: ReadonlySet<string>;
}

const function_replacements = [
  "$debug",
  "$assert",
  "$cpp",
  "$newCppFunction",
  "$isPromiseFulfilled",
  "$isPromiseRejected",
  "$isPromisePending",
  "$bindgen",
];
const function_regexp = new RegExp(`__intrinsic__(${function_replacements.join("|").replaceAll("$", "")})`);

function escapeRegex(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function createStopRegex(allow_comma: boolean) {
  return new RegExp(
    "[/'\"}`\\)" +
      (allow_comma ? "," : "") +
      "]|(?<!\\$)\\brequire\\(|(" +
      function_replacements.map(x => escapeRegex(x) + "\\(").join("|") +
      ")",
  );
}

const stop_regex_comma = createStopRegex(true);
const stop_regex_no_comma = createStopRegex(false);

/** A `/` behind a value divides it: `a / b`, `a! / b`, `a++ / b`, `a as B<C> / d`. Any other starts a regular expression. */
const ends_in_value = /(?:(?:[\w$)\]}'"`/\x80-\uffff]|\d\.|(?<!=)>)!*|\+\+|--)$/;
const ends_in_keyword = /(?<![\w$.#])(?:await|case|delete|do|else|in|instanceof|new|return|throw|typeof|void|yield)!*$/;
/** `if (a) /b/.test(c)` and `(a) / b`. */
const ends_in_either = /(?:[)}]|(?<![\w$.#])of)$/;
const regular_expression = /^\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\//;

/**
 * Slices a string until it hits a }, but keeping in mind JS comments,
 * regex, template literals, comments, and matching {
 *
 * Used to extract function bodies without parsing the code.
 *
 * With `replace`, it will run replacements on the code
 */
export function sliceSourceCode(
  contents: string,
  replace?: MacroOptions,
  replaceRequire?: (specifier: string) => string,
  endOnComma = false,
): { result: string; rest: string } {
  let bracketCount = 0;
  let i = 0;
  let result = "";
  /** The end of `result`, less comments and white space. */
  let code = "";
  const add = (text: string) => {
    result += text;
    code = (code + text.trimEnd().slice(-16)).slice(-16);
  };
  while (contents.length) {
    const match = contents.match(endOnComma && bracketCount <= 1 ? stop_regex_comma : stop_regex_no_comma);
    i = match?.index ?? contents.length;
    if (match?.[1]) {
      i += match[1].length - 1;
    }
    bracketCount += [...contents.slice(0, i).matchAll(/[({]/g)].length;
    const chunk = replace ? applyReplacements(contents, i, replace) : [contents.slice(0, i), contents.slice(i)];
    add(chunk[0] as string);
    contents = chunk[1] as string;
    if (chunk[2]) {
      continue;
    }
    if (!contents.length) break;
    const comment = contents.match(/^\/(?:\/.*|\*[^]*?\*\/)/);
    if (comment) {
      result += comment[0];
      contents = contents.slice(comment[0].length);
      continue;
    }
    if (contents.startsWith("/")) {
      if (!ends_in_value.test(code) || ends_in_keyword.test(code)) {
        const literal = contents.match(regular_expression);
        if (!literal) throw new Error(`Regular expression did not end: ${contents.slice(0, 40)}`);
        i = literal[0].length;
      } else if (ends_in_either.test(code) && !/^\/=?\s/.test(contents)) {
        throw new Error(
          `Cannot tell a regular expression from a division. Put the one in parentheses, and a space after the other: ${contents.slice(0, 40)}`,
        );
      } else {
        i = 1;
      }
    } else if (contents.startsWith("'")) {
      i = getEndOfBasicString(contents.slice(1), "'") + 2;
    } else if (contents.startsWith('"')) {
      i = getEndOfBasicString(contents.slice(1), '"') + 2;
    } else if (contents.startsWith("`")) {
      const { result: result2, rest } = sliceTemplateLiteralSourceCode(contents.slice(1), replace);
      add("`" + result2);
      contents = rest;
      i = 0;
      continue;
    } else if (contents.startsWith("}")) {
      bracketCount--;
      if (bracketCount <= 0) {
        result += "}";
        contents = contents.slice(1);
        break;
      }
      i = 1;
    } else if (contents.startsWith(")")) {
      bracketCount--;
      if (bracketCount <= 0) {
        result += ")";
        contents = contents.slice(1);
        break;
      }
      i = 1;
    } else if (endOnComma && contents.startsWith(",")) {
      if (bracketCount <= 1) {
        contents = contents.slice(1);
        // if the next non-whitespace character is ), we will treat it like a )
        let match = contents.match(/^\s*\)/);
        if (match) {
          contents = contents.slice(match[0].length);
          result += ")";
        } else {
          result += ",";
        }
        break;
      }
      i = 1;
    } else if (contents.startsWith("require(")) {
      if (replaceRequire) {
        const staticSpecifier = contents.match(/\brequire\(["']([^"']+)["']\)/);
        if (staticSpecifier) {
          const specifier = staticSpecifier[1];
          add(replaceRequire(specifier));
          contents = contents.slice(staticSpecifier[0].length);
          continue;
        } else {
          throw new Error("Require with dynamic specifier not supported here.");
        }
      } else {
        throw new Error("Require is not supported here.");
      }
    } else {
      console.error(contents.slice(0, 100));
      throw new Error("TODO");
    }
    add(contents.slice(0, i));
    contents = contents.slice(i);
  }

  return { result, rest: contents };
}

function sliceTemplateLiteralSourceCode(contents: string, replace?: MacroOptions) {
  let i = 0;
  let result = "";
  while (contents.length) {
    i = contents.search(/`|\${|\\/);
    if (i === -1) break;
    result += contents.slice(0, i);
    contents = contents.slice(i);
    if (contents.startsWith("`")) {
      return { result: result + "`", rest: contents.slice(1) };
    } else if (contents.startsWith("$")) {
      const { result: result2, rest } = sliceSourceCode(contents.slice(1), replace);
      result += "$" + result2;
      contents = rest;
    } else {
      result += contents.slice(0, 2);
      contents = contents.slice(2);
    }
  }
  throw new Error("Template did not end");
}

function getEndOfBasicString(str: string, quote: "'" | '"') {
  let i = 0;
  while (i < str.length) {
    if (str[i] === "\\") {
      i++;
    } else if (str[i] === quote) {
      return i;
    }
    i++;
  }
  throw new Error("String did not end");
}

const anyReplacement = new RegExp(replacements.map(replacement => replacement.from.source).join("|"));

/** Applies source code replacements as defined in `replacements` */
function applyReplacements(src: string, length: number, options: MacroOptions) {
  let slice = src.slice(0, length);
  let rest = src.slice(length);
  slice = slice.replace(/(?<![\w$])\$(?=\w)/g, "__intrinsic__");
  if (anyReplacement.test(slice)) {
    for (const replacement of replacements) {
      slice = slice.replace(
        replacement.from,
        replacement.toRaw ?? replacement.to!.replaceAll("$", "__intrinsic__").replaceAll("%", "$"),
      );
    }
  }
  let match;
  if ((match = slice.match(function_regexp)) && rest.startsWith("(")) {
    const name = match[1];
    if (name === "debug") {
      const innerSlice = sliceSourceCode(rest, options);
      return [
        slice.slice(0, match.index) + "(IS_BUN_DEVELOPMENT?$debug_log" + innerSlice.result + ":void 0)",
        innerSlice.rest,
        true,
      ];
    } else if (name === "assert") {
      const checkSlice = sliceSourceCode(rest, options, undefined, true);
      let rest2 = checkSlice.rest;
      let extraArgs = "";
      if (checkSlice.result.at(-1) === ",") {
        const sliced = sliceSourceCode("(" + rest2.slice(1), options);
        extraArgs = ", " + sliced.result.slice(1, -1);
        rest2 = sliced.rest;
      }
      return [
        slice.slice(0, match.index) +
          "!(IS_BUN_DEVELOPMENT?$assert(" +
          checkSlice.result.slice(1, -1) +
          "," +
          JSON.stringify(
            checkSlice.result
              .slice(1, -1)
              .replace(/__intrinsic__/g, "$")
              .trim(),
          ) +
          extraArgs +
          "):void 0)",
        rest2,
        true,
      ];
    } else if (["cpp", "newCppFunction"].includes(name)) {
      const is_create_fn = name.startsWith("new");

      const inner = sliceSourceCode(rest, options);
      let args;
      try {
        const str =
          "[" +
          inner.result
            .slice(1, -1)
            .replaceAll("'", '"')
            .replace(/,[\s\n]*$/s, "") +
          "]";
        args = JSON.parse(str);
      } catch {
        throw new Error(`Call is not known at bundle-time: '$${name}${inner.result}'`);
      }
      if (
        args.length != (is_create_fn ? 3 : 2) ||
        typeof args[0] !== "string" ||
        typeof args[1] !== "string" ||
        (is_create_fn && typeof args[2] !== "number")
      ) {
        if (is_create_fn) {
          throw new Error(`$${name} takes three arguments, but got '$${name}${inner.result}'`);
        } else {
          throw new Error(`$${name} takes two string arguments, but got '$${name}${inner.result}'`);
        }
      }

      const id = registerNativeCall("cpp", args[0], args[1], is_create_fn ? args[2] : null);

      return [slice.slice(0, match.index) + "__intrinsic__lazy(" + id + ")", inner.rest, true];
    } else if (name === "isPromiseFulfilled" || name === "isPromiseRejected" || name === "isPromisePending") {
      const inner = sliceSourceCode(rest, options);
      // JSC::JSPromise::Status: Pending = 0, Fulfilled = 1, Rejected = 2.
      const status = name === "isPromisePending" ? 0 : name === "isPromiseFulfilled" ? 1 : 2;
      let args;
      if (options.debug) {
        // use a property on @lazy as a temporary holder for the expression. only in debug!
        args = `($assert(__intrinsic__isPromise(__intrinsic__lazy.temp=${inner.result.slice(0, -1)}))),__intrinsic__peekPromiseStatus(__intrinsic__lazy.temp) === (__intrinsic__lazy.temp = undefined, ${status}))`;
      } else {
        args = `(__intrinsic__peekPromiseStatus${inner.result} === ${status})`;
      }
      return [slice.slice(0, match.index) + args, inner.rest, true];
    } else if (name === "bindgen") {
      const inner = sliceSourceCode(rest, options);
      let args;
      try {
        const str =
          "[" +
          inner.result
            .slice(1, -1)
            .replaceAll("'", '"')
            .replace(/,[\s\n]*$/s, "") +
          "]";
        args = JSON.parse(str);
      } catch {
        throw new Error(`Call is not known at bundle-time: '$${name}${inner.result}'`);
      }
      if (args.length != 2 || typeof args[0] !== "string" || typeof args[1] !== "string") {
        throw new Error(`$${name} takes two string arguments, but got '$${name}${inner.result}'`);
      }

      if (options.typesOnly.has(args[0])) return [slice.slice(0, match.index) + "void 0", inner.rest, true];

      const id = registerNativeCall("bind", args[0], args[1], null);

      return [slice.slice(0, match.index) + "__intrinsic__lazy(" + id + ")", inner.rest, true];
    } else {
      throw new Error("Unknown preprocessor macro " + name);
    }
  }
  return [slice, rest, false];
}
