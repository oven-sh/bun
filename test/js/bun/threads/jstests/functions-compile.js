//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

// All threads make the first call. They agree on what belongs to the source text.
const source = round => `(function (x) {
    let captured = ${round};
    class C { #p = x; static read(o) { return o.#p; } }
    function inner() { try { return later; } catch { return captured + C.read(new C); } }
    const sum = inner();
    let later;
    switch ("k" + x) { case "k0": case "k1": case "k2": case "k3": break; default: throw new Error("switch"); }
    return { sum, template: (strings => strings)\`a\${x}b\`, evaluated: eval("captured + x") };
})`;
for (const makeOnThread of [false, true]) {
    const make = round => makeOnThread ? new Thread(eval, source(round)).join() : (0, eval)(source(round));
    const races = raceOnEach(60, make, (f, thread, round) => {
        const { sum, template, evaluated } = f(thread);
        shouldBe(sum, round + thread);
        shouldBe(evaluated, round + thread);
        return template;
    });
    fullGC();
    for (const [f, templates] of races)
        shouldAllBe(templates, f(0).template);
}

inParallel(4, thread => {
    for (let i = 0; i < 150; ++i) {
        shouldBe(new Function("a", `let b = ${i % 5}; return () => a + b;\n//# sourceURL=made.js`)(thread)(), thread + i % 5);
        shouldBe((0, eval)(`{ let t = ${i}; (() => () => t)()() }`), i);
        shouldThrow(() => new Function("("), SyntaxError);
        if (i % 50 === thread)
            fullGC();
    }
});

// A call site outlives the code that it called, which another thread made.
const shared = { callee: () => 0 };
inParallel(4, thread => {
    for (let i = 0; i < 200; ++i) {
        shared.callee = new Function("a", "b", `return ${i * 4 + thread} * 0`);
        for (let j = 0; j < 4; ++j)
            shouldBe(shared.callee(), 0);
        [2, 1].sort(shared.callee);
        if (i % 40 === thread)
            (i & 1 ? fullGC : edenGC)();
    }
});

// Each resumption runs another thread's copy of the code.
function* steps() {
    let total = 0;
    const add = n => total += n;
    for (;;) {
        try {
            add(yield total);
        } catch (n) {
            add(n * 10);
        }
    }
}
const generator = steps();
generator.next();
shouldBe(new Thread(() => generator.next(1).value).join(), 1);
shouldBe(new Thread(() => generator.throw(2).value).join(), 21);
shouldBe(generator.next(3).value, 24);

// A realm outlives the thread that made it.
const realms = inParallel(2, () => createGlobalObject());
fullGC();
inParallel(4, thread => shouldBe(realms[thread & 1].eval("[1, 2].map(x => x * 2).concat([...new Set([5])]).join()"), "2,4,5"));
