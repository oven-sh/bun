// A member of an enum without a value counts on from the one before, if that is a constant. Bun's loader folds more constants than its bundler.

import { readFileSync } from "node:fs";
import { MACROS } from "../home";
import { findInCode } from "../skim";
import { applyEdits, type Edit } from "../sloppy";
import { define, loaderOf } from "./file";

export const UNCOUNTED = '"] = undefined] = "';
const MEMBER = /(?<![\w$])([\w$]+)\[\1(?:\.[\w$]+|\["(?:\\.|[^"])*"\]) = (.+?)\] = ("(?:\\.|[^"])*")/dg;
/** By the names of the enum, to which the bundler may have added a number, and of the member. */
const membersIn = (text: string) =>
  Map.groupBy(findInCode(text, MEMBER), ([, name, , key]) => name.replace(/\d+$/, "") + key);

/** For what the bundler has made of that file. The source map stays true. */
export function withCountedMembers(text: string, path: string) {
  if (!text.includes(UNCOUNTED) || loaderOf(path) === "js") return text;
  const options = { loader: loaderOf(path), target: "bun", inline: true, define, logLevel: "error" } as const;
  const loaded = membersIn(new Bun.Transpiler({ ...options, ...MACROS }).transformSync(readFileSync(path)));
  const edits: Edit[] = [];
  for (const [key, members] of membersIn(text)) {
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
