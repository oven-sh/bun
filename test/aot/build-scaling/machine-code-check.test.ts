// BUN_JSC_verifyAOTMachineCode=1: the back end checks its own work in every function. The builds of released programs turn it on, so what it costs is
// part of what those builds cost.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, tempDir } from "harness";
import { join } from "path";
import { measureCommandWithMemory } from "../analysis-scaling/measure-check";
import { without } from "../harness/capabilities";
import { withThreads } from "../harness/flags";
import { describe, test } from "../supported";

const numberOfFiles = 60;
const functionsOfFile = 10;

function fileOfProgram(file: number) {
  let text = file
    ? `import { Shelf${file >> 1}, find${file >> 1}_1 as findElsewhere } from "./file${file >> 1}";\n`
    : "";
  text += `export class Shelf${file} {
  next: Shelf${file} | null = null;
  labels: string[] = [];
  constructor(public width: number, public name: string) {}
  add(book: { title: string; copies: number }) {
    for (let copy = 0; copy < book.copies; copy++) this.labels.push(book.title + copy);
    if (this.next) this.next.add(book);
    return this.labels.length;
  }
  get size() { return this.labels.length + this.width; }
}
`;
  for (let index = 0; index < functionsOfFile; index++) {
    text += `export function find${file}_${index}(width: number, name: string, request: any): string {
  const record = { width: width + ${index}, name, extra: request.extra${index} };
  if (request.kind === "kind${index}") {
    try { return JSON.stringify(record) + request.call${index}(width); } catch (error: any) { return String(error.message) + name; }
  }
  let found = "";
  for (const [key, value] of Object.entries(request)) found += key + "=" + String(value) + record.width;
  return found + (width > ${index * 7} ? name.slice(1) : new Shelf${file}(width, name).add({ title: name, copies: width })${file ? " + findElsewhere(width - 1, name, request)" : ""});
}
`;
  }
  return text;
}

const files: Record<string, string> = {
  "index.ts":
    Array.from({ length: numberOfFiles }, (_, file) => `import * as file${file} from "./file${file}";\n`).join("") +
    `const request = JSON.parse(process.argv[2] ?? '{"count":1}');\n` +
    Array.from({ length: numberOfFiles }, (_, file) =>
      Array.from(
        { length: functionsOfFile },
        (_, index) =>
          `if (request.count === ${file * functionsOfFile + index}) console.log(file${file}.find${file}_${index}(request.count, "a", request));\n`,
      ).join(""),
    ).join(""),
};
for (let file = 0; file < numberOfFiles; file++) files[`file${file}.ts`] = fileOfProgram(file);

describe.skipIf(isDebug || isASAN || !isLinux || process.arch !== "x64" || !!without("instruction counter"))(
  "the check of machine code",
  () => {
    test("costs a build less than a fifth of what the rest of the build costs", async () => {
      using folder = tempDir("aot-machine-code-check", files);
      const build = async (checks: string) => {
        const cost = await measureCommandWithMemory(
          String(folder),
          [
            bunExe(),
            "build",
            "--compile",
            "--aot",
            withThreads(1),
            "index.ts",
            "--outfile",
            join(String(folder), "program"),
          ],
          240_000,
          { ...bunEnv, BUN_JSC_verifyAOTMachineCode: checks },
          0,
        );
        return cost.instructions!;
      };
      const without = await build("0");
      const withChecks = await build("1");
      console.error(`MACHINE-CODE-CHECK ${without} ${withChecks} ${(withChecks / without).toFixed(3)}`);
      expect(withChecks / without).toBeLessThan(1.2);
    }, 300_000);
  },
);
