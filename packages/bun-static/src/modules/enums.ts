// A member of an enum without a value counts on from the one before, if that is a constant. Bun's loader folds more constants than its bundler.

import { readFileSync } from "node:fs";
import { MACROS } from "../home";
import { findInCode } from "../skim";
import { applyEdits, type Edit } from "../sloppy";
import { define, loaderOf, WITH_MODE } from "./file";

export const UNCOUNTED = '"] = undefined] = "';
const MEMBER = /(?<![\w$])([\w$]+)\[\1(?:\.[\w$]+|\["(?:\\.|[^"])*"\]) = (.+?)\] = ("(?:\\.|[^"])*")/dg;
/** By the names of the enum, to which the bundler may have added a number, and of the member. */
const membersIn = (text: string) =>
  Map.groupBy(findInCode(text, MEMBER), ([, name, , key]) => name.replace(/\d+$/, "") + key);

/** For what the bundler has made of that file. The source map stays true. */
export function withCountedMembers(text: string, path: string) {
  if (!text.includes(UNCOUNTED) || loaderOf(path) === "js") return text;
  const bundled = membersIn(text);
  if (!bundled.size) return text;
  const options = { loader: loaderOf(path), target: "bun", inline: true, define, logLevel: "error" } as const;
  const loaded = membersIn(
    new Bun.Transpiler({ ...options, ...MACROS, ...WITH_MODE }).transformSync(readFileSync(path)),
  );
  const edits: Edit[] = [];
  for (const [key, members] of bundled) {
    const values = loaded.get(key)?.map(([, , value]) => value) ?? [];
    for (const [n, { 1: name, 2: value, 3: member, indices }] of members.entries()) {
      if (value !== "undefined" || !values.some(other => !isNaN(+other))) continue;
      if (values.length !== members.length && new Set(values).size > 1)
        throw new Error(
          `unsupported: ${name}[${member}] in "${path}" needs a value, since it follows a computed member`,
        );
      edits.push([...indices![2]!, (values[n] ?? values[0]).padEnd(value.length)]);
    }
  }
  return applyEdits(text, edits);
}

/** Whether one of those members, each of which is "Enum.key", may get a value under a computed key, by a built-in, or by another name of its enum. */
export function storesThroughAlias(source: string, members: Set<string>) {
  const enums = Map.groupBy(members, member => member.slice(0, member.indexOf(".")));
  /** The rest of the block. */
  const from = (at: number) => source.slice(at, Math.min(source.indexOf("\n}", at) >>> 0, at + 10_000));
  function stores(text: string, alias: string, name: string) {
    const [object, keys] = [
      RegExp.escape(alias),
      enums
        .get(name)!
        .map(m => RegExp.escape(m.slice(name.length + 1)))
        .join("|"),
    ];
    const member = `(?:\\.(?:${keys})|\\[(?!")[^\\]\\n]+\\])`;
    const forms = [
      `(?<![\\w$.])${object}${member} (?:[-+|]|\\?\\?|\\|\\|)?= `,
      `delete ${object}${member}`,
      `\\.(?:assign|definePropert\\w+|set(?<=Reflect.set))\\(${object}, (?:[^"{]|"(?:${keys})"|\\{[^}]*(?:\\.\\.\\.|\\b(?:${keys})\\b))`,
    ];
    return RegExp(forms.join("|")).test(text);
  }
  return source.matchAll(/[\w$]+(?=[[;,)])/g).some(({ 0: name, index }) => {
    if (!enums.has(name) || source[index - 1] === ".") return false;
    const before = source.substring(index - 80, index).replace(/^[^]*\n/, "");
    const [, alias, callee] = /([\w$]+) = $|(?<![\w$.])([\w$]+)\($/.exec(before) ?? [];
    if (callee === "Proxy") return true;
    const head =
      callee &&
      RegExp(`\\n(?:function ${RegExp.escape(callee)}|var ${RegExp.escape(callee)} = )\\(([\\w$]+)`).exec(source);
    if (head) return stores(from(head.index + 1).split(/\n\S/, 1)[0], head[1], name);
    return stores(before + from(index), alias && source[index + name.length] !== "[" ? alias : name, name);
  });
}
