import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const source = (name: string) => join(import.meta.dir, "crossings", name);
const MODES = { closed: "parts", open: "closed,parts", parts: "inference", hosted: "inference,system" };
type Mode = keyof typeof MODES;

async function run(cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** Returns the requests that cross the bridge. */
async function compare(name: string, mode: Mode, flags: string[] = [], args: string[] = []) {
  using directory = tempDir("bun-static-crossings", {});
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const built = await run([bunExe(), cli, source(name), "-o", output, "--without", MODES[mode], ...flags]);
  expect(built).toMatchObject({ exitCode: 0 });
  if (mode === "closed") expect(built.stdout + built.stderr).not.toContain("dynamic");
  const { stdout, ...rest } = await run([bunExe(), source(name), ...args]);
  expect(rest).toEqual({ stderr: "", exitCode: 0 });
  for (const variables of [{}, { BUN_STATIC_STRESS: "997" }])
    expect(await run([output, ...args], variables)).toMatchObject({ stdout, exitCode: 0 });
  const { stderr } = await run([output, ...args.slice(0, 1)], { BUN_STATIC_STATS: "requests" });
  return stderr.match(/^request.*/gm)!;
}

describe.concurrent.skipIf(!hasTier)("what crosses the bridge in one piece", () => {
  test.each<[Mode, string[]]>([
    ["open", []],
    ["parts", []],
    ["parts", ["--check"]],
  ])("random data is written and cloned as in Bun, %s %j", async (mode, flags) => {
    await compare("data.js", mode, flags, [source("generate.js"), "0", "200"]);
  });

  test.each<[string, Mode, number]>([
    ["clones.js", "closed", 400],
    ["clones.js", "open", 400],
    ["clones.js", "parts", 400],
    ["realms.js", "open", 400],
    ["realms.js", "parts", 400],
  ])("data takes few requests in %s, %s", async (name, mode, most) => {
    expect((await compare(name, mode)).length).toBeLessThan(most);
  });

  test.each<Mode>(["open", "parts", "hosted"])("static methods are not passed over, %s", async mode => {
    await compare("hooks.js", mode);
  });

  test.each<Mode>(["open", "parts", "hosted"])("a replaced toJSON is not passed over, %s", async mode => {
    expect((await compare("dates.js", mode)).length).toBeLessThan(1000);
  });

  test.each<Mode>(["open", "parts"])("what has been serialized is freed, %s", async mode => {
    await compare("freed.js", mode);
  });

  test("a script that walks over a list gets many wrappers at once", async () => {
    expect((await compare("rows.js", "parts", ["--check"])).join()).toContain("request: wrap ");
  });

  test.each<Mode>(["closed", "open", "hosted"])("a server takes the outcome of a promise, %s", async mode => {
    const requests = await compare("handlers.js", mode, ["--check"]);
    const count = (name: string) => requests.filter(line => line.startsWith(`request: ${name}`)).length;
    expect(count("THEN")).toBeLessThan(count("RESULT") / 2);
  });

  test.each<Mode>(["closed", "open", "hosted"])("requests that share a promise share its copy, %s", async mode => {
    const requests = await compare("waiters.js", mode);
    expect(requests.filter(line => line.startsWith("request: settleInTurn"))).toHaveLength(1);
  });

  test("a rejection that the server handles is not reported", async () => {
    expect(await compare("rejections.js", "closed")).toContain("request: RESULT");
  });

  test.each<[string, Mode]>([
    ["arguments.js", "closed"],
    ["arguments.js", "open"],
    ["arguments.js", "hosted"],
    ["inherited.js", "open"],
    ["inherited.js", "hosted"],
  ])("constructors take copies in %s, %s", async (name, mode) => {
    const requests = (await compare(name, mode, ["--check"])).join();
    for (const name of ["Response", "Request", "Headers", "Blob"])
      expect(requests).toContain(`newFromCopies <${name}>`);
  });
});
