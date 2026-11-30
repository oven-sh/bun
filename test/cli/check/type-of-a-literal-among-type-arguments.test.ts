// For a property written `name: value`, the printer takes the type from what is written if that is the type that the
// checker has, and TypeScript finds out by checking `value` once more. An object literal gets a new type at every
// check, so `bun check` asks instead whether the type is one that holds the type of an object literal in `value`,
// as `({ a: 1 } | string)[]` does for `[{ a: 1 }, ""]`.
//
// It went through the type arguments along every path that doesn't come back to itself. There are more than 100! of
// those in a union of 100 tuples that each name the union, which `ExpressionSpecification` of
// `@maplibre/maplibre-gl-style-spec` is (https://github.com/oven-sh/bun/issues/49748), and 2 to the power of 48 in a
// pair of a pair 48 deep. And it went through them for a `value` without an object literal in it, for which TypeScript
// looks at no type argument. To look at one is to make it, and to make too many is an error that TypeScript then
// doesn't report (TS2589).
//
// The expected output is what TypeScript 7.0.2 prints.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { endChildren, spawn } from "../children";
import { tsc } from "./differential";

afterAll(endChildren);

// Before the fix none of these ended. The test's own limit is longer, so that no child outlives its test.
const limit = isDebug || isASAN ? 30_000 : 10_000;

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
    skipLibCheck: true,
  },
});

// `"".repeat` is slow in debug builds of JavaScriptCore.
const repeat = (text: string, count: number) => Buffer.alloc(text.length * count, text).toString();

/** The lines that `cmd` prints for `a.ts`, without the summary. */
async function linesOf(cmd: string[], source: string) {
  using dir = tempDir("check-type-of-a-literal", { "tsconfig.json": tsconfig, "a.ts": source });
  await using proc = spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    timeout: limit,
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  return { lines: stdout.split(/\r?\n/).filter(line => /^a\.ts\(|^ +\S/.test(line)), exitCode };
}

const check = (source: string, ...flags: string[]) => linesOf([bunExe(), "check", "--no-pretty", ...flags], source);
const withDeclarations = ["--declaration", "true"];
const isolated = [...withDeclarations, "--isolatedDeclarations", "true"];

describe.concurrent("a tuple of a union of 100 tuples that each name the union", () => {
  const count = 100;
  const declarations = `type E =\n${Array.from({ length: count }, (_, i) => `  | ["op${i + 1}", string | E, E?]\n`).join("")};
type Layer = { type: "symbol"; layout: { size: unknown } } | { type: "line"; layout: { size: unknown } };
const size: E = ["op1", "count"];
declare const held: { size: typeof size };
declare const set: Set<E>;
declare function same<T>(value: T): T;
`;
  const line = count + 8;
  const tuple = `["op1", string | E, (E | undefined)?]`;

  test.each([
    // The value has no object literal of its own, so its type isn't gone through.
    ["a name", "size", tuple],
    ["a property", "held.size", tuple],
    ["a list with an object literal in a call", "[size, same({ a: 1 })]", `({ a: number; } | ${tuple})[]`],
    // The tuples are gone through, each once, before the type of the object literal is found.
    ["a list with a list of it and an object literal", "[[size], { b: 1 }]", `(${tuple}[] | { b: number; })[]`],
    ["a list with a set of the union and an object literal", "[set, { b: 1 }]", `(Set<E> | { b: number; })[]`],
    [
      "a list with a constant pair of it and an object literal",
      "[[held.size, { b: 1 }] as const]",
      `(readonly [${tuple}, { readonly b: 1; }])[]`,
    ],
    [
      "a list with a constant pair of it and an object literal with a spread",
      "[[held.size, { ...held }] as const]",
      `(readonly [${tuple}, { readonly size: typeof size; }])[]`,
    ],
  ])(
    "is printed in the message for the object literal that has it as %s",
    async (_, value, printed) => {
      const source = `${declarations}const layer = { type: "" as const, layout: { size: ${value} } };\nconst spec: Layer = layer;\n`;
      const layer = `{ type: ""; layout: { size: ${printed}; }; }`;
      expect(await check(source)).toEqual({
        lines: [
          `a.ts(${line + 1},7): error TS2322: Type '${layer}' is not assignable to type 'Layer'.`,
          `  Type '${layer}' is not assignable to type '{ type: "line"; layout: { size: unknown; }; }'.`,
          `    Types of property 'type' are incompatible.`,
          `      Type '""' is not assignable to type '"line"'.`,
        ],
        exitCode: 1,
      });
    },
    2 * limit,
  );

  const exported = `${declarations}export const all = { property: held.size, name: size, list: [[size], { a: 1 }] };\n`;

  test(
    "is written to a declaration file",
    async () => {
      expect(await check(exported, ...withDeclarations)).toEqual({ lines: [], exitCode: 0 });
    },
    2 * limit,
  );

  test(
    "is reported where `isolatedDeclarations` can't infer it",
    async () => {
      const cannotInfer = (column: number, code: number, what: string) =>
        `a.ts(${line},${column}): error TS${code}: ${what} with --isolatedDeclarations.`;
      expect(await check(exported, ...isolated)).toEqual({
        lines: [
          cannotInfer(32, 9013, "Expression type can't be inferred"),
          cannotInfer(49, 9013, "Expression type can't be inferred"),
          cannotInfer(61, 9017, "Only const arrays can be inferred"),
        ],
        exitCode: 1,
      });
    },
    2 * limit,
  );
});

// `P<P<0>>` holds `P<0>` twice, and no type holds itself.
test.concurrent(
  "a pair of a pair, 48 deep, is written to a declaration file",
  async () => {
    const source = `type P<X> = [X, X];
declare const held: { pairs: ${repeat("P<", 48)}0${repeat(">", 48)} };
export const all = { property: [held.pairs, { a: 1 }] };
`;
    expect(await check(source, ...withDeclarations)).toEqual({ lines: [], exitCode: 0 });
  },
  2 * limit,
);

// `B<string, []>` has 2 to the power of 20 tuples in it, each a type of its own, which is more than TypeScript lets one
// statement make. What is in a call or in a function is checked once, so an object literal there doesn't count.
test.concurrent(
  "the type arguments of a value with no object literal of its own aren't made",
  async () => {
    const values = [
      "size",
      "size!",
      "(size)",
      "size satisfies B<string, []>",
      "held.size",
      `held["size"]`,
      "same(size)",
      "[size]",
      "[size, same({ a: 1 })]",
      "[size, () => ({ a: 1 })]",
      "cond ? size : size",
      "size || size",
    ];
    const source = `type B<X, D extends 0[]> = D["length"] extends 20 ? [X] : [B<[X], [...D, 0]>?, B<X[], [...D, 0]>?];
type Layer = { type: "symbol"; layout: { size: unknown } } | { type: "line"; layout: { size: unknown } };
declare const size: B<string, []>;
declare const held: { size: typeof size };
declare const cond: boolean;
declare function same<T>(value: T): T;
${values.map((value, index) => `const layer${index} = { type: "" as const, layout: { size: ${value} } };\nconst spec${index}: Layer = layer${index};\n`).join("")}function withThis(this: B<string, []>) {
  const layer = { type: "" as const, layout: { size: this } };
  const spec: Layer = layer;
}
`;
    const { lines, exitCode } = await check(source);
    // One error for each value, and none for what its type is made of.
    expect({
      errors: lines.flatMap(it => /^a\.ts\(\d+,\d+\): error TS\d+/.exec(it) ?? []),
      exitCode,
    }).toEqual({
      errors: [
        ...values.map((_, index) => `a.ts(${2 * index + 8},7): error TS2322`),
        `a.ts(${2 * values.length + 9},9): error TS2322`,
      ],
      exitCode: 1,
    });
  },
  2 * limit,
);

// Every value with every type, each on a line and with types of its own. TypeScript is the oracle, so no output is
// stored. `T$` is the type of `this`, of `x`, of `o.x` and of what `g` returns.
const types = [
  `type U$ = ${Array.from({ length: 100 }, (_, i) => `["op${i + 1}", string | U$, U$?]`).join(" | ")}; type T$ = ["op1", string | U$, U$?];`,
  `type U$ = ${Array.from({ length: 100 }, (_, i) => `["op${i + 1}", string | U$, U$?]`).join(" | ")}; type T$ = Array<Map<U$, U$[]>>;`,
  `type P$<X> = [X, X]; type T$ = ${repeat("P$<", 48)}0${repeat(">", 48)};`,
  `interface I$<X, Y> { a: X; b: Y } type Q$<X> = I$<X, X>; type T$ = ${repeat("Q$<", 48)}0${repeat(">", 48)};`,
  `type L$0 = [0]; ${Array.from({ length: 300 }, (_, i) => `type L$${i + 1} = [${i + 1}, L$${i}];`).join(" ")} type T$ = L$300;`,
];
const values = [
  ...["x", "this", "x!", "x satisfies T$", "(x)", "x as T$", "o.x", `o["x"]`, "o?.x", "g()", "c ? x : x", "(0, x)"],
  ...["x || x", "[x]", "[...[x]]", "{ ...o }.x", "{ inner: x }", "[x, { a: 1 }]", "[{ a: 1 }, x]", "[[x], { a: 1 }]"],
  ...[
    "[x, same({ a: 1 })]",
    "[x, () => ({ a: 1 })]",
    "[x, class { a = 1 }]",
    "[[x, { a: 1 }] as const]",
    "[x, { ...o }]",
  ],
];
const parameters = "this: T$, x: T$, o: { x: T$ }, g: () => T$, c: boolean";
const wrongLayer = `{ const layer = { type: "" as const, layout: { size: VALUE } }; const wrong: { type: "line" } = layer; }`;

test.concurrent.skipIf(!tsc).each([
  ["in the message for the object literal that has it", [], wrongLayer],
  ["in a declaration file", withDeclarations, "{ return { size: VALUE }; }"],
  ["under `isolatedDeclarations`", isolated, "{ return { size: VALUE }; }"],
])(
  "matches tsc for every value and type, %s",
  async (_, flags, body) => {
    // A debug build checks every sixth.
    const step = isDebug || isASAN ? 6 : 1;
    const cells = types
      .flatMap(type => values.map(value => `${type} export function f$(${parameters}) ${body.replace("VALUE", value)}`))
      .filter((_, index) => index % step === 0)
      .map((cell, index) => cell.replaceAll("$", `_${index}`));
    // The error in the last line proves that the check ran.
    const source = ["declare function same<V>(value: V): V;", ...cells, `const checked: number = "";`];
    const byLine = ({ lines }: { lines: string[] }) => {
      const messages: string[][] = source.map(() => []);
      let line = 0;
      for (const text of lines) {
        line = +(/^a\.ts\((\d+),/.exec(text)?.[1] ?? line);
        messages[line - 1]?.push(text);
      }
      return messages;
    };
    const text = source.join("\n") + "\n";
    const [theirs, ours] = await Promise.all([
      linesOf([tsc!, "-p", ".", "--pretty", "false", ...flags], text).then(byLine),
      check(text, ...flags).then(byLine),
    ]);
    expect(theirs.at(-1)?.[0]).toContain("error TS2322");
    expect(
      source.flatMap((cell, index) => (Bun.deepEquals(theirs[index], ours[index]) ? [] : [cell.slice(-120)])),
    ).toEqual([]);
  },
  2 * limit,
);
