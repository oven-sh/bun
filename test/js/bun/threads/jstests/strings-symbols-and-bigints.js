//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// The first symbols are immortal. A cell that is made again from a key has the symbol itself as its description, which can be hashed.
{
    const objects = new Thread(() => Array.from({ length: 100 }, (_, i) => ({ [Symbol("first " + i)]: i, ["first " + i]: i }))).join();
    fullGC();
    inParallel(4, thread => objects.forEach((object, i) => {
        const { description } = Object.getOwnPropertySymbols(object)[0];
        assert(thread & 1 ? new Set(["first " + i]).has(description) : object[description] === i);
    }));
}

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

// Registered symbols die and come back, in a thread's list of recent ones too. They are too long to become immortal.
{
    const name = i => "r".repeat(100) + i;
    const count = 200;
    for (let round = 0; round < 4; ++round) {
        inParallel(4, () => {
            for (let i = 0; i < count; ++i)
                shouldBe(Symbol.keyFor(Symbol.for(name(i))), name(i));
        });
        fullGC();
        // These may get the addresses of the dead ones, and have the same text.
        const others = inParallel(4, () => Array.from({ length: count }, (_, i) => Symbol(name(i))));
        const results = inParallel(4, thread => Array.from({ length: count }, (_, i) => {
            if (thread === round && i % 100 === 50)
                edenGC();
            return Symbol.for(name(count - 1 - i));
        }).reverse());
        for (let i = 0; i < count; ++i) {
            shouldBe(Symbol.keyFor(results[0][i]), name(i));
            assert(results.every(symbols => symbols[i] === results[0][i]));
            assert(others.every(symbols => symbols[i] !== results[0][i]));
        }
    }

    // Only a key keeps these, so they get new cells.
    const objects = new Thread(() => Array.from({ length: count }, (_, i) => ({ [Symbol.for(name(-i - 1))]: i }))).join();
    fullGC();
    const results = inParallel(4, thread => objects.map((object, i) => thread & 1 ? Symbol.for(name(-i - 1)) : Reflect.ownKeys(object)[0]));
    objects.forEach((object, i) => assert(results.every(symbols => symbols[i] === results[0][i] && object[symbols[i]] === i)));
}

// A dead symbol leaves the registry. An entry that stayed would find the symbol with the same text that has its address now.
for (let round = 0; round < 4; ++round) {
    const name = i => "d".repeat(100) + round + i;
    const count = 4;
    new Thread(() => {
        // The rest push the first ones out of the list of recent ones.
        for (let i = 0; i < 2000; ++i)
            Symbol.for(name(i));
    }).join();
    gc();
    inParallel(count, i => {
        const text = name(i);
        const others = Array.from({ length: 2000 }, () => Symbol(text));
        assert(!others.includes(Symbol.for(text)));
        for (let j = 0; j < 2000; ++j)
            shouldBe(Symbol.keyFor(Symbol.for(name(j))), name(j));
    });
}

// A symbol that threads contend for may become immortal, long after it was made. It keeps its cell.
{
    const symbol = new Thread(() => Symbol("contended")).join();
    const object = { [symbol]: 1 };
    inParallel(4, () => {
        for (let i = 0; i < 20000; ++i)
            Object.getOwnPropertyDescriptor(object, symbol);
        shouldBe(Reflect.ownKeys(object)[0], symbol);
    });
    shouldBe(Reflect.ownKeys(object)[0], symbol);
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
