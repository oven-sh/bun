// With --aot-small-wasm a function of a module with a memory has one copy of its code. The optimizing tier writes it, and it checks the bounds of each access. Here the memories have guard pages: the check compares with the whole reserved range, so an access behind the end of the memory passes it and faults.
// Flags: --aot-small-wasm
// STATISTIC: WasmFunctionsWithTwoCopies = 0
// STATISTIC: WasmSecondCopyBytesEmitted = 0
// STATISTIC: WasmOptimizedCheckingCopies = 0
// STATISTIC: WasmBaselineCheckingCopies = 0
// The empty memory of bounds-checked-memory is the one without guard pages.
// COUNTER in every build: WasmInstancesUsingCheckingCode = 1
// COUNTER in every build: WasmInstancesInterpreted = 0
// Each of the programs awaits at its top level, so they are imported one after another: side by side, the order of their output would depend on which file is read first.
// Env of the executable: BUN_JSC_crashIfInterpreterIsUsed=1
await import("../accesses-behind-calls-that-grow/main.ts");
await import("../trapping-loads-read-all-bytes/main.ts");
await import("../proven-addresses/main.ts");
await import("../faults-without-frame/main.ts");
await import("../bounds-checked-memory/main.ts");
await import("../many-memories/main.ts");
await import("../bulk-operations/main.ts");
await import("../branch-tables/main.ts");
await import("../several-memories/main.ts");
await import("../shared-memory-atomics/main.ts");
await import("../start-and-globals/main.ts");
await import("../javascript-imports/main.ts");
await import("../tail-calls-between-instances/main.ts");
await import("../exceptions/main.ts");
await import("../vectors/main.ts");
await import("../float-constants/main.js");
