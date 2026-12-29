// With --aot-small-wasm each function of a module has one copy of its code, which checks the bounds of each access and tests each reference for null. Here the memories have guard pages: the check compares with the whole reserved range, so an access behind the end of the memory passes it and faults.
// Flags: --aot-small-wasm
// STATISTIC: WasmFunctionsWithTwoCopies = 0
// STATISTIC: WasmSecondCopyBytesEmitted = 0
// STATISTIC: WasmOptimizedCheckingCopies = 0
// STATISTIC: WasmBaselineCheckingCopies = 0
// STATISTIC: WasmOptimizedCopies >= 1
// STATISTIC: WasmBaselineCopies >= 1
// COUNTER in every build: WasmInstancesUsingImageCode >= 1
// Each of the programs awaits at its top level, so they are imported one after another: side by side, the order of their output would depend on which file is read first.
// Env of the executable: BUN_JSC_crashIfInterpreterIsUsed=1
await import("../a-module-imported-as-a-file/main.js");
await import("../accesses-behind-calls-that-grow/main.ts");
await import("../bounds-checked-memory/main.ts");
await import("../branch-tables/main.ts");
await import("../bulk-operations/main.ts");
await import("../byte-atomics/main.ts");
await import("../bytes-by-other-routes/main.js");
await import("../bytes-changed-while-constructing/main.js");
await import("../compiled-imports/main.ts");
await import("../demoted-floats-are-quiet/main.ts");
await import("../dispatch-loops-stores/main.ts");
await import("../dispatch-loops/main.ts");
await import("../doubles-round-wide-integers-first/main.ts");
await import("../exceptions/main.ts");
await import("../faults-without-frame/main.ts");
await import("../files-named-by-glue-code/main.mjs");
await import("../float-constants/main.js");
await import("../gc-objects/main.ts");
await import("../global-in-register/main.ts");
await import("../imports-of-an-interpreted-module-through-a-table/main.js");
await import("../inlined-as-a-list/main.js");
await import("../inlined-as-text/main.js");
await import("../javascript-imports/main.ts");
await import("../many-memories/main.ts");
await import("../module-facts/main.js");
await import("../other-data-same-code/main.js");
await import("../passive-segments-only/main.ts");
await import("../passive-segments-same-code/main.js");
await import("../proven-addresses/main.ts");
await import("../resumable-functions/main.ts");
await import("../several-memories/main.ts");
await import("../shared-memory-atomics/main.ts");
await import("../six-arguments-through-a-table/main.ts");
await import("../stack-overflow/main.ts");
await import("../start-and-globals/main.ts");
await import("../stores-of-later-iterations/main.ts");
await import("../streamed-in-pieces/main.js");
await import("../tail-calls-between-instances/main.ts");
await import("../tests-at-constant-addresses/main.ts");
await import("../tests-decided-on-a-path/main.ts");
await import("../trapping-loads-read-all-bytes/main.ts");
await import("../vectors/main.ts");
await import("../zero-argument-entries/main.ts");
await import("../zero-argument-flags/main.ts");
await import("../a-trap-quotes-the-call-of-compiled-code.mjs");
await import("../numbers-through-interpreted-imports.cjs");
await import("../vectors-without-avx.mjs");
await import("../view-behind-to-resizable-buffer.ts");
