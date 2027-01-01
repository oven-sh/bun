// With threads, an access that may be shared goes through other stubs and operations, and few stored programs have one. These are built
// so that every access is. Most were picked for calling operations that the others do not (BUN_JSC_aotCountsPath), the rest for their loops.
// Any other program can be tried the same way: bun test/aot/run-parallel.ts --under=--aot-testing=Threads <program>
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./supported";

const programs = [
  "accessors/spreads-of-literals-with-accessors.js",
  "accessors/super-over-namespaces/main.mjs",
  "apply-reads-its-list-whatever-the-callee-is/where-the-call-stands.mjs",
  "arrays/elements-key-another-kind-arrives-type.ts",
  "arrays/lists-of-given-lengths.cjs",
  "async/bodies-entered-behind-new-promises.mjs",
  "async/chains-of-reactions.mjs",
  "async/guarded-calls-await-in-arms.ts",
  "async/handlers-that-return-fulfilled-promises.mjs",
  "babels-loops/variables-declared-again.cjs",
  "builtins/lengths-of-string-objects.cjs",
  "builtins/native-results-of-every-kind.mjs",
  "calls/native-builtins-called-tail-position.js",
  "closures/captured-positions.ts",
  "closures/captures-narrowed-by-branches.mjs",
  "collections/lookups-and-iterations-of-what-is-said-to-be-a-table.ts",
  "collections/loops-over-changing-tables.js",
  "collections/loops-over-changing-typed-tables.ts",
  "commonjs/exports-object-keys-and-descriptors/main.cjs",
  "constructor-functions/what-this-is-behind-a-test-of-new-target.js",
  "creating-stores/many-extra-keys.cjs",
  "errors/frames-reflect-construct-written-last.mjs",
  "errors/stack-positions-logical-operators.js",
  "external-data/sql-rows-whatever-holds-the-query-function.ts",
  "function-source-signature-formatting/heads-made-by-a-generator-evaluated-again-0.mjs",
  "generators/abandoned-generators-delegate-later.mjs",
  "generators/frames-of-several-sizes-by-turns.mjs",
  "generators/loops-over-escaped-generator-methods.mjs",
  "host-classes/class-stands-host-constructor-answers.js",
  "includes-of-a-list/a-whole-number-is-searched-in-a-list-of-values.mjs",
  "iterators/helpers-step-iterators-in-loops.js",
  "larger-programs/selectors.cjs",
  "larger-programs/six-small-parts-in-one-file.cjs",
  "larger-programs/state-charts.ts",
  "larger-programs/symbolic.ts",
  "library-modules/keys-responses-sockets-emitters-lives.js",
  "library-modules/stream-proxy-traps.js",
  "lists/characters-told-by-methods.js",
  "lists/filled-from-sources/push-self.cjs",
  "lists/lists-grown-to-loop-bounds.cjs",
  "lists/views-under-elements.cjs",
  "locale-compare/pairs-of-strings.ts",
  "loops/equality-bounds-of-any-kind.js",
  "loops/numbers-read-in-front-where-a-turn-would-read-otherwise-or-not-at-all-declared.ts",
  "loops/rows-read-beside-a-row-that-grows.cjs",
  "matches-taken-apart/matches-of-expected-strings.ts",
  "modules/constants-that-hold-a-required-es-module/main.cjs",
  "modules/names-behind-shown-barrels.cjs",
  "modules/require-and-resolve/main.js",
  "names-met-first-as-texts/an-atom-first-made-from-a-two-byte-string.mjs",
  "names-met-first-as-texts/every-question-under-a-key-from-outside.mjs",
  "numbers/tests-as-numbers.cjs",
  "numbers/whole-results-of-fractions.mjs",
  "objects-created-below-an-object/makers-below-a-written-null-at-the-top-of-a-file-answer-as-plain-objects.js",
  "objects-that-do-not-escape/handlers-behind-loops.mjs",
  "objects/casks-whose-marks-have-two-names.cjs",
  "objects/keys-that-are-objects.ts",
  "objects/objects-built-by-keys-in-loops.js",
  "pieces-of-wide-texts/two-units-of-pieces.mjs",
  "proxies/elements-read-through-proxies.cjs",
  "proxies/keys-listed-through-proxies.cjs",
  "proxies/reflect-set-through-proxies.cjs",
  "regexp/a-foreseen-pattern-takes-the-text-that-lies-in-the-executable-and-shows-what-plain-shows.js",
  "regexp/deeds-that-leave-the-structure-of-a-pattern-alone-and-deeds-by-other-roads.js",
  "replaced-methods/methods-replaced-in-loops.mjs",
  "returned-iterators/stepped-in-place.mjs",
  "spreads-of-iterators-of-maps-and-sets/kinds-of-iterators.ts",
  "string-builtins/wide-pieces-in-builders.ts",
  "string-switches/substrings.ts",
  "strings/searches-in-arms.ts",
  "strings/searches-of-split-words.cjs",
  "strings/strings-and-equalities-of-any-values.mjs",
  "the-bodies-of-slow-versions/drawn-written-straight-0071.ts",
  "typed-arrays/what-is-no-number-goes-into-views-of-every-make.cjs",
  "unexpected-values/callback-expects-text-called-by-builtins.js",
  "untyped-loops/characters-added-to-strings.mjs",
  "untyped-loops/objects-in-loops-that-count-down.mjs",
  "untyped-loops/strings-stepped-as-keys.mjs",
  "views/elements-under-unknown-keys.ts",
];

// The second alone does nothing to a program without threads.
const flags = "--aot-testing=Threads --aot-testing=ShareEverything";

async function expectToPass(root: string, names: string[]) {
  const files = names.map(name => join(root, name));
  await using proc = Bun.spawn({
    // --under would also make the ordinary build, which CI has made already.
    cmd: [bunExe(), join(import.meta.dir, "run-parallel.ts"), `--root=${root}`, `--more-flags=${flags}`, ...files],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const lines = Bun.JSONL.parse(stdout) as { state: string }[];
  const verdicts = lines.filter(({ state }) => state !== "compiling");
  expect(verdicts.filter(({ state }) => state !== "pass")).toEqual([]);
  expect(verdicts.length, stderr).toBe(files.length);
}

test("the flags give a program threads", async () => {
  using dir = tempDir("everything-shared", {
    "tsconfig.json": "{}",
    "asks.js": `console.log(typeof Thread);\n/* Output:\nfunction\n*/\n`,
  });
  await expectToPass(String(dir), ["asks.js"]);
});

test("stored programs print the same with everything shared", async () => {
  await expectToPass(join(import.meta.dir, "parallel"), programs);
}, 170_000);
