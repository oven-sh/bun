// Flags: --minify
// Reference: bun build --compile
declare const Q: unknown;
// Without a semicolon, the branch that is left is one byte long.
// prettier-ignore
const read = (log: unknown[]) => { /* comment */ if (!log) return; else true && Q };
// prettier-ignore
const readInIf = (log: unknown[]) => { if (log) true && Q };
const log: unknown[] = [];
Object.defineProperty(globalThis, "Q", { get: () => log.push("Q") });
new Function(`return ${read}`)()(log);
new Function(`return ${readInIf}`)()(log);
console.log(log);
// A function that cannot be minified stays as it is written, and would pass the check above.
console.log(read.toString().includes("comment"));
export {};
