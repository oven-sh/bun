import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { plant, type Mistake } from "./plant";
import { hasTier } from "./tier";

async function run(env: object, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const inBun = (file: string) => run({}, bunExe(), join(import.meta.dir, file), "all");
/** What the program does, or why it was not built. */
async function inParts(file: string, env: object, flags: string[], ...mistakes: Mistake[]) {
  using directory = tempDir("bun-static-forecasts", {});
  const cli = mistakes.length ? plant(`${directory}`, ...mistakes) : join(import.meta.dir, "../cli.ts");
  const [source, exe] = [join(import.meta.dir, file), `${directory}/main`];
  const built = await run(env, bunExe(), cli, source, "-o", exe, "--without", "inference", ...flags);
  return built.exitCode ? built : await run(env, exe, "all");
}
const AUDITED = { BUN_STATIC_AUDIT: "1", BUN_STATIC_VERIFY: "1" };

describe.concurrent.skipIf(!hasTier)("forecasts", () => {
  /** A function that begins with "use" reads `missed` before it calls one of these. */
  const counting = (stubs: RegExp): Mistake => [
    "emit.ts",
    /^  #stub\(name.*/m,
    `$& if (this.flow.code.name.startsWith("use") && ${stubs}.test(name))
      this.#invoke(STUBS.get("get")!.id, [this.#address("pglobalThis"), this.#address(linkOf("missed"))]);`,
  ];
  /** No site ever has an answer. */
  const COUNTING: Mistake[] = [
    ["emit.ts", /^  #(bySite|setBySite)\(.*/gm, "$& need(this.#word(0));"],
    ["emit.ts", /^  #callUnknown\(.*/m, '$& return this.#callAny("call", f, self, args);'],
    counting(/^(get|set|offer|define|invoke|call|new)/),
  ];
  test("that come true leave nothing to look up", async () => {
    const flags = ["--without", "inference,stretches"];
    // Stress ends all structs early.
    const result = await inParts("forecasts/right.js", { BUN_STATIC_STRESS: "" }, flags, ...COUNTING);
    expect(result).toEqual(await inBun("forecasts/right.js"));
  });
  // An object that is not made has no shape to check, so a stretch asks a site about its prototype.
  test("that come true leave nothing to look up, given the sites of stretches", async () => {
    const [[file, place], ...others] = COUNTING;
    const sites: Mistake = [file, place, "$& if (!this.#stretch) need(this.#word(0));"];
    const result = await inParts("forecasts/right.js", { BUN_STATIC_STRESS: "" }, [], sites, ...others);
    expect(result).toEqual(await inBun("forecasts/right.js"));
  });
  // An object that is not made has no shape to check, so a stretch asks a site about its prototype.
  test("that come true leave nothing to look up, given the sites of stretches", async () => {
    const [[file, place], ...others] = COUNTING;
    const sites: Mistake = [file, place, "$& if (!this.#stretch) need(this.#word(0));"];
    const result = await inParts("forecasts/right.js", { BUN_STATIC_STRESS: "" }, [], sites, ...others);
    expect(result).toEqual(await inBun("forecasts/right.js"));
  });
  test("tell apart the heirs of one class", async () => {
    const result = await inParts("forecasts/heirs.js", { BUN_STATIC_STRESS: "" }, [], counting(/^(set|offer|define)/));
    expect(result).toEqual(await inBun("forecasts/heirs.js"));
  });
  test("leave the system library the shapes that its profile knows", async () => {
    const [file, place, text] = COUNTING[2];
    const counting = `${text}`.replace('"use"', '"take"').replace("|offer|define|invoke|call)", ")\\b");
    const { stdout } = await inParts("forecasts/trained.js", {}, [], [file, place, counting]);
    expect(stdout).toBe("hits\n");
  });
  test("hold where a profile has only seen the constructor", async () => {
    using directory = tempDir("bun-static-forecasts", {});
    const [file, exe, profile] = ["forecasts/unseen.js", `${directory}/main`, `${directory}/profile`];
    const [cli, source] = ["../cli.ts", file].map(path => join(import.meta.dir, path));
    await run({}, bunExe(), cli, source, "-o", exe, "--record", profile);
    expect(await run({}, exe)).toMatchObject({ exitCode: 0 });
    const mistakes = [COUNTING[0], counting(/^get/)];
    const result = await inParts(file, { BUN_STATIC_STRESS: "" }, ["--profile", profile], ...mistakes);
    expect(result).toEqual(await inBun(file));
  });
  test("can be turned off", async () => {
    const flags = ["--without", "inference,predictions,stretches"];
    const { stdout } = await inParts("forecasts/right.js", {}, flags, ...COUNTING);
    expect(stdout).toBe((await inBun("forecasts/right.js")).stdout.replaceAll("hits", "misses"));
  });

  test("leave the shapes that the profile of the system library expects", async () => {
    const inLibrary = COUNTING.map(([file, from, to]): Mistake => [
      file,
      from,
      to.replace('this.flow.code.name.startsWith("use")', "this.flow.lowering.part.isSystem"),
    ]);
    // Nor has a column an answer. How often it misses depends on which shapes share the low bits of their addresses.
    inLibrary.push(["emit.ts", /^  #positionIn\(.*/m, "$& need(this.#word(0));"]);
    const [lookups, otherwise] = await Promise.all(
      [[], ["--without", "inference,predictions"]].map(async flags =>
        parseInt((await inParts("forecasts/library.js", {}, flags, ...inLibrary)).stdout),
      ),
    );
    expect(lookups).toBeLessThanOrEqual(otherwise);
  });

  test("of a class without a struct fall back on sites", async () => {
    const result = await inParts("forecasts/unlisted.js", {}, [], counting(/^(get|invoke|set(?!_at))/));
    expect(result).toEqual(await inBun("forecasts/unlisted.js"));
  });

  test("make no instance larger", async () => {
    const [sizes, otherwise] = await Promise.all(
      [[], ["--without", "inference,predictions"]].map(async flags =>
        (await inParts("forecasts/room.js", {}, flags)).stdout.trim().split("\n"),
      ),
    );
    expect(sizes.map((size, n) => +size < 1.3 * +otherwise[n])).toEqual([true, true]);
  });

  test.each<[object, string[]]>([
    [AUDITED, []],
    [AUDITED, ["--sealed"]],
    [AUDITED, ["--without", "inference,structs"]],
    [{ BUN_STATIC_STRESS: "7" }, ["--check"]],
    [{ BUN_STATIC_FICKLE: "1" }, []],
    [{ BUN_STATIC_RECHECK: "1" }, []],
  ])("may be broken, with %j %j", async (env, flags) => {
    for (const file of ["forecasts/broken.js", "forecasts/changed.js"])
      expect(await inParts(file, env, flags)).toEqual(await inBun(file));
  });

  test.each([
    ["forecasts/broken.js", "1:1"],
    ["forecasts/right.js", "2:1"],
    ["forecasts/right.js", "3:4"],
    ["forecasts/changed.js", "9:2"],
    ["parts/structs.js", "4:2"],
    ["parts/members.js", "5:1"],
    ["parts/numbers.js", "6:1"],
    ["parts/loops.js", "7:1"],
    ["parts/inlined.js", "8:2"],
  ])("may be scrambled in %s by %s", async (file, seed) => {
    expect(await inParts(file, { ...AUDITED, BUN_STATIC_SCRAMBLE: seed }, [])).toEqual(await inBun(file));
  });

  test("may contradict a proof", async () => {
    const found = await inParts("forecasts/proven.js", { BUN_STATIC_SCRAMBLE: "1:1" }, ["--sealed"]);
    expect(found).toEqual(await inBun("forecasts/proven.js"));
  });

  test.each<[string, Mistake]>([
    ["no check", ["emit.ts", /need\(this.#op\("Equal", shape, entry\)\);/, ""]],
    ["no bounds", ["emit.ts", /4 \* RUNTIME.COLUMN - size/g, "8 * RUNTIME.COLUMN - size"]],
    ["no such position", ["emit.ts", /offsetOfPosition\(roster, key\)/, "$& + 2"]],
    ["narrow rows", ["emit.ts", /#rowOf\(object, need, 8\)/, "#rowOf(object, need)"]],
    ["too few keys", ["rosters.ts", /\[0, \.\.\.claims/, "$&.slice(0, 1)"]],
    ["keys that may be read-only", ["forecast/properties.ts", /writes \? CLAIMS_WRITES/, "writes ? 0"]],
    ["slots that may be outside", ["forecast/properties.ts", /roster: /, "claims: CLAIMS_INSIDE, $&"]],
  ])("are audited, and a roster with %s is found", async (_, mistake) => {
    expect((await inParts("forecasts/right.js", AUDITED, [], mistake)).stderr).toContain("has no proof");
  });

  test("survive the fuzzer", async () => {
    const found = await run({}, bunExe(), join(import.meta.dir, "fuzz-forecasts.ts"), "0", "0");
    expect(found).toEqual({ stdout: "seed 0 is right\n", stderr: "", exitCode: 0 });
  });
});
