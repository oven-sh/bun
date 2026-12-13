// `const list = teams.list(n); if (list) ..` narrows `n` if `teams.list` is a type guard. To find out, TypeScript checks what that function returns and
// keeps the type. So neither the function nor `list` is part of the cycle. TS7023 and TS7022 were reported for them, and their types were `any`.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const circularReturn = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;
const circular = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const unassignable = (type: string) => `error TS2322: Type '${type}' is not assignable to type 'never'.`;

const sync = `import { teams } from ".";
export const sync = (n: number) => {
  const list = teams.list(n);
  if (list) return { n, lists: [list].map(x => x) };
};
`;
// Two modules that import each other through `index.ts`.
const modules = (list: string, posts = sync) => ({
  "index.ts": 'export * as posts from "./posts";\nexport * as teams from "./teams";\n',
  "posts.ts": posts,
  "teams.ts": `import { posts } from ".";\n${list}\n`,
  "use.ts": 'import { teams } from ".";\nexport const t: never = teams.list(1);\n',
});
const known = (type: string) => [`posts.ts(2,14): ${circularReturn("sync")}`, `use.ts(2,14): ${unassignable(type)}`];
const unknown = (column: number) => [
  `posts.ts(2,14): ${circularReturn("sync")}`,
  `posts.ts(3,9): ${circular("list")}`,
  `teams.ts(2,${column}): ${circularReturn("list")}`,
  `use.ts(2,14): ${unassignable("any")}`,
];

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors: string[] }> = {
  "a function": {
    files: modules("export function list(n: number) { return { posts: posts.sync(n) }; }"),
    errors: known("{ posts: any; }"),
  },
  "an object in an object": {
    files: modules("export function list(n: number) { return { a: { posts: posts.sync(n) } }; }"),
    errors: known("{ a: { posts: any; }; }"),
  },
  "an object in an array": {
    files: modules("export function list(n: number) { return [{ posts: posts.sync(n) }]; }"),
    errors: known("{ posts: any; }[]"),
  },
  "an object in parentheses": {
    files: modules("export function list(n: number) { return ({ posts: posts.sync(n) }); }"),
    errors: known("{ posts: any; }"),
  },
  "a conditional expression": {
    files: modules("export function list(n: number) { return n ? { posts: posts.sync(n) } : null; }"),
    errors: known("{ posts: any; } | null"),
  },
  "an arrow function": {
    files: modules("export const list = (n: number) => { return { posts: posts.sync(n) }; };"),
    errors: known("{ posts: any; }"),
  },
  "an arrow function without a block": {
    files: modules("export const list = (n: number) => [posts.sync(n)];"),
    errors: known("any[]"),
  },
  "a condition that returns early": {
    files: modules(
      "export function list(n: number) { return { posts: posts.sync(n) }; }",
      sync.replace("if (list) return", "if (!list) return; return"),
    ),
    errors: known("{ posts: any; }"),
  },
  "static methods": {
    files: {
      "posts.ts":
        'import { Users } from "./users";\nexport class Posts { static find(n: number): any { return Users.load(n); } }\n',
      "teams.ts": `import { Posts } from "./posts";
export class Teams {
  static list(n: number) { return { team: this.find(n) }; }
  static find(n: number) {
    const list = this.list(n);
    if (list) {}
    const { post } = Posts.find(1);
    return { n, lists: [list].map(x => x), post };
  }
}
`,
      "use.ts": 'import { Teams } from "./teams";\nexport const t: never = Teams.list(1);\n',
      "users.ts":
        'import { Teams } from "./teams";\nexport class Users { static load(n: number) { return { team: Teams.find(n) }; } }\n',
    },
    errors: [`teams.ts(4,10): ${circularReturn("find")}`, `use.ts(2,14): ${unassignable("{ team: any; }")}`],
  },
  "static methods of one class": {
    files: {
      "a.ts": `export class Teams {
  static list(n: number) { return { team: this.find(n) }; }
  static find(n: number) { const list = this.list(n); if (list) {} return { n, lists: [list].map(x => x) }; }
}
export const t: never = Teams.list(1);
`,
    },
    errors: [`a.ts(3,10): ${circularReturn("find")}`, `a.ts(5,14): ${unassignable("{ team: any; }")}`],
  },
  "functions of one file": {
    files: {
      "a.ts": `export const sync = (n: number) => { const a = list(n); if (a) return { n, lists: [a].map(x => x) }; };
function list(n: number) { return { posts: sync(n) }; }
export const t: never = list(1);
`,
    },
    errors: [`a.ts(1,14): ${circularReturn("sync")}`, `a.ts(3,14): ${unassignable("{ posts: any; }")}`],
  },
  // TypeScript keeps the type of what's in the parentheses, and then checks the parentheses.
  "an arrow function with its body in parentheses": {
    files: modules("export const list = (n: number) => ({ posts: posts.sync(n) });"),
    errors: unknown(14),
  },
  // With two `return`s it can't be a type guard.
  "a function that returns in two places": {
    files: modules("export function list(n: number) { if (n) return null; return { posts: posts.sync(n) }; }"),
    errors: unknown(17),
  },
  "a condition on another variable": {
    files: modules(
      "export function list(n: number) { return { posts: posts.sync(n) }; }",
      sync.replace("if (list)", "if (n)"),
    ),
    errors: unknown(17),
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors } = programs[name];
  using dir = tempDir("check-conditions-on-results-of-calls", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout.split("\n").filter(line => line.includes("error TS"));
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: 1 });
  }
});
