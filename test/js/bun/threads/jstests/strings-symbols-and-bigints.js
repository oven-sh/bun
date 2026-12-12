//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// A symbol has one cell, whichever threads ask for it first.
{
    const count = 1000;
    const results = inParallel(4, () => Array.from({ length: count }, (_, i) => Symbol.for("registered " + i)));
    for (let i = 0; i < count; ++i) {
        for (const symbols of results)
            shouldBe(symbols[i], results[0][i]);
        shouldBe(Symbol.keyFor(results[0][i]), "registered " + i);
    }
}

// Every thread finds the cell that any other has made.
{
    const made = inParallel(4, () => Array.from({ length: 2500 }, () => Symbol())).flat();
    const objects = made.map(symbol => ({ [symbol]: true }));
    const check = () => objects.forEach((object, i) => shouldBe(Reflect.ownKeys(object)[0], made[i]));
    edenGC();
    inParallel(4, check);
    check();
}

// The cells of these are collected, and made again from the keys.
{
    const objects = new Thread(() => Array.from({ length: 5000 }, (_, i) => ({ [Symbol(i)]: i }))).join();
    fullGC();
    const results = inParallel(4, () => objects.map(object => {
        const [symbol] = Object.getOwnPropertySymbols(object);
        shouldBe(symbol.description, String(object[symbol]));
        shouldBe(symbol.toString(), `Symbol(${object[symbol]})`);
        return symbol;
    }));
    for (const symbols of results)
        assert(symbols.every((symbol, i) => symbol === results[0][i]));
}

// A BigInt's hash is made at its first use, and a frequent divisor is cached.
{
    const divisor = 2n ** 255n - 19n;
    const values = Array.from({ length: 500 }, (_, i) => divisor * (divisor - BigInt(i)) + BigInt(i));
    inParallel(4, () => {
        shouldBe(new Set(values).size, values.length);
        values.forEach((value, i) => shouldBe(value % divisor, BigInt(i)));
    });
}

// String.raw reads an array that changes its shape and its storage.
{
    const template = { raw: [1, 2] };
    inParallel(4, thread => {
        for (let i = 0; i < 1000; ++i) {
            if (thread) {
                assert(/^12(0\.5)?x*$/.test(String.raw(template)));
                continue;
            }
            const raw = template.raw = [1, 2];
            raw.push(0.5);
            for (let j = 0; j < 8; ++j)
                raw.push("x");
        }
    });
}
