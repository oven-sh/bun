// Everything that can be awaited, crossed with every way to await it. One small program per pair. Each program also
// prints at which tick the result arrived, measured against a chain of twelve `then`s. No output depends on timing.
export function programs(typed = false) {
  const made: { name: string; file: string; text: string }[] = [];
  const births: Record<string, string> = {
    value: "1",
    object: "({ a: 1 })",
    undefinedValue: "undefined",
    resolved: "Promise.resolve(1)",
    resolvedObject: "Promise.resolve({ a: 1 })",
    rejected: 'Promise.reject(new Error("no"))',
    rejectedValue: "Promise.reject(7)",
    made: "new Promise(r => r(1))",
    madeLater: "new Promise(r => setTimeout(r, 1, 1))",
    madeMicro: "new Promise(r => queueMicrotask(() => r(1)))",
    madeThrows: 'new Promise(() => { throw new Error("no"); })',
    madeRejectLater: 'new Promise((_, j) => setTimeout(j, 1, new Error("late")))',
    nested: "Promise.resolve(Promise.resolve(1))",
    resolvedWithPromise: "new Promise(r => r(Promise.resolve(1)))",
    thenable: "({ then(r) { r(1); } })",
    thenableLater: "({ then(r) { setTimeout(r, 1, 1); } })",
    thenableThrows: '({ then() { throw new Error("no"); } })',
    thenableRejects: '({ then(_, j) { j(new Error("no")); } })',
    thenableTwice: "({ then(r, j) { r(1); r(2); j(3); } })",
    thenableGetter: '({ get then() { log.push("then read"); return r => r(1); } })',
    thenNotCallable: "({ then: 1 })",
    thenableOfThenable: "({ then(r) { r({ then(q) { q(1); } }); } })",
    asyncCall: "(async () => 1)()",
    asyncThrows: '(async () => { throw new Error("no"); })()',
    asyncAwaits: "(async () => { await null; return 1; })()",
    asyncAwaitsThrows: '(async () => { await null; throw new Error("no"); })()',
    asyncReturnsPromise: "(async () => Promise.resolve(1))()",
    asyncReturnsAwait: "(async () => await Promise.resolve(1))()",
    asyncReturnsThenable: "(async () => ({ then(r) { r(1); } }))()",
    asyncMethod: "new (class C { v = 1; async m() { await null; return this.v; } })().m()",
    asyncDeep: "(async () => (await (async () => (await (async () => 1)()) + 1)()) + 1)()",
    subclass: "new (class Mine extends Promise {})(r => r(1))",
    subclassResolved: "(class Mine extends Promise {}).resolve(1)",
    withResolvers: "(() => { const w = Promise.withResolvers(); w.resolve(1); return w.promise; })()",
    thenChain: "Promise.resolve(0).then(x => x + 1)",
    catchChain: "Promise.reject(0).catch(x => x + 1)",
    finallyChain: 'Promise.resolve(1).finally(() => log.push("finally ran"))',
    all: "Promise.all([1, Promise.resolve(2)])",
    allRejects: 'Promise.all([1, Promise.reject(new Error("no"))])',
    allSettled: "Promise.allSettled([1, Promise.reject(2)])",
    race: "Promise.race([new Promise(() => {}), Promise.resolve(1)])",
    any: "Promise.any([Promise.reject(1), Promise.resolve(2)])",
    anyRejects: "Promise.any([Promise.reject(1)])",
    generatorNext: "(async function* () { yield 1; })().next()",
    generatorReturn: "(async function* () { yield 1; })().return(5)",
    generatorThrow: '(async function* () { yield 1; })().throw(new Error("no"))',
    timersPromise: 'require("node:timers/promises").setTimeout(1, 1)',
    bunSleep: "Bun.sleep(1).then(() => 1)",
    nextTick: "new Promise(r => process.nextTick(r, 1))",
    immediate: "new Promise(r => setImmediate(r, 1))",
  };
  const uses: Record<string, string> = {
    await: "return await P();",
    awaitTwice: "const a = await P(); const b = await P(); return [a, b];",
    awaitTry: 'try { return await P(); } catch (e) { return ["caught", show(e)]; }',
    awaitFinally: 'try { return await P(); } finally { log.push("finally"); }',
    awaitInFinally: "try { return 0; } finally { log.push(show(await P())); }",
    awaitInCatch: "try { throw 1; } catch (e) { return await P(); }",
    awaitTryFinallyAwait:
      'try { await P(); } catch (e) { log.push("caught"); } finally { await null; log.push("finally"); } return "after";',
    returnIt: "return P();",
    returnInTry: 'try { return P(); } catch (e) { return "caught"; }',
    then: 'return P().then(v => ["then", v], e => ["failed", show(e)]);',
    thenOnly: 'return Promise.resolve(P()).then(v => ["then", v]);',
    catchIt: 'return Promise.resolve(P()).catch(e => ["caught", show(e)]);',
    finallyIt: 'return Promise.resolve(P()).finally(() => log.push("finally"));',
    all: "return Promise.all([P(), 2, P()]);",
    allSettled: "return Promise.allSettled([P(), 2]);",
    race: 'return Promise.race([P(), new Promise(r => setTimeout(() => setTimeout(r, 5, "slow"), 1))]);',
    any: 'return Promise.any([P(), new Promise(r => setTimeout(() => setTimeout(r, 5, "slow"), 1))]);',
    forAwait: "const l = []; for await (const x of [P(), 2]) l.push(x); return l;",
    forAwaitBreak: 'for await (const x of [P(), 2]) { return ["first", x]; }',
    forAwaitGenerator:
      "const l = []; for await (const x of (async function* () { yield P(); yield 2; })()) l.push(x); return l;",
    forAwaitSyncGenerator:
      'const l = []; for await (const x of (function* () { try { yield P(); yield 2; } finally { log.push("closed"); } })()) l.push(x); return l;',
    yieldStar: "const l = []; for await (const x of (async function* () { yield* [P(), 2]; })()) l.push(x); return l;",
    yieldAwait:
      'const g = (async function* () { const v = await P(); yield v; return "end"; })(); return [await g.next(), await g.next()];',
    generatorFinally:
      'const g = (async function* () { try { yield 1; } finally { log.push(show(await P())); } })(); await g.next(); return await g.return("r");',
    fromAsync: "return Array.fromAsync([P(), 2]);",
    loop: "let t = []; for (let i = 0; i < 3; i++) t.push(await P()); return t;",
    whileLoop: "let i = 0, v; while (i++ < 2) v = await P(); return v;",
    argument: "return ((a, b) => [a, b])(await P(), await P());",
    sum: "return 1 + (await P());",
    template: "return `<${await P()}>`;",
    pattern: "const { a } = (await P()) ?? {}; return a;",
    optional: "return (await P())?.a;",
    condition: 'return (await P()) ? "yes" : "no";',
    logical: "return (await P()) && (await P());",
    spread: "return [...[await P()], await P()];",
    objectLiteral: "return { x: await P(), y: await P() };",
    arrow: "return await (async () => await P())();",
    nestedArrows: "return await (async () => (async () => P())())();",
    method: "return await new (class C { async m() { return await P(); } })().m();",
    closure: "let kept = 0; const f = async () => { kept = await P(); }; await f(); return kept;",
    switchOn: 'switch (await P()) { case 1: return "one"; default: return "other"; }',
    throwIt: "throw await P();",
    awaitThenThrow: 'await P(); throw new Error("after");',
    notAwaited: 'P(); return "went on";',
    voidCatch: 'Promise.resolve(P()).catch(() => {}); await null; return "went on";',
    twoAtOnce: "const a = P(), b = P(); return [await a, await b];",
    mapAll: "return Promise.all([1, 2].map(async i => [i, await P()]));",
    reduceChain: "return [1, 2].reduce((p, i) => p.then(async l => [...l, await P()]), Promise.resolve([]));",
    usingDispose:
      'const s = new AsyncDisposableStack(); s.defer(async () => { log.push(show(await P())); }); await s.disposeAsync(); return "disposed";',
    timeoutRace:
      'const t = setTimeout(() => log.push("timer"), 60000); try { return await P(); } finally { clearTimeout(t); }',
    label:
      'outer: for (const i of [1, 2]) { for (const j of [1, 2]) { if ((await P()) === 1) continue outer; log.push("in"); } } return "done";',
  };
  const head = `const log = [];\nfunction show(v, depth = 0) { if (v === null) return "null"; if (v instanceof Error) return v.name + "(" + v.message + ")" + (v.errors ? show(v.errors) : ""); if (Array.isArray(v)) { if (depth > 3) return "[..]"; let t = "["; for (let i = 0; i < v.length; i++) t += (i ? "," : "") + show(v[i], depth + 1); return t + "]"; } if (typeof v === "object") { if (typeof v.then === "function") return "thenable"; if (depth > 3) return "{..}"; let t = "{"; for (const k of Object.keys(v)) t += k + ":" + show(v[k], depth + 1) + ","; return t + "}"; } return typeof v + ":" + String(v); }\n`;
  for (const [b, birth] of Object.entries(births))
    for (const [u, use] of Object.entries(uses)) {
      const text =
        head +
        `process.on("unhandledRejection", e => log.push("unhandled " + show(e)));\nconst P = () => ${birth};\nasync function run() { ${use} }\n` +
        `let chain = Promise.resolve();\nfor (let i = 1; i <= 12; i++) chain = chain.then(() => log.push("tick " + i));\n` +
        `run().then(v => log.push("answer " + show(v)), e => log.push("failed " + show(e)));\nlog.push("sync end");\nprocess.on("exit", () => console.log(log.join("\\n")));\n`;
      made.push({ name: `${b}-${u}`, file: "program.mjs", text });
    }
  return made;
}
