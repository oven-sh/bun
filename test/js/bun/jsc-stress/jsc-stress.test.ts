import { describe, expect, test } from "bun:test";
import fs from "fs";
import { bunEnv, bunExe, isDebug } from "harness";
import path from "path";

const fixturesDir = path.join(import.meta.dir, "fixtures");
const wasmFixturesDir = path.join(fixturesDir, "wasm");

/**
 * Parse JSC option flags from //@ directives at the top of a test file.
 * Converts --flag=value to BUN_JSC_flag=value environment variables.
 *
 * Supported directives:
 *   //@ runDefault("--flag=value", ...)
 *   //@ runFTLNoCJIT("--flag=value", ...)
 *   //@ runDefaultWasm("--flag=value", ...)
 */
function parseJSCFlags(filePath: string): Record<string, string> {
  const content = fs.readFileSync(filePath, "utf-8");
  const env: Record<string, string> = {};

  // Behind `// @bun` a file is not transpiled, and Bun reads its bytes as Latin-1: a literal with a character above
  // U+007F would be another string there. Such a fixture has no pragma, or writes the character as an escape.
  if (content.startsWith("// @bun") && /[^\x00-\x7f]/.test(content)) {
    throw new Error(
      `${path.basename(filePath)} is behind "// @bun" and has a character above U+007F, which Bun would read as Latin-1`,
    );
  }

  for (const line of content.split("\n")) {
    if (line === "// @bun" || line.trim() === "") continue;
    if (!line.startsWith("//@")) break;

    const match = line.match(/^\/\/@ (runDefault|runFTLNoCJIT|runDefaultWasm|requireOptions)\((.*)\)/);
    const noJIT = /^\/\/@ runNoJIT\b/.test(line);
    if (!match && !noJIT) continue;

    if (noJIT) {
      env["BUN_JSC_useJIT"] = "false";
      continue;
    }
    const [, mode, argsStr] = match!;

    // runFTLNoCJIT implies these flags (from WebKit's run-jsc-stress-tests)
    if (mode === "runFTLNoCJIT") {
      env["BUN_JSC_useFTLJIT"] = "true";
      env["BUN_JSC_useConcurrentJIT"] = "false";
    }

    // Parse explicit flags: "--key=value"
    const flagPattern = /"--(\w+)=([^"]+)"/g;
    let flagMatch;
    while ((flagMatch = flagPattern.exec(argsStr)) !== null) {
      env[`BUN_JSC_${flagMatch[1]}`] = flagMatch[2];
    }
  }

  return env;
}

// Tests from JavaScriptCore's own suite (vendor/WebKit/JSTests/stress). The fork's CI runs that suite on Linux with
// glibc only. Here each file runs once on every lane of Bun: macOS, Windows, musl, and the builds with ASAN.
const jsFixtures = [
  // FTL - Math intrinsics
  "ftl-arithsin.js",
  "ftl-arithcos.js",
  "ftl-arithsqrt.js",
  "ftl-arithtan.js",
  // FTL - String ops
  "ftl-string-equality.js",
  "ftl-string-strict-equality.js",
  "ftl-string-ident-equality.js",
  "ftl-library-substring.js",
  // FTL - RegExp
  "ftl-regexp-exec.js",
  "ftl-regexp-test.js",
  // Yarr JIT
  "regexp-unicode-surrogate-mask.js",
  // FTL - Arguments
  "ftl-getmyargumentslength.js",
  "ftl-getmyargumentslength-inline.js",
  "ftl-get-my-argument-by-val.js",
  "ftl-get-my-argument-by-val-inlined.js",
  "ftl-get-my-argument-by-val-inlined-and-not-inlined.js",
  // FTL - Exceptions
  "ftl-call-exception.js",
  "ftl-call-exception-no-catch.js",
  "ftl-call-varargs-exception.js",
  "ftl-try-catch-arith-sub-exception.js",
  "ftl-try-catch-getter-throw.js",
  "ftl-try-catch-setter-throw.js",
  "ftl-try-catch-patchpoint-with-volatile-registers.js",
  "ftl-try-catch-varargs-call-throws.js",
  "ftl-try-catch-getter-throw-interesting-value-recovery.js",
  "ftl-get-by-id-getter-exception.js",
  "ftl-get-by-id-slow-exception.js",
  "ftl-put-by-id-setter-exception.js",
  "ftl-put-by-id-slow-exception.js",
  "ftl-operation-exception.js",
  "ftl-shr-exception.js",
  "ftl-sub-exception.js",
  "ftl-xor-exception.js",
  "ftl-try-catch-ic-stub-discarded-during-call.js",
  // FTL - Property access
  "ftl-reallocatepropertystorage.js",
  "ftl-checkin.js",
  "ftl-checkin-variable.js",
  // FTL - OSR / Numeric / Misc
  "ftl-force-osr-exit.js",
  "ftl-negate-zero.js",
  "ftl-has-a-bad-time.js",
  "ftl-materialize-new-array-buffer.js",
  "ftl-tail-call.js",
  "ftl-library-inlining-random.js",
  "ftl-library-inlining-loops.js",
  "ftl-new-negative-array-size.js",
  "ftl-in-overflow.js",
  "ftl-repatching-ic-stub-call-and-return.js",
  "ftl-global-cse-overrides-has-instance-cross-realm.js",
  "arith-mod-power-of-two-negative-zero-from-numerator.js",
  "b3-floating-point-diamond-to-select.js",
  // DFG
  "dfg-ssa-swap.js",
  "dfg-to-primitive-pass-symbol.js",
  "dfg-strength-reduction-on-mod-should-handle-INT_MIN.js",
  "dfg-put-by-val-direct-with-edge-numbers.js",
  "dfg-create-arguments-inline-alloc.js",
  "dfg-internal-function-call.js",
  "dfg-internal-function-construct.js",
  "dfg-rare-data.js",
  "dfg-ai-fold-bigint.js",
  "dfg-node-convert-to-constant-must-clear-varargs-flags.js",
  "dfg-try-catch-wrong-value-recovery-on-ic-miss.js",
  "dfg-exception-try-catch-in-constructor-with-inlined-throw.js",
  "dfg-call-class-constructor.js",
  "dfg-osr-entry-should-not-use-callframe-argument.js",
  "dfg-get-by-val-constant-symbol-key.js",
  "integer-range-optimization-constant-index-bounds.js",
  "phi-of-double-and-int32-used-only-by-bit-ops.js",
  "dfg-constant-string-to-case.js",
  "dfg-division-with-double-result-observed-only-in-llint.js",
  "dfg-double-property-box-and-unbox.js",
  "dfg-double-store-with-and-without-nan-purification.js",
  "dfg-thread-safe-string-atom-optimizations.js",
  "arithmetic-with-operands-predicted-int32-or-other.js",
  "array-sort-inline-comparator-uses-int32-as-double.js",
  "object-keys-fold-drops-object-check.js",
  "reflect-own-keys-fold-drops-object-check.js",
  "type-check-hoisting-array-check-contravened-by-other-callee.js",
  "to-number-string-jit-contexts.js",
  "to-number-string-jit-gc.js",
  "string-char-code-at-non-string-this.js",
  "string-char-code-at-substring-rope.js",
  "string-equality-atom-constant.js",
  // Comparison
  "loose-equality-boolean-fast-path.js",
  "loose-equality-boolean-literal.js",
  "relational-compare-to-primitive-order.js",
  "relational-compare-to-primitive-strings.js",
  // Keyed access
  "get-by-val-megamorphic-string-base.js",
  "array-profile-hole-store-that-converts-indexing-type.js",
  "put-by-val-nullish-base-before-to-property-key.js",
  "array-access-with-int32-or-null-index.js",
  "put-by-val-append-beyond-vector-length-sane-chain.js",
  "put-by-val-direct-typed-array-out-of-bounds.js",
  "handler-ic-indexed-string-load-and-in.js",
  // Property access: inline caches
  "data-ic-encoded-property-offset.js",
  "put-by-id-replace-once-keeps-property-constant.js",
  // for-in
  "for-in-own-structure-mode-at-site-with-all-modes.js",
  "for-in-own-structure-mode-at-site-with-multiple-modes.js",
  "for-in-own-structure-mode-at-site-with-multiple-modes-structure-change.js",
  "for-in-enumerator-by-val-dictionary-grows-under-same-structure-id.js",
  "strength-reduction-has-own-property-keeps-object-check.js",
  // Strings of one character
  "string-from-char-code-non-latin1-single-character-cache.js",
  "array-indexof-cow-atom-strings-non-latin1-single-character.js",
  // Bytecode
  "bytecode-basic-block-successors.js",
  "bytecode-basic-block-successors-many-blocks.js",
  "verify-scope-register-depth-try-break-continue.js",
  "read-modify-assignment-result-into-base-local.js",
  "read-modify-property-result-assigned-to-base.js",
  "array-literal-elision-before-empty-spread.js",
  "private-in-expression-info.js",
  "direct-eval-cache-tagged-template-per-evaluation.js",
  // LLInt
  "llint-bitwise-operations-with-doubles.js",
  // Baseline
  "baseline-reuse-result-register-across-bytecodes.js",
  "baseline-reuse-result-register-scope-and-conversions.js",
  "baseline-jit-bitop-double-operands.js",
  "array-push-thunk.js",
  "array-pop-thunk.js",
  // Calls without a receiver: what the callee gets as `this`
  "closure-variable-call-receiver.js",
  "bare-call-receiver-with-scope.js",
  // Generators: the locals that live across a suspension
  "generator-save-restore-locals-many-locals.js",
  "generator-save-restore-locals-mixed-types.js",
  "generator-save-restore-locals-exceptions.js",
  "generator-save-restore-locals-captured.js",
  "generator-save-restore-locals-varying-live-sets.js",
  "generator-save-restore-locals-tier-up.js",
  "generator-save-restore-locals-tdz.js",
  "generator-save-restore-locals-sparse.js",
  "generator-save-restore-locals-wide-operands.js",
  // Generators: the frame slots of the generator that the locals are saved in
  "generator-frame-slots-double.js",
  "generator-frame-slots-large-frame.js",
  "generator-frame-slots-sinking.js",
  "generator-frame-slots-tier-up.js",
  "generator-frame-slots-zero-and-subclass.js",
  "async-function-throwing-default-parameter-frame-slots.js",
  // Iteration of a Map or Set that never had an entry
  "for-of-map-without-storage-in-generator.js",
  "for-of-set-without-storage-in-generator.js",
  "for-of-map-or-set-without-storage-across-suspensions.js",
  "destructuring-map-or-set-without-storage.js",
  "spread-map-or-set-without-storage.js",
  // Allocation sinking / OSR / LICM
  "varargs-inlined-simple-exit.js",
  "loop-unrolling.js",
  "loop-unrolling-tuple-node-aliasing.js",
  "licm-no-pre-header.js",
  "licm-butterfly-across-arrayify.js",
  "put-stack-sinking-after-folding-inlined-frames.js",
  "constant-folding-narrow-untyped-compare.js",
  // RegExp
  "regexp-greedy-group-in-tail-position.js",
  "regexp-greedy-group-with-minimum-can-match-empty.js",
  "regexp-repeated-group-saves-the-alternative-that-matched.js",
  "regexp-long-source.js",
  "regexp-lookaround-releases-paren-contexts.js",
  "regexp-tail-loop-with-many-alternatives.js",
  "regexp-repeated-group-with-many-alternatives.js",
  "regexp-many-single-character-alternatives.js",
  "regexp-split-atom-subject-without-match.js",
  "regexp-substring-global-atom-cache-shared-result.js",
  "string-replace-leading-or-trailing-spaces-regexp.js",
  "string-split-rope-and-substring-subject.js",
  "regexp-constructor-rope-pattern.js",
  "regexp-test-direct-jit-call.js",
  "regexp-direct-jit-call-edge-cases.js",
  "regexp-direct-jit-call-recompile.js",
  "regexp-direct-jit-call-recompile-constant-filter.js",
  "regexp-direct-jit-call-write-barrier.js",
  "regexp-eol-string-list-astral-u-flag.js",
  "regexp-raredata-replacement.js",
  "regexp-unicode-fixed-width-charclass-backtrack-index-restore.js",
  "regexp-unicode-fixed-width-charclass-backtrack-index-restore-classes.js",
  "regexp-unicode-fixed-width-charclass-backtrack-index-restore-lookbehind.js",
  "string-replace-regexp-function-whole-match.js",
  // Builtins
  "function-prototype-call-not-called-as-a-method.js",
  "array-prototype-flat-trailing-holes-and-empty-arrays.js",
  "big-int-to-string-small.js",
  "typedarray-constructor-iterator-before-length.js",
  "array-includes-string-search.js",
  "array-indexof-object-long-arrays.js",
  "array-join-contiguous-to-array-storage-during-to-string.js",
  "array-prototype-flat-nested-undecided.js",
  "json-stringify-double-array.js",
  "string-split-cache-multiple-separators.js",
  "string-trim-rope-and-substring.js",
  "typed-array-from-int32-and-double-arrays.js",
  "typed-array-set-different-element-types.js",
  "typedarray-set-shared-overlap.js",
  "typedarray-iterator-oob.js",
  "array-iterator-next-typed-array-detached-or-exhausted.js",
  "array-iterator-next-in-loop-entered-by-osr.js",
  // Intl and Temporal
  "intl-temporal-legacy-us-time-zones.js",
  // Promise.allKeyed and Promise.allSettledKeyed
  "promise-all-keyed.js",
  "promise-all-keyed-having-a-bad-time.js",
  "promise-all-keyed-disabled.js",
  "promise-all-settled-keyed.js",
  "promise-all-settled-keyed-having-a-bad-time.js",
  "promise-all-settled-keyed-disabled.js",
  // Garbage collection: what the end of a collection frees, and code that dies or is thrown away
  "array-buffer-dead-buffers-freed-after-gc.js",
  "retained-atomized-string-copies-destroyed-after-gc.js",
  "gc-end-singleton-and-code-block-edges-die-in-eden.js",
  "dead-optimized-caller-direct-call-unlink.js",
  "cpp-to-js-call-jettison-running-callee.js",
  // Tier-up: a large function is optimized once, after its profiles have stopped growing for long enough
  "tier-up-large-dispatch-function-after-coverage-stops-growing.js",
  // Reoptimization: after a watchpoint fires, and after exits at the entry of optimized code
  "recompile-after-watchpoints-fire-one-after-another.js",
  "repeated-entry-exits-accumulate-baseline-time.js",
  // Parser
  "class-field-named-static-or-async-before-close-brace.js",
  "arrow-function-without-parameters-syntax.js",
  "class-static-block-labelled-break.js",
  "object-spread-after-method-modifier-syntax-error.js",
  "syntax-check-lone-identifier-operands.js",
];

const wasmFixtures = [
  // BBQ
  "bbq-fusedif-register-alloc.js",
  "bbq-osr-with-exceptions.js",
  "ipint-bbq-osr-with-try.js",
  "ipint-bbq-osr-with-try2.js",
  "ipint-bbq-osr-with-try3.js",
  "ipint-bbq-osr-with-try4.js",
  "ipint-bbq-osr-with-try5.js",
  "ipint-bbq-osr-check-try-implicit-slot-overlap.js",
  "ipint-bbq-osr-check-try-implicit-slot-overlap2.js",
  "zero-clear-bbq-address.js",
  "tail-call-should-consume-stack-in-bbq.js",
  "bbq-slow-path-spill-slot-must-fit-in-frame.js",
  // OMG
  "omg-recompile-from-two-bbq.js",
  "omg-osr-stack-slot-positioning.js",
  "omg-tail-call-clobber-pinned-registers.js",
  "omg-tail-call-to-function-with-less-arguments.js",
  "omg-tail-call-clobber-scratch-register.js",
  "omg-osr-stack-check-2.js",
  "rotate-left-by-constant.js",
  "select-null-fallback.js",
  "simd-any-true-all-true-branch.js",
  // JSPI
  "jspi-basic.js",
  "jspi-rejection.js",
  "jspi-resuspension.js",
  "jspi-exceptions-from-wasm.js",
  "jspi-exceptions-from-js.js",
  // IPInt
  "entry-gates-out-of-executable-memory.js",
  "loop-block-type-encodings.js",
  "tier-up-execution-cost-estimate.js",
  // Function parser
  "function-parser-dispatch-edges.js",
  // Stack overflow in the prologue of a function
  "prologue-stack-overflow-realm.js",
  // Lazy parsing: with useWasmIPIntLazyParsing a function body is validated when the function is first called. Bun
  // leaves the option off and validates when the module is compiled: the directives of these files turn it on
  "lazy-parsing-invalid-body.js",
  "lazy-parsing-compile-error-not-catchable.js",
  "lazy-parsing-mixed-exception-proposals.js",
  "lazy-parsing-omg-speculative-inlining.js",
  "lazy-parsing-stack-overflow.js",
  "wasm-eager-validate-option.js",
];

const ffiFixturesDir = path.join(fixturesDir, "ffi");
const ffiFixtures = [
  "ffi-align.js",
  "ffi-arena-depth.js",
  "ffi-arity-ladders.js",
  "ffi-arity.js",
  "ffi-buffer-length.js",
  "ffi-callback-throw-unwind.js",
  "ffi-callbacks.js",
  "ffi-callffi-was-compiled.js",
  "ffi-canary.js",
  "ffi-conversion-errors-host.js",
  "ffi-conversion-errors.js",
  "ffi-fuzz-signatures.js",
  "ffi-hooks-and-owner.js",
  "ffi-host-path.js",
  "ffi-jsvalue.js",
  "ffi-no-jit.js",
  "ffi-non-int32-int-args.js",
  "ffi-osr-and-exceptions.js",
  "ffi-pointers-and-buffers.js",
  "ffi-ptr-non-view-cell-arg.js",
  "ffi-ptr-object-arg.js",
  "ffi-signature-errors.js",
  "ffi-strict-buffers.js",
  "ffi-strict-close.js",
  "ffi-strict-embedder-dispatch.js",
  "ffi-strict-strings.js",
  "ffi-strict-values.js",
  "ffi-subword-and-returns.js",
  "ffi-tailcall.js",
  "ffi-threadsafe-callback-burst.js",
  "ffi-threadsafe-callback-throw.js",
  "ffi-threadsafe-callback.js",
  "ffi-tier-differential.js",
  "ffi-typedarray-storage-modes.js",
  "ffi-types-echo.js",
  "ffi-untyped-float-args.js",
  "ffi-untyped-int-stack-args.js",
  "ffi-view-args.js",
];

const preloadPath = path.join(import.meta.dir, "preload.js");

// Under ASAN, JSC disables the wasm fault signal handler (and therefore wasm
// shared memory) unless ASAN is told to let the process handle SIGSEGV. CI's
// release-ASAN binary is named `bun-asan` so `bunEnv` sets this automatically,
// but the debug build (`bun bd` -> `bun-debug`) is also ASAN-instrumented and
// needs it too. Harmless when ASAN isn't active.
const fixtureEnv = {
  ...bunEnv,
  ASAN_OPTIONS: bunEnv.ASAN_OPTIONS ?? "allow_user_segv_handler=1:disable_coredump=0",
};

// These are JIT stress tests; under a debug build they are dramatically
// slower and run concurrently, so give each fixture more headroom there.
// For non-debug builds, leave the timeout undefined so the runner-supplied
// `--timeout` (90s in CI, 5s locally) stays in effect.
const fixtureTimeout = isDebug ? 180_000 : undefined;

describe.concurrent("JSC JIT Stress Tests", () => {
  describe("JS (Baseline/DFG/FTL)", () => {
    for (const fixture of jsFixtures) {
      test(
        fixture,
        async () => {
          const fixturePath = path.join(fixturesDir, fixture);
          const jscEnv = parseJSCFlags(fixturePath);

          await using proc = Bun.spawn({
            cmd: [bunExe(), "--preload", preloadPath, fixturePath],
            env: { ...fixtureEnv, ...jscEnv },
            stdout: "pipe",
            stderr: "pipe",
          });

          const [stdout, stderr, exitCode] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
          ]);

          if (exitCode !== 0) {
            console.log("stdout:", stdout);
            console.log("stderr:", stderr);
          }
          expect(exitCode).toBe(0);
        },
        fixtureTimeout,
      );
    }
  });

  describe("RegExp", () => {
    // Bytecode or a flat program for the interpreter is compiled, and with this option printed, only for a match that the JIT's code gave up on.
    test.each([
      { script: `"aa a".match(/(?:a|[ ]?)*/g)`, result: `["aa a",""]`, interpreted: false },
      { script: `"aa a".match(/(?:a|[ ]?)+/g)`, result: `["aa a",""]`, interpreted: false },
      { script: `"aa a".match(/(?:(a)|[ ]?)+/g)`, result: `["aa a",""]`, interpreted: false },
      { script: `/^(?:a|[ ]?){2,}$/.test("aa a")`, result: `true`, interpreted: false },
      { script: `/(?:a|[ ]?)+/.exec("aa a")`, result: `["aa a"]`, interpreted: false },
      { script: `/(?:(a)|[ ]?)+/.exec("aa a")`, result: `["aa a","a"]`, interpreted: true },
      // The JIT's code ran out of stack after some number of start positions, and the interpreter then ran out of steps.
      { script: `/(?=((?:ab|c)+))\\1x/.exec("ab".repeat(512) + "yabx")?.index`, result: `1025`, interpreted: false },
      { script: `/(?=((?:ab|c)+))\\1x/.exec("ab".repeat(2048) + "yabx")?.index`, result: `4097`, interpreted: false },
    ])("$script", async ({ script, result, interpreted }) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `console.log(JSON.stringify(${script}))`],
        env: { ...fixtureEnv, BUN_JSC_dumpCompiledRegExpPatterns: "1" },
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({
        result: stdout.trim(),
        interpreted: /BodyAlternativeBegin|Runs on a flat program/.test(stderr),
      }).toEqual({
        result,
        interpreted,
      });
      expect(exitCode).toBe(0);
    });
  });

  test(
    "the DFG inlines the callee of Function.prototype.call.bind(callee)",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          const { hasOwnProperty } = Object.prototype;
          const hasOwn = Function.prototype.call.bind(hasOwnProperty);
          function bound(object, key) { return hasOwn(object, key); }
          function direct(object, key) { return hasOwnProperty.call(object, key); }
          const objects = [{ a: 1 }, { b: 2 }];
          let count = 0;
          for (let i = 0; i < 100000; i++) count += bound(objects[i & 1], "a") + direct(objects[i & 1], "b");
          console.log(count);
        `,
        ],
        env: {
          ...fixtureEnv,
          BUN_JSC_useConcurrentJIT: "0",
          BUN_JSC_useFTLJIT: "0",
          BUN_JSC_dumpGraphAfterParsing: "1",
        },
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      const graphs = stderr.split("Graph after parsing:");
      const hasNode = (name: string) =>
        graphs.find(graph => graph.includes(`DFG for ${name}#`))?.includes("\tHasOwnProperty(");
      expect({ stdout: stdout.trim(), direct: hasNode("direct"), bound: hasNode("bound") }).toEqual({
        stdout: "100000",
        direct: true,
        bound: true,
      });
      expect(exitCode).toBe(0);
    },
    fixtureTimeout,
  );

  describe("Wasm (BBQ/OMG)", () => {
    for (const fixture of wasmFixtures) {
      test(
        fixture,
        async () => {
          const fixturePath = path.join(wasmFixturesDir, fixture);
          const jscEnv = parseJSCFlags(fixturePath);

          await using proc = Bun.spawn({
            cmd: [bunExe(), "--preload", preloadPath, fixturePath],
            env: { ...fixtureEnv, ...jscEnv },
            cwd: wasmFixturesDir,
            stdout: "pipe",
            stderr: "pipe",
          });

          const [stdout, stderr, exitCode] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
          ]);

          if (exitCode !== 0) {
            console.log("stdout:", stdout);
            console.log("stderr:", stderr);
          }
          expect(exitCode).toBe(0);
        },
        fixtureTimeout,
      );
    }
  });

  describe("FFI (bun:ffi engine)", () => {
    const probeEnv = { ...bunEnv, BUN_JSC_useDollarVM: "1" };
    const probe = Bun.spawnSync({
      cmd: [
        bunExe(),
        "-e",
        'process.stdout.write(typeof globalThis.$vm === "object" && typeof $vm.ffiFunction === "function" ? "1" : "0")',
      ],
      env: probeEnv,
      stdout: "pipe",
    });
    const hasDollarVM = probe.stdout.toString() === "1";

    for (const fixture of ffiFixtures) {
      test.skipIf(!hasDollarVM)(
        fixture,
        async () => {
          const fixturePath = path.join(ffiFixturesDir, fixture);
          const jscEnv = parseJSCFlags(fixturePath);

          await using proc = Bun.spawn({
            cmd: [bunExe(), "--preload", preloadPath, fixturePath],
            env: { ...fixtureEnv, ...jscEnv, BUN_JSC_useDollarVM: "1" },
            stdout: "pipe",
            stderr: "pipe",
          });

          const [stdout, stderr, exitCode] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
          ]);

          if (exitCode !== 0) {
            console.log("stdout:", stdout);
            console.log("stderr:", stderr);
          }
          expect(exitCode).toBe(0);
        },
        fixtureTimeout,
      );
    }
  });
});
