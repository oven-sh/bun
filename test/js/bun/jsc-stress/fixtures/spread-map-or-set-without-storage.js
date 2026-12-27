// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error('bad value: ' + actual + ' expected: ' + expected);
}

function count(...args) {
    return args.length;
}

function spreadMapAfterHole(map) {
    return [, ...map, 0].length;
}

function spreadSetAfterHole(set) {
    return [, ...set, 0].length;
}

function spreadMapAfterElementAndHole(map) {
    return [0, , ...map, 0].length;
}

function spreadSetAfterElementAndHole(set) {
    return [0, , ...set, 0].length;
}

function spreadMapIntoApply(map) {
    return count.apply(...map);
}

function spreadSetIntoApply(set) {
    return count.apply(...set);
}

function* yieldSpreadSet(set) {
    yield [, ...set, 0];
    yield count.apply(...set);
}

function emptiedMap() {
    let map = new Map([[1, 1]]);
    map.delete(1);
    return map;
}

function emptiedSet() {
    let set = new Set([1]);
    set.delete(1);
    return set;
}

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(spreadMapAfterHole(new Map), 2);
    shouldBe(spreadMapAfterHole(emptiedMap()), 2);
    shouldBe(spreadMapAfterHole(new Map([[1, 1], [2, 2]])), 4);
    shouldBe(spreadSetAfterHole(new Set), 2);
    shouldBe(spreadSetAfterHole(emptiedSet()), 2);
    shouldBe(spreadSetAfterHole(new Set([1, 2])), 4);
    shouldBe(spreadMapAfterElementAndHole(new Map), 3);
    shouldBe(spreadMapAfterElementAndHole(emptiedMap()), 3);
    shouldBe(spreadMapAfterElementAndHole(new Map([[1, 1]])), 4);
    shouldBe(spreadSetAfterElementAndHole(new Set), 3);
    shouldBe(spreadSetAfterElementAndHole(emptiedSet()), 3);
    shouldBe(spreadSetAfterElementAndHole(new Set([1, 2, 3])), 6);
    shouldBe(spreadMapIntoApply(new Map), 0);
    shouldBe(spreadMapIntoApply(emptiedMap()), 0);
    shouldBe(spreadMapIntoApply(new Map([[1, 1], [2, 2]])), 2);
    shouldBe(spreadSetIntoApply(new Set), 0);
    shouldBe(spreadSetIntoApply(emptiedSet()), 0);
    shouldBe(spreadSetIntoApply(new Set([null, [1, 2, 3]])), 3);

    let later = new Set;
    let results = [...yieldSpreadSet(later)];
    shouldBe(results[0].length, 2);
    shouldBe(results[1], 0);
    later.add(null);
    later.add([1]);
    results = [...yieldSpreadSet(later)];
    shouldBe(results[0].length, 4);
    shouldBe(results[1], 1);
}
