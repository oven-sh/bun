//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");
load("./resources/lockstep.js", "caller relative");

for (const [f, prototypes] of raceOnEach(500, round => round & 1 ? function () { } : function* () { }, f => f.prototype))
    shouldAllBe(prototypes, f.prototype);

const makers = [
    [() => function plain(a, b) { }, "plain,2"],
    [() => function target(a, b, c) { }.bind(null, 1).bind(null), "bound bound target,2"],
    [() => class Named { constructor(a) { } }, "Named,1"],
    [() => Promise.withResolvers().resolve, ",1"],
];
for (const [make, expected] of makers) {
    for (const [f, results] of raceOnEach(200, make, (f, thread) => thread & 1 ? [f.name, f.length].join() : [f.length, f.name].reverse().join())) {
        shouldAllBe(results, expected);
        shouldBe(Reflect.ownKeys(f).filter(key => key === "name" || key === "length").length, 2);
    }
}

// Creating a lazy property for a reader does not undo what another thread did to it.
const replacement = {};
const changes = [
    f => { f.prototype = replacement; },
    f => { delete f.name; },
    f => { Object.defineProperty(f, "length", { value: 7 }); },
    f => [f.prototype, f.name, f.length, f.bind().name, Reflect.ownKeys(f)],
];
for (const [f] of raceOnEach(500, () => function named(a) { }, (f, thread) => changes[thread](f))) {
    shouldBe(f.prototype, replacement);
    shouldBe(Object.hasOwn(f, "name"), false);
    shouldBe(f.length, 7);
    shouldBe(f.bind().length, 7);
    shouldBe(f.bind().name, "bound ");
}

raceOnEach(200, round => eval(`(function () { return ${round}; })`), (f, thread, round) => shouldBe(f.toString(), `function () { return ${round}; }`));

for (const [, getters] of raceOnEach(9, round => "$" + (round + 1), name => Object.getOwnPropertyDescriptor(RegExp, name).get))
    shouldAllBe(getters, getters[0]);
