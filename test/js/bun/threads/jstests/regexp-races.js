//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

{
    const regExp = /(a)/g;
    const patterns = [["(a)", "g"], ["(a)(b)(c)(d)(e)(f)", ""], ["b", "g"], ["(?<n>c)", "y"]];
    const control = { done: false };
    inParallel(3, index => {
        if (!index) {
            for (let i = 0; i < 40; ++i)
                regExp.compile(...patterns[i % patterns.length]);
            control.done = true;
        }
        do {
            for (const part of "abcdef".match(regExp) ?? [])
                assert("abcdef".includes(part));
            assert(["bcdef", "", "acdef", "abdef", "abcdef"].includes("abcdef".replace(regExp, () => "")));
            "abcdef".split(regExp);
        } while (!control.done);
    });
}

{
    const regExp = /a/y;
    const values = [0, 2, 1e9, -1, 1.5, "1", { valueOf: () => 1 }];
    inParallel(4, index => {
        for (let i = 0; i < 3000; ++i) {
            regExp.lastIndex = values[(i + index) % values.length];
            const subject = "a".repeat(1 + 20 * index);
            const match = regExp.exec(subject);
            assert(!match || (match[0] === "a" && match.index < subject.length));
        }
    });
}

{
    const regExp = /a/g;
    inParallel(4, () => {
        for (let i = 0; i < 1000; ++i)
            Atomics.add(regExp, "lastIndex", 1);
    });
    shouldBe(regExp.lastIndex, 4000);
}

for (let round = 0; round < 20; ++round) {
    const regExp = /a/g;
    const [valueWhenFrozen] = inParallel(2, index => {
        if (!index)
            return Object.freeze(regExp).lastIndex;
        for (let i = 1; Reflect.set(regExp, "lastIndex", i); ++i) { }
    });
    shouldBe(regExp.lastIndex, valueWhenFrozen);
}

// Every match goes to exactly one of the threads that share an iterator.
{
    const iterator = "ab".repeat(3000).matchAll(/b/g);
    const indices = inParallel(4, () => Array.from(iterator, match => match.index)).flat();
    shouldBe(indices.length, 3000);
    shouldBe(new Set(indices).size, 3000);
}

// Also with a subclass, with empty matches, and with a string so long that it is searched without the iterator's lock.
for (const source of ["b", "(?=b)"]) {
    for (const piece of ["ab", "aaaaaaaaaaab"]) {
        const iterator = piece.repeat(1500).matchAll(new (class extends RegExp { })(source, "g"));
        const indices = inParallel(4, () => Array.from(iterator, match => match.index)).flat();
        shouldBe(indices.length, 1500);
        shouldBe(new Set(indices).size, 1500);
    }
}

// A pattern that is a rope keeps its width when it is found in the cache, since another thread may be reading it.
{
    const wide = new RegExp("\u0100the same pattern in two widths".slice(1));
    shouldBe(is8BitString(wide.source), false);
    const concatenate = (a, b) => a + b;
    for (const rope of [concatenate("the same pattern", " in two widths"), "<the same pattern in two widths>".slice(1, -1)]) {
        shouldBe(new RegExp(rope).source, wide.source);
        shouldBe(is8BitString(rope), true);
    }
}

// A long substring is resolved by one thread while the others look it up.
{
    const text = "a".repeat(3000);
    raceOnEach(2000, () => text.slice(1), pattern => shouldBe(new RegExp(pattern).source.length, 2999));
}
