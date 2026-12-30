// Long strings that cross the bridge after each append. See static_tier/common_text.h.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function compare(name: string, flags: string, args: string[] = [], variables = {}, limit = "true") {
  using directory = tempDir("bun-static-common-text", {});
  const [cwd, entry] = [String(directory), join(import.meta.dir, "common-text", name)];
  const expected = await run(cwd, [bunExe(), entry, ...args]);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", ...flags.split(" ")];
  const inspects = "BUN_STATIC_INSPECT" in variables;
  expect(await run(cwd, build, inspects ? { BUN_STATIC_INSPECT: "1" } : {})).toMatchObject({ exitCode: 0 });
  // Copies would take many minutes.
  expect(await run(cwd, ["sh", "-c", `ulimit -t 100; ${limit}; exec ./main "$@"`, "sh", ...args], variables)).toEqual(
    expected,
  );
}

const MODES = ["--without=inference", "--without=inference,system", "--without=parts"];
// The heap is much smaller with ASan.
const length = isASAN ? 2 ** 19 : 2 ** 22;
// It mostly comes with stress, which makes every other step take a new cell.
const steps = isASAN ? "8000" : "200000";

describe.concurrent.skipIf(!hasTier)("a string that grows", () => {
  test.each(MODES)("is not copied each time, %s", flags => compare("growth.cjs", flags, [String(length)]));
  test("nor in a closed program", () => compare("socket.cjs", "--without=parts"));
  // With --check, cells become common almost at once.
  test.skipIf(isASAN)("is freed", () => compare("freed.cjs", "--without=inference --check"));
  test.each(MODES)("keeps its characters, %s", flags => compare("steps.cjs", `${flags} --check`, ["6000"]));
  test("also under stress", () =>
    compare("steps.cjs", "--without=inference --check", ["1000"], { BUN_STATIC_STRESS: "5" }));
});

describe.concurrent.skipIf(!hasTier)("a string of the engine that crosses again", () => {
  test.each(MODES)("is not taken for a similar one, %s", flags => compare("similar.cjs", `${flags} --check`, ["3000"]));
  test("nor under stress", () =>
    compare("similar.cjs", "--without=inference --check", ["300"], { BUN_STATIC_STRESS: "5" }));
  test.skipIf(isASAN).each(["--without=inference", "--without=parts"])(
    "nor for one that has died, has moved or has another width, %s",
    flags => compare("forms.cjs", flags, ["1", "200"], { BUN_STATIC_INSPECT: "7x20" }),
  );
  describe.skipIf(isASAN).each(["--without=inference", "--without=parts"])("%s", flags => {
    const variables = { MOST_MEGABYTES: "600" };
    test("is kept only a few times, although many others cross", () => compare("kept-often.cjs", flags, [], variables));
    test("as is a slice of it", () => compare("kept-slice.cjs", flags, [], variables));
    test("takes no more memory each time that it goes back", () =>
      compare("sent-back.cjs", flags, ["5", "20000", "0"], variables));
    test.each(["30000", "50000"])("nor a few alike of %s characters", length =>
      compare("alike.cjs", flags, [length, "40000"], variables),
    );
  });
});

test.concurrent.skipIf(!hasTier || isASAN)(
  "strings that grow are not copied where they take half of a limit on data",
  () => compare("kept.cjs", "--without=inference", ["100"], {}, "ulimit -d 900000"),
);

test.concurrent.skipIf(!hasTier || isASAN)("versions of a string share their characters where memory is short", () =>
  compare("versions.cjs", "--without=inference", [], { BUN_STATIC_MEMORY_MB: "150" }),
);

test.concurrent.skipIf(!hasTier || isASAN)("equal sums of the engine share their pieces", () =>
  compare("equal.cjs", "--without=inference --check", [], {}, "ulimit -d 400000"),
);

describe.concurrent.skipIf(!hasTier)("a sum that is only made to be passed", () => {
  test.each(MODES)("is not copied each time, %s", flags => compare("sums.cjs", flags, [String(length), "sums", steps]));
  test.skipIf(isASAN)("nor with a limit on data", () =>
    compare("sums.cjs", "--without=inference", [String(length), "sums", steps], {}, "ulimit -d 2000000"),
  );
  // A repetition of this length only stays unwritten where the memory ends before the heap does.
  test.each(["doubled", "aroundRepeat"])("nor with a repetition, %s", kind =>
    compare("sums.cjs", "--without=inference", [String(length), kind, steps], { BUN_STATIC_MEMORY_MB: "1500" }),
  );
  test("is only flattened once if it is read", () =>
    compare(
      "sums.cjs",
      "--without=inference",
      [String(length), "readSums", steps],
      isASAN ? {} : { MOST_MEGABYTES: "2000" },
    ));
  test.each([...MODES, "--without=inference,ropes"])("keeps its characters, %s", flags =>
    compare("pieces.cjs", `${flags} --check`, ["150"]),
  );
  test.skipIf(isASAN)("also where the heap has no pages left", () =>
    compare("brink.cjs", "--without=inference --check", [], {}, "ulimit -d 400000"),
  );
  test("also where a piece changes its width", () => compare("widths.cjs", "--without=inference --check", ["300"]));
  test("also under stress", () =>
    compare("pieces.cjs", "--without=inference --check", ["20"], { BUN_STATIC_STRESS: "5" }));
});

describe.concurrent.skipIf(!hasTier)("a string of the program that crosses again, or in parts,", () => {
  test.each(MODES)("is not copied each time, %s", flags =>
    compare("sums.cjs", flags, [String(length), "rereads", steps]),
  );
});

test.concurrent.skipIf(!hasTier || isASAN)("the engine reads a sum again as fast as a flat string", () =>
  compare("reads.cjs", "--without=inference"),
);

test.concurrent.skipIf(!hasTier)("a call with many long sums can collect between them", () =>
  compare("many-sums.cjs", "--without=inference --check", [], { BUN_STATIC_READS: "1", BUN_STATIC_STRESS: "0" }),
);

test.concurrent.skipIf(!hasTier || isASAN)("with little memory, garbage goes before long sums cross", () =>
  compare("dropped.cjs", "--without=inference", [], { BUN_STATIC_MEMORY_MB: "800" }),
);

describe.concurrent.skipIf(!hasTier)("a flat string of the engine that crosses again", () => {
  // That would read 32 TB.
  const sizes = [String(2 ** 24), "2", "1000000"];
  test.skipIf(isASAN).each(MODES)("is not copied each time, %s", flags => compare("again.cjs", flags, sizes));
  test.skipIf(isASAN)("nor compared", () => compare("again.cjs", "--without=inference", [...sizes, "keep"]));
  test.each(MODES)("keeps its characters, %s", flags =>
    compare("again.cjs", `${flags} --check`, ["40000", "1000", "20", "keep"]),
  );
  test.each([{ BUN_STATIC_STRESS: "5" }, { BUN_STATIC_INSPECT: "1" }])("also with %j", variables =>
    compare("again.cjs", "--without=inference --check", ["40000", "60", "20", "keep"], variables),
  );
  test.each(["4x100", "5x100"])("also where cells move, with the seed %s", seed =>
    compare("jobs.cjs", "--without=inference --check", [], { BUN_STATIC_STRESS: seed }),
  );
  test.skipIf(isASAN).each(["dropped", "slices", "turns"])("is not kept in vain, %s", kind =>
    compare("in-vain.cjs", "--without=parts", [kind], { MOST_GROWTH: "40" }),
  );
});

describe.concurrent.skipIf(!hasTier)("a long key", () => {
  const sizes = isASAN ? [String(length), "8000"] : [String(2 ** 24), "400000"];
  test.each(["argument", "kept"])("is not read each time that it comes from the engine, %s", kind =>
    compare("keys.cjs", "--without=inference", [kind, ...sizes]),
  );
  test.each(["get", "look"])("nor each time that it goes there, %s", kind =>
    compare("keys.cjs", "--without=inference", [kind, ...sizes]),
  );
  test("shares its characters with its slices", () => compare("keys.cjs", "--without=inference", ["slices", ...sizes]));
  test.each(MODES)("keeps its characters, %s", flags => compare("many-keys.cjs", `${flags} --check`, ["1", "40"]));
  test("also under stress", () =>
    compare("many-keys.cjs", "--without=inference --check", ["1", "10"], { BUN_STATIC_STRESS: "5" }));
});
