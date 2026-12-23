import { afterEach, beforeEach, describe, expect, onTestFinished, test } from "bun:test";
import { describe as vitestDescribe, test as vitestTest } from "vitest";

// Read before any scope exists: the modifier still applies where the function is called.
const serialDescribe = describe.serial;

// Registers tests that call `run`, then reports whether they were concurrent and how many times `run` ran.
// The tests are "concurrent" when one `run` starts before another one has ended.
function probe(
  name: string,
  register: (run: () => Promise<void>) => void,
  report: (concurrent: boolean, runs: number) => void,
) {
  let runs = 0;
  let running = 0;
  let overlapped = false;
  register(async () => {
    runs++;
    if (++running > 1) overlapped = true;
    // One turn of the event loop. The other tests of a concurrent group have started by then.
    await new Promise(resolve => setImmediate(resolve));
    running--;
  });
  // Serial, so that it also ends the concurrent group of the tests before it.
  test.serial(`result: ${name}`, () => report(overlapped, runs));
}

// Prints one line for each scenario: serial or concurrent | how many times `run` ran | the scenario.
function scenario(name: string, register: (run: () => Promise<void>) => void) {
  probe(name, register, (concurrent, runs) => {
    console.log(`${concurrent ? "concurrent" : "serial    "} | ${runs} runs | ${name}`);
  });
}

// These follow the default of the file.
scenario("test", run => {
  test("a", run);
  test("b", run);
});
scenario("describe > test", run => {
  describe("group", () => {
    test("a", run);
    test("b", run);
  });
});

// These are serial, whatever the default of the file is.
scenario("describe.serial > test", run => {
  describe.serial("group", () => {
    test("a", run);
    test("b", run);
  });
});
scenario("describe.serial > test.each", run => {
  describe.serial("group", () => {
    test.each(["a", "b"])("%s", () => run());
  });
});
scenario("describe.serial.each > test", run => {
  describe.serial.each(["group"])("%s", () => {
    test("a", run);
    test("b", run);
  });
});
scenario("describe.serial > describe > test", run => {
  describe.serial("group", () => {
    describe("inner", () => {
      test("a", run);
      test("b", run);
    });
  });
});
scenario("describe.concurrent > describe.serial > test", run => {
  describe.concurrent("group", () => {
    describe.serial("inner", () => {
      test("a", run);
      test("b", run);
    });
  });
});
scenario("describe.serial > describe.concurrent > describe.serial > test", run => {
  describe.serial("group", () => {
    describe.concurrent("middle", () => {
      describe.serial("inner", () => {
        test("a", run);
        test("b", run);
      });
    });
  });
});
scenario("describe.serial > beforeEach, test, afterEach", run => {
  describe.serial("group", () => {
    beforeEach(run);
    afterEach(run);
    test("a", run);
    test("b", run);
  });
});
scenario("test, describe.serial > test, test", run => {
  test("before", run);
  describe.serial("group", () => {
    test("a", run);
  });
  test("after", run);
});
scenario("describe.concurrent > test.serial", run => {
  describe.concurrent("group", () => {
    test.serial("a", run);
    test.serial("b", run);
  });
});
scenario("describe.sequential > test", run => {
  describe.sequential("group", () => {
    test("a", run);
    test("b", run);
  });
});
scenario("describe.sequential > test, from vitest", run => {
  vitestDescribe.sequential("group", () => {
    vitestTest("a", run);
    vitestTest("b", run);
  });
});
scenario("describe(name, { sequential: true }) > test, from vitest", run => {
  vitestDescribe("group", { sequential: true }, () => {
    vitestTest("a", run);
    vitestTest("b", run);
  });
});
scenario("describe(name, { concurrent: false }) > test, from vitest", run => {
  vitestDescribe("group", { concurrent: false }, () => {
    vitestTest("a", run);
    vitestTest("b", run);
  });
});
scenario("const serial = describe.serial; serial > test", run => {
  serialDescribe("group", () => {
    test("a", run);
    test("b", run);
  });
});

// These are concurrent, whatever the default of the file is.
scenario("describe.serial > test.concurrent", run => {
  describe.serial("group", () => {
    test.concurrent("a", run);
    test.concurrent("b", run);
  });
});
scenario("describe.serial > describe.concurrent > test", run => {
  describe.serial("group", () => {
    describe.concurrent("inner", () => {
      test("a", run);
      test("b", run);
    });
  });
});
scenario("describe.concurrent > describe > test", run => {
  describe.concurrent("group", () => {
    describe("inner", () => {
      test("a", run);
      test("b", run);
    });
  });
});

// After the groups above, this one still follows the default of the file.
scenario("describe > describe > test", run => {
  describe("group", () => {
    describe("inner", () => {
      test("a", run);
      test("b", run);
    });
  });
});

// Every modifier on a test, below every modifier on a group. A group with no modifier, a serial one and a
// concurrent one are each around all of that too.
// The nearest modifier that says serial or concurrent decides. With none, the default of the file does.
type Fn = () => unknown;
type Modifier = {
  name: string;
  concurrent: boolean | undefined;
  describe: (name: string, fn: Fn) => void;
  test: (name: string, fn: Fn) => void;
};
const withIf = <T>(fn: T) => fn as T & Record<"serialIf" | "concurrentIf", (condition: boolean) => T>;
const modifiers: Modifier[] = [
  { name: "", concurrent: undefined, describe, test },
  { name: ".serial", concurrent: false, describe: describe.serial, test: test.serial },
  { name: ".sequential", concurrent: false, describe: describe.sequential, test: test.sequential },
  { name: ".concurrent", concurrent: true, describe: describe.concurrent, test: test.concurrent },
  ...[true, false].flatMap((condition): Modifier[] => [
    {
      name: `.serialIf(${condition})`,
      concurrent: condition ? false : undefined,
      describe: withIf(describe).serialIf(condition),
      test: withIf(test).serialIf(condition),
    },
    {
      name: `.concurrentIf(${condition})`,
      concurrent: condition ? true : undefined,
      describe: withIf(describe).concurrentIf(condition),
      test: withIf(test).concurrentIf(condition),
    },
  ]),
  ...[true, false].flatMap((value): Modifier[] => [
    {
      name: `{ concurrent: ${value} }`,
      concurrent: value,
      describe: (name, fn) => vitestDescribe(name, { concurrent: value }, fn),
      test: (name, fn) => vitestTest(name, { concurrent: value }, fn),
    },
    {
      name: `{ sequential: ${value} }`,
      concurrent: value ? false : undefined,
      describe: (name, fn) => vitestDescribe(name, { sequential: value }, fn),
      test: (name, fn) => vitestTest(name, { sequential: value }, fn),
    },
  ]),
];
let defaultIsConcurrent: boolean;
probe(
  "the default of the file",
  run => {
    test("a", run);
    test("b", run);
  },
  concurrent => {
    defaultIsConcurrent = concurrent;
  },
);
const outers = modifiers.filter(m => ["", ".serial", ".concurrent"].includes(m.name));
const chains = modifiers.flatMap(inner => [[inner], ...outers.map(outer => [outer, inner])]);
const mismatches: string[] = [];
for (const groups of chains) {
  for (const leaf of modifiers) {
    const name = [...groups.map(m => `describe${m.name}`), `test${leaf.name}`].join(" > ");
    probe(
      name,
      run => {
        const register = groups.reduceRight(
          (body, m) => () => m.describe("group", body),
          () => {
            leaf.test("a", run);
            leaf.test("b", run);
          },
        );
        register();
      },
      (concurrent, runs) => {
        const expected = [...groups, leaf].findLast(m => m.concurrent !== undefined)?.concurrent ?? defaultIsConcurrent;
        if (concurrent !== expected || runs !== 2) mismatches.push(`${name}: concurrent=${concurrent}, ${runs} runs`);
      },
    );
  }
}
test.serial("result: every modifier", () => {
  console.log(`${chains.length * modifiers.length} modifier chains | ${mismatches.length} mismatches`);
  for (const mismatch of mismatches) console.log(mismatch);
});

// `task.concurrent` of a Vitest test is `true` for a concurrent test and unset for a serial one.
vitestDescribe.sequential("task.concurrent", () => {
  vitestTest("in describe.sequential", ({ task }) => {
    console.log(`task.concurrent | ${task.concurrent} | describe.sequential > test`);
  });
});
vitestTest("task.concurrent with no modifier", ({ task }) => {
  console.log(`task.concurrent | ${task.concurrent} | test`);
});

// Each of these calls throws in a test that shares its group with another test.
describe.serial("calls that need a test to run alone", () => {
  test.each(["a", "b"])("%s", async name => {
    expect.assertions(2);
    onTestFinished(() => console.log(`onTestFinished ${name}`));
    await new Promise(resolve => setImmediate(resolve));
    expect(name).toBeString();
    expect(typeof name).toMatchInlineSnapshot(`"string"`);
  });
});
