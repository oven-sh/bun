// Inputs for the test of `getContextualType()`: every place where a string `Literal` can be, and text between elements.
export const linted = ["all.tsx", "names.ts"];
export const cases = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "preserve", "moduleResolution": "bundler", "jsx": "preserve", "types": [], "noEmit": true } }
`,
  "lib.ts": `export const value = 1;\n`,
  "all.tsx": `"use strict";
import { value } from "./lib";
export { value as other } from "./lib";
type Key = "home.title" | "home.body";
type Mixed = "a" | 1 | boolean;
declare global { namespace JSX { interface IntrinsicElements { p: { title?: Key; lang?: string; children?: unknown } } interface Element { e: 1 } } }
declare function translate(key: Key): string;
declare function mixed(value: Mixed): void;
declare function generic<T extends "x" | "y">(value: T): T;
declare function loose(value: string): void;
declare function anything(value: unknown): void;
declare function pair(first: number, second: "only"): void;
declare function rest(...keys: Key[]): void;
declare class Box { constructor(key: Key); }
declare const maybe: Key | undefined;
translate("home.title");
mixed("a");
generic("x");
loose("plain");
anything("unknown");
pair(1, "only");
rest("home.title", "home.body");
new Box("home.body");
const annotated: Key = "home.title";
const one: "x" = "x";
let widened = "free";
const object: { key: Key; other: string } = { key: "home.title", other: "o" };
const list: Key[] = ["home.title"];
function returns(): Key { return "home.body"; }
const arrow = (): Key => "home.title";
function defaults(key: Key = "home.title") { return key; }
const chosen: Key = value > 0 ? "home.title" : "home.body";
const fallback: Key = maybe ?? "home.body";
const paren: Key = ("home.title");
const asserted = "x" as const;
const satisfied = "home.title" satisfies Key;
const compared = annotated === "home.title";
const member = object["key"];
widened = "assigned";
let target: Key; target = "home.body";
switch (annotated) { case "home.title": break; }
enum Color { Red = "red" }
class Holder { key: Key = "home.title"; static other = "s"; }
type Alias = "in-type";
const template = \`a\${"inner"}\`;
export const element = <p title="home.title" lang={"en"}>text {"child"} {translate("home.body")}</p>;
export const attribute = <p title={"home.body"} />;
export { annotated, one, list, returns, arrow, defaults, chosen, fallback, paren, asserted, satisfied, compared, member, Color, Holder, template };
export type { Alias };
`,
  "names.ts": `import { "value" as renamed } from "./lib";
import legacy = require("./lib");
export { renamed as "again" };
export * from "./lib";
declare module "ambient" { export const inside: "typed"; }
type Key = "a" | "b";
enum Named { "quoted name" = "init" }
interface Face { "prop": Key; "method"(): void; }
abstract class Shape {
  "field": Key = "a";
  "method"() {}
  static "fixed" = "s";
  abstract "abstract-method"(): void;
  abstract "abstract-field": Key;
  accessor "auto": Key = "b";
  ["computed"]: Key = "a";
  get "got"(): Key { return "a"; }
}
declare function take(options: { "quoted": Key; plain: Key; "method"(): void }): void;
take({ "quoted": "a", plain: "b", "method"() {} });
take({ ["quoted"]: "a", plain: "b", get "method"() { return () => {}; } });
const { "quoted": picked } = { "quoted": "v" };
declare let slot: Key;
({ "quoted": slot } = { "quoted": "a" });
const nested: { outer: { "inner": Key } } = { outer: { "inner": "b" } };
const widen = { "k": "v", ["c"]: "w", "m"() {}, get "g"() { return "r"; }, set "s"(v: string) {} };
const typed: import("./lib").value extends number ? "yes" : "no" = "yes";
export { legacy, Named, Shape, picked, slot, nested, widen, typed };
export type { Face };
`,
};
