// Where a build keeps the text of a function for toString(), it asks the text where a statement ends: what is left of a branch that
// never runs, where the `else` of such an `if` goes, and whether a `;` has to stand in front of what follows. Not every statement
// answers: a branch that no semicolon ends is not found again by its end, and what the React Compiler made has a position and no text.
// Each text, evaluated again, runs as its function does: the program prints what it prints under `bun run`.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, slot, spawned, told } from "./harness/commands";
import { describe, test } from "./supported";

// `shown` is what the program prints, with the text of `name` evaluated again as `again`.
const programs: Record<string, { flags: string[]; name: string; text: string; shown: string; prints: string }> = {
  // The branch runs. What the build leaves of it is one byte long, and it ends where a branch that never runs would.
  "a branch that an operator leaves one name of and that no semicolon ends, minified": {
    flags: ["--minify-whitespace"],
    name: "read",
    text: `export function read(c) {
  if (c) false || x
  return "no name is read";
}
`,
    shown: "again(true)",
    prints: "ReferenceError\n",
  },
  // The block is the compiler's, and lies where its `if` does.
  "an else behind a block that the React Compiler made": {
    flags: ["--react-compiler"],
    name: "useCalled",
    text: `export function useCalled(a) {
  "use memo";
  let on = 1;
  let x = [];
  if (on || a) {
    x.push(1);
    x.push(2);
  } else x.push(a);
  return x;
}
`,
    shown: "JSON.stringify(again(0))",
    prints: "[1,2]\n",
  },
  // The compiler lays the function that the hook hands to map() behind the hook, where no semicolon ends the statement.
  "a function that the React Compiler laid in front of a statement that begins with a parenthesis": {
    flags: ["--react-compiler"],
    name: "makeHook",
    text: `export function makeHook() {
  const useIds = function useIds(items) {
    "use memo";
    return items.map(item => item.id);
  }
  false || (globalThis.head = "ran");
  return useIds;
}
`,
    shown: 'JSON.stringify(again()([{ id: 7 }])) + " " + globalThis.head',
    prints: "[7] ran\n",
  },
};

describe.concurrent("compile/aot/the text of a function, evaluated again, runs as the function", () => {
  for (const [title, { flags, name, text, shown, prints }] of Object.entries(programs)) {
    test(title, () =>
      slot(async () => {
        using dir = tempDir("aot-ends-of-statements", {
          // A file that evaluates a text keeps the texts of its own functions as written, so the function has a file of its own.
          "main.js": `import { ${name} } from "./written.jsx";
try {
  const again = (0, eval)("(" + String(${name}) + ")");
  console.log(${shown});
} catch (error) {
  console.log(error.name);
}
`,
          "written.jsx": text,
        });
        const cwd = String(dir);
        const executable = join(cwd, isWindows ? "compiled.exe" : "compiled");
        const build = [bunExe(), "build", "--compile", "--aot", ...flags, "main.js", "--outfile", executable];
        built(await spawned(build, cwd, bunEnv));
        const plain = await spawned([bunExe(), "run", "main.js"], cwd, bunEnv);
        expect(plain.stdout).toBe(prints);
        expect(told(await spawned([executable], cwd, bunEnv))).toEqual(told(plain));
      }),
    );
  }
});
