const { test, expect } = require("bun:test");
const { SourceMap } = require("node:module");
const { bunEnv, bunExe, tempDir } = require("harness");

test("SourceMap class exists", () => {
  expect(SourceMap).toBeDefined();
  expect(typeof SourceMap).toBe("function");
  expect(SourceMap.name).toBe("SourceMap");
});

test("SourceMap constructor requires payload", () => {
  expect(() => {
    new SourceMap();
  }).toThrowErrorMatchingInlineSnapshot(`"The "payload" argument must be of type object. Received undefined"`);
});

test("SourceMap payload must be an object", () => {
  expect(() => {
    new SourceMap("not an object");
  }).toThrowErrorMatchingInlineSnapshot(
    `"The "payload" argument must be of type object. Received type string ('not an object')"`,
  );
});

test("SourceMap instance has expected methods", () => {
  const sourceMap = new SourceMap({
    version: 3,
    sources: ["test.js"],
    mappings: "AAAA",
  });

  expect(typeof sourceMap.findOrigin).toBe("function");
  expect(typeof sourceMap.findEntry).toBe("function");
  expect(sourceMap.findOrigin.length).toBe(2);
  expect(sourceMap.findEntry.length).toBe(2);
});

test("SourceMap payload getter", () => {
  const payload = {
    version: 3,
    sources: ["test.js"],
    mappings: "AAAA",
  };
  const sourceMap = new SourceMap(payload);

  expect(sourceMap.payload).toEqual(payload);
  expect(sourceMap.payload).not.toBe(payload);
  expect(sourceMap.payload.sources).not.toBe(payload.sources);
});

test("SourceMap lineLengths getter", () => {
  const payload = {
    version: 3,
    sources: ["test.js"],
    mappings: "AAAA",
  };
  const lineLengths = [10, 20, 30];
  const sourceMap = new SourceMap(payload, { lineLengths });

  expect(sourceMap.lineLengths).toEqual(lineLengths);
  expect(sourceMap.lineLengths).not.toBe(lineLengths);
});

test("SourceMap lineLengths undefined when not provided", () => {
  const sourceMap = new SourceMap({
    version: 3,
    sources: ["test.js"],
    mappings: "AAAA",
  });

  expect(sourceMap.lineLengths).toBeUndefined();
});
test("SourceMap findEntry returns mapping data", () => {
  const sourceMap = new SourceMap({
    version: 3,
    sources: ["test.js"],
    mappings: "AAAA",
  });
  const result = sourceMap.findEntry(0, 0);

  expect(result).toMatchInlineSnapshot(`
    {
      "generatedColumn": 0,
      "generatedLine": 0,
      "name": undefined,
      "originalColumn": 0,
      "originalLine": 0,
      "originalSource": "test.js",
    }
  `);
});

test("SourceMap findOrigin returns origin data", () => {
  const sourceMap = new SourceMap({
    version: 3,
    sources: ["test.js"],
    mappings: "AAAA",
  });
  const result = sourceMap.findOrigin(1, 1);

  expect(result).toMatchInlineSnapshot(`
    {
      "columnNumber": 1,
      "fileName": "test.js",
      "lineNumber": 1,
      "name": undefined,
    }
  `);
});

test("SourceMap with names returns name property correctly", () => {
  const sourceMap = new SourceMap({
    version: 3,
    sources: ["test.js"],
    names: ["myFunction", "myVariable"],
    mappings: "AAAAA,CAACC", // Both segments reference names
  });

  const result = sourceMap.findEntry(0, 0);
  const resultWithName = sourceMap.findEntry(0, 6);
  expect(result).toMatchInlineSnapshot(`
    {
      "generatedColumn": 0,
      "generatedLine": 0,
      "name": "myFunction",
      "originalColumn": 0,
      "originalLine": 0,
      "originalSource": "test.js",
    }
  `);
  expect(resultWithName).toMatchInlineSnapshot(`
    {
      "generatedColumn": 1,
      "generatedLine": 0,
      "name": "myVariable",
      "originalColumn": 1,
      "originalLine": 0,
      "originalSource": "test.js",
    }
  `);
});

test("SourceMap without names has undefined name property", () => {
  const sourceMap = new SourceMap({
    version: 3,
    sources: ["test.js"],
    mappings: "AAAA",
  });

  const result = sourceMap.findEntry(0, 0);
  expect(result).toMatchInlineSnapshot(`
    {
      "generatedColumn": 0,
      "generatedLine": 0,
      "name": undefined,
      "originalColumn": 0,
      "originalLine": 0,
      "originalSource": "test.js",
    }
  `);
});

test("SourceMap with invalid name index has undefined name property", () => {
  const sourceMap = new SourceMap({
    version: 3,
    sources: ["test.js"],
    mappings: "AAAAA,CAACC", // Both segments reference names
  });

  const result = sourceMap.findEntry(0, 0);
  expect(result).toMatchInlineSnapshot(`
    {
      "generatedColumn": 0,
      "generatedLine": 0,
      "name": undefined,
      "originalColumn": 0,
      "originalLine": 0,
      "originalSource": "test.js",
    }
  `);
});

test("SourceMap handles mappings with truncated VLQ segments without crashing", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { SourceMap } = require("node:module");
const truncated = [
  // 'g' decodes to a base64 value with the VLQ continuation bit set, so the
  // decoder expects more bytes than the 1-byte input provides.
  { version: 3, sources: [], mappings: "g" },
  // Both leading VLQ fields are consumed before the segment is complete, so
  // the next field is decoded from an empty remainder.
  { version: 3, sources: ["x.js"], mappings: "AA" },
];
for (const payload of truncated) {
  try {
    new SourceMap(payload);
  } catch (err) {
    // A clean SyntaxError for a malformed mapping is acceptable.
    if (!(err instanceof SyntaxError)) throw err;
  }
}
// A well-formed mapping still parses.
const ok = new SourceMap({ version: 3, sources: ["test.js"], mappings: "AAAA" });
console.log(ok.findEntry(0, 0).originalSource);
console.log("done");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("test.js\ndone\n");
  expect(exitCode).toBe(0);
});

test("error.stack of // @bun code with a truncated VLQ in sourceMappingURL warns and degrades gracefully", async () => {
  // 'g' is a single base64 byte with the VLQ continuation bit set, so the
  // mappings string ends mid-value. The generated-column field is truncated,
  // so the decoder makes no progress and parsing fails. Bun must reject the
  // map with a "Could not decode sourcemap" warning instead of silently
  // accepting a bogus `value: 0` mapping, and reading error.stack must still
  // print the unmapped location instead of aborting.
  const map = Buffer.from(
    JSON.stringify({ version: 3, sources: ["a.ts"], sourcesContent: ["x"], names: [], mappings: "g" }),
  ).toString("base64");
  using dir = tempDir("sourcemap-truncated-vlq", {
    "entry.js": `// @bun\nthrow new Error("boom");\n//# sourceMappingURL=data:application/json;base64,${map}\n`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "entry.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // The truncated mapping is rejected with a warning rather than silently
  // decoded as 0 (which left no trace that the map was corrupt).
  expect(stderr).toContain("Could not decode sourcemap");
  expect(stderr).toContain("error: boom");
  expect(stderr).toContain("entry.js:2:");
  expect(stdout).toBe("");
  expect(exitCode).toBe(1);
});

test("SourceMap sorts many mappings whose generated columns run backwards", async () => {
  const count = 80_000;
  // In a child process, which a timeout can end.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { SourceMap } = require("module");
const { count } = JSON.parse(process.argv[1]);
// The first mapping is at column 2 ** 20, and each of the others one to the left of the one before.
const mappings = "ggggCAAA" + Buffer.alloc(5 * (count - 1), ",DAAC").toString();
const map = new SourceMap({ version: 3, sources: ["a.js"], names: [], mappings });
const originalColumns = [0, 1, count - 1].map(i => map.findEntry(0, 2 ** 20 - i).originalColumn);
console.log(JSON.stringify(originalColumns));`,
      JSON.stringify({ count }),
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual([0, 1, count - 1]);
  expect(exitCode).toBe(0);
});

test("SourceMap does not walk a list that is not an array without end", () => {
  const stoppingRunaway = object =>
    Object.defineProperty(object, 1000, {
      get() {
        throw new Error("read index 1000");
      },
    });
  const lookUp = lists => {
    const entry = new SourceMap({ sources: ["a.js"], names: ["x"], mappings: "AAAAA", ...lists }).findEntry(0, 0);
    return [entry.originalSource, entry.name];
  };
  for (const list of [{}, { length: 2 ** 32 - 1 }, { length: "many" }, { length: -1 }].map(stoppingRunaway)) {
    expect(lookUp({ sources: list })).toEqual([undefined, "x"]);
    expect(lookUp({ names: list })).toEqual(["a.js", undefined]);
  }
  expect(lookUp({ sections: {} })).toEqual([undefined, undefined]);
  expect(lookUp({ sources: 1n })).toEqual([undefined, "x"]);
  expect(lookUp({ sources: { 0: "b.js", length: 1 } })).toEqual(["b.js", "x"]);
  expect(lookUp({ sources: [undefined, "b.js"], mappings: "ACAAA" })).toEqual(["b.js", "x"]);
});

test("SourceMap reads every base64 digit, and any other character as a zero", () => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const line = vlq => new SourceMap({ sources: ["a.js"], mappings: `AA${vlq}A;` }).findEntry(0, 0).originalLine;
  // "g" is a zero that continues, so the digit behind it counts 16 times.
  const lines = Array.from(alphabet, (digit, i) => line(`g${digit}${i < 32 ? "" : "B"}`));
  expect(lines).toEqual(Array.from(alphabet, (_, i) => i * 16));
  expect(Array.from("*-.:=@[_`{", other => line(`i${other}`))).toEqual(Array(10).fill(1));
});

test.each([
  ["a Latin-1 character", "AA\u00e9C"],
  ["a character whose low byte is a digit", "AA\u0143C"],
  ["a character whose low byte is a separator", "A\u4e2c\u4e3bC"],
  ["a lone surrogate", "AA\ud83dC"],
  ["a surrogate pair", "A\u{1f600}C"],
])("SourceMap reads %s as one zero for each code unit", (_, segment) => {
  const map = new SourceMap({ sources: ["a.js"], mappings: `${segment},CACA;` });
  expect([map.findEntry(0, 0), map.findEntry(0, 1)]).toEqual([
    { generatedLine: 0, generatedColumn: 0, originalSource: "a.js", originalLine: 0, originalColumn: 1 },
    { generatedLine: 0, generatedColumn: 1, originalSource: "a.js", originalLine: 1, originalColumn: 1 },
  ]);
});

test.each([
  ["in order", "AAAA,EACA,EACA;", [0, 1, 2]],
  ["out of order at the start", "EAAA,FACA,IACA;", [1, 0, 2]],
  ["out of order at the end", "AAAA,IACA,FACA;", [0, 2, 1]],
  ["at the same column", "AAAA,EACA,AACA;", [0, 2, 2]],
])("SourceMap finds segments that are %s", (_, mappings, lines) => {
  const map = new SourceMap({ sources: ["a.js"], mappings });
  expect([0, 2, 4].map(column => map.findEntry(0, column).originalLine)).toEqual(lines);
});

test("SourceMap reads a long run of the shortest segments", () => {
  const map = new SourceMap({ sources: [], mappings: Buffer.alloc(2000, "C,").toString() + "C;" });
  expect([1, 128, 129, 5000].map(column => map.findEntry(0, column).generatedColumn)).toEqual([1, 128, 129, 1001]);
});
