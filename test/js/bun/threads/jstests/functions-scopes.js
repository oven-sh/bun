//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

// Exactly one of the scripts that declare a name succeeds, unless they all use var.
const keywords = ["let", "const", "var", "let"];
for (const [name, results] of raceOnEach(100, round => "contested" + round, (name, thread) => {
    try {
        loadString(`${keywords[thread]} ${name} = (${thread});`);
        return true;
    } catch (error) {
        assert(error instanceof SyntaxError, String(error));
        return false;
    }
})) {
    shouldBe(results.filter(Boolean).length, 1);
    shouldBe((0, eval)(name), results.indexOf(true));
}

// These take the path for JSONP.
for (const [name] of raceOnEach(100, round => "literal" + round, name => loadString(`var ${name} = 1;`)))
    shouldBe(globalThis[name], 1);

// A declaration does not hide a value that was stored at the same time.
const declarations = [name => loadString(`var ${name};`), name => (0, eval)(`var ${name};`), name => { globalThis[name] = 1; }, name => globalThis[name]];
for (const [name] of raceOnEach(100, round => "declared" + round, (name, thread) => declarations[thread](name))) {
    shouldBe(globalThis[name], 1);
    shouldBe((0, eval)(name), 1);
}

// Code that was linked or run while a lexical binding came to shadow a property sees the binding afterwards.
const readers = raceOnEach(100, round => {
    globalThis["shadowed" + round] = "property";
    return new Function(`try { return shadowed${round}; } catch { return "uninitialized"; }`);
}, (read, thread, round) => thread ? read() + read() : loadString(`let shadowed${round} = "binding";`));
inParallel(4, () => readers.forEach(([read]) => shouldBe(read(), "binding")));

// A closure looks up variables while eval adds them to its scope.
(function () {
    const control = { count: 0 };
    const lookUp = name => eval(name);
    const threads = [0, 1, 2].map(() => new Thread(() => {
        for (let i = 0; i < 200; ++i) {
            const count = Atomics.load(control, "count");
            if (count)
                shouldBe(lookUp("injected" + i % count), i % count);
        }
    }));
    for (let i = 0; i < 200; ++i) {
        eval(`var injected${i} = ${i}, temporary${i}; delete temporary${i};`);
        Atomics.store(control, "count", i + 1);
    }
    threads.forEach(thread => thread.join());
})();

const environment = { a: 0, b: 0, c: 0, d: 0 };
with (environment)
    var increments = [() => ++a, () => ++b, () => ++c, () => ++d];
inParallel(4, thread => {
    for (let i = 1; i <= 1000; ++i)
        shouldBe(increments[thread](), i);
});
