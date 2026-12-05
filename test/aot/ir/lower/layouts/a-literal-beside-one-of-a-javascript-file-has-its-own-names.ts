// RUN(HELD): link
// HELD: layout [[held]] {{*}}fields=[{key="a" declared={type=anything} flags=[IsRequired]}]
// HELD: layout [[both]] {{*}}fields=[{key="a" {{*}}}, {key="b" {{*}}}]
// HELD: variable {{*}}name="list" {{*}}Array<undefined|null|[[held]]|[[both]]>
// HELD: function {{*}}name="add"
// HELD: NewObject {{*}}layout=[[both]] fields=[0, 1]

// RUN(LOOSE): link
// LOOSE: layout [[held]] {{*}}fields=[{key="a" declared={type=anything} flags=[IsRequired]}]
// LOOSE: variable {{*}}name="looseList" {{*}}Array<undefined|null|[[held]]>
// LOOSE: function {{*}}name="addLoose"
// LOOSE: NewObject {{*}}layout=[[held]] fields=[0]

// `held` is an object literal of a JavaScript file. main.ts reports implicit any, so to it `held` has the name `a` and no other, as it has to tsc. The literal beside it has `b` too, so it is another member of what the list holds, and what `add` pushes is made with the two names of that member. loose/reader.ts does not report implicit any. There `held` takes any name, so the literal beside it is one more `held`.

// FILE: main.ts
import { held } from "./lib.js";
export { addLoose } from "./loose/reader";

const list = [held, { a: 1, b: 2 }];

export function add(n: number) {
  list.push({ a: n, b: n });
}

// FILE: loose/reader.ts
import { held } from "../lib.js";

const looseList = [held, { a: 1, b: 2 }];

export function addLoose(n: number) {
  looseList.push({ a: n, b: n });
}

// FILE: loose/tsconfig.json
{"extends":"../tsconfig.json","compilerOptions":{"noImplicitAny":false}}

// FILE: lib.js
export const held = { a: 1 };

// FILE: tsconfig.json
{"compilerOptions":{"strict":true,"allowJs":true,"module":"preserve","moduleResolution":"bundler","types":[],"noEmit":true}}
