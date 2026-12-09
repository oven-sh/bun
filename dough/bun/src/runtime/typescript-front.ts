"use on demand";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes, stripSuffix, stripSuffixBytes } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiAlphanumeric, isAsciiDigit, isSame, isText } from "../../rust/bytes.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, immutableLastIndexOfChar, indexOf, indexOfAny, split } from "../bun-core/string/immutable.ts";

const VAR_TYPESCRIPT_EXPORTS: Bytes = letters("\nvar typescript_exports = {};\n__export(typescript_exports, {\n");

function between(text: Bytes, start: Bytes, end: Bytes): Bytes | null {
  const index = indexOf(text, start);
  if (index === null) return null;
  const rest = text.subarray(index + start.length);
  const restIndexOf = indexOf(rest, end);
  if (restIndexOf === null) return null;
  return rest.subarray(0, restIndexOf);
}

function isWord(text: Bytes): boolean {
  "use inline";
  return text.length !== 0 && text.every(x => isAsciiAlphanumeric(x) || x === ch("_"));
}

function isPlainString(text: Bytes): boolean {
  "use inline";
  if (text.length >= 2 && text[0] === ch('"') && text[text.length - 1] === ch('"')) {
    const inner = text.subarray(1, text.length - 1);
    if (indexOfAny(inner, letters('"\\\r\n')) === null) return true;
  }
  return false;
}

/** `E[E["a"] = 1 /* b * /] = "a";` or `E["a"] = "b";` */
function isMember(line: Bytes, parameter: Bytes): boolean {
  const check_ = (): boolean | null => {
    const open = (it: Bytes): usize | null => {
      const rest = stripPrefixBytes(it, parameter);
      if (rest === null) return null;
      if (stripPrefix(rest, "[") === null) return null;
      return parameter.length + 1;
    };
    const prefix = stripPrefix(line, "  ");
    if (prefix === null) return null;
    const rest2 = stripSuffix(prefix, ";");
    if (rest2 === null) return null;
    const open2 = open(rest2);
    if (open2 === null) return null;
    const rest = rest2.subarray(open2);
    const inner = open(rest);
    const rest3 = rest.subarray(inner ?? 0);
    const at = indexOf(rest3, letters("] = "));
    if (at === null) return null;
    const name = rest3.subarray(0, at);
    let text = rest3.subarray(at + 4);
    if (inner !== null) {
      const rest = stripSuffixBytes(text, name);
      if (rest === null) return null;
      const suffix = stripSuffix(rest, "] = ");
      if (suffix === null) return null;
      text = suffix;
    }
    const beforeEnd = stripSuffix(text, " */");
    if (beforeEnd !== null) {
      const at = indexOf(beforeEnd, letters(" /* "));
      if (at === null) return null;
      const comment = beforeEnd.subarray(at + 4);
      const iterator = split(comment, letters("."));
      let found: boolean = true;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!isWord(next)) {
          found = false;
          break;
        }
      }
      if (!found) return null;
      text = text.subarray(0, at);
    }
    const digits = stripPrefix(text, "-") ?? text;
    const isNumber = digits.length !== 0 && digits.every(x => isAsciiDigit(x));
    return isPlainString(name) && (isNumber || isPlainString(text));
  };
  return check_() === true;
}

/** Each enum of nothing but literals with the function that fills it */
function typescriptFrontEnums(text: Bytes): Vec<[Bytes, Bytes]> {
  const found = pinned(new Vec<[Bytes, Bytes]>());
  let rest = text;
  for (;;) {
    const at = indexOf(rest, MIDDLE);
    if (at === null) break;
    const lastIndex = immutableLastIndexOfChar(rest.subarray(0, at), 10);
    const line = lastIndex !== null ? lastIndex + 1 : 0;
    const name = stripPrefix(rest.subarray(line, at), "var ");
    rest = rest.subarray(at + MIDDLE.length - 1);
    const function_ = (): [Bytes, Bytes] | null => {
      if (!(name !== null && isWord(name))) return null;
      const end = indexOf(rest, letters("\n})("));
      if (end === null) return null;
      const after = stripPrefixBytes(rest.subarray(end + 4), name);
      if (after === null) return null;
      if (stripPrefix(after, " || {});\n") === null) return null;
      const lines = split(rest.subarray(0, end), letters("\n"));
      const bytes = lines.next();
      if (bytes === null) return null;
      const prefix = stripPrefix(bytes, "(");
      if (prefix === null) return null;
      const parameter = stripSuffix(prefix, ") => {");
      if (parameter === null) return null;
      const last = pinned(concat(letters("  return "), parameter, letters(";")));
      let word = isWord(parameter);
      if (word) {
        let holds: boolean = true;
        for (let it = lines.iteratorNext(); it !== null; it = lines.iteratorNext()) {
          if (!(isSame(it, last.bytes()) || isMember(it, parameter))) {
            holds = false;
            break;
          }
        }
        word = holds;
      }
      return word ? [name, rest.subarray(0, end + 2)] : null;
    };
    const function2 = function_();
    if (function2 !== null) found.push(function2);
  }
  sortPart(found.room, 0, found.length, (x, y) => orderOfBytes(x[0], y[0]) || orderOfBytes(x[1], y[1]));
  return found.moved();
}

const MIDDLE: Bytes = bytesOf(" = /* @__PURE__ */ ((");

/** The code of that module. `text`: typescript.js, as it is since version 5.5 */
export function frontOf(text: Bytes): Pinned<Buf> | null {
  const exports = between(text, VAR_TYPESCRIPT_EXPORTS, letters("\n});\nmodule.exports = __toCommonJS(typescript_exports);\n"));
  if (exports === null) return null;
  if (!contains(text, letters("\nvar __toCommonJS = (mod) => (__copyProps, mod);"))) return null;
  const enums = pinned(typescriptFrontEnums(text));
  const names = pinned(new Buf());
  const known = pinned(new Buf());
  const iterator = split(exports, letters("\n"));
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const line3 = stripPrefix(line, "  ");
    if (line3 === null) return null;
    const line2 = stripSuffix(line3, ",") ?? line3;
    const at = indexOf(line2, letters(": () => "));
    if (at === null) return null;
    const name = line2.subarray(0, at);
    const local = line2.subarray(at + 8);
    if (!isWord(name) || !isWord(local)) return null;
    names.add(concat(name, letters(" ")).bytes());
    const at2 = searchBy(enums.all(), x => orderOfBytes(x[0], local));
    if (!(at2 instanceof ThrownUsize)) {
      known.add(concat(name, letters(": "), enums.room[at2][1], letters(",\n")).bytes());
    } else if (isText(local, "version") || isText(local, "versionMajorMinor")) {
      const value = between(text, concat(letters("\nvar "), local, letters(" = ")).bytes(), letters(";\n"));
      if (!(value !== null && isPlainString(value))) return null;
      known.add(concat(name, letters(": () => "), value, letters(",\n")).bytes());
    }
  }
  if (names.length > 0) names.pop();
  return concat(
    letters('module.exports = $Bun_lazy.front(require, __filename, "'),
    names.bytes(),
    letters('", {\n'),
    known.bytes(),
    letters("});\n"),
  );
}
