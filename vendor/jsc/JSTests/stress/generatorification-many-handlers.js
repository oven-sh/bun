//@ runDefault
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + ", expected " + expected);
}

// Each of many nested handlers catches what the one inside it throws.
const depth = 100;
const nested = new Function("return async function() {" + "try{".repeat(depth) + "await 0; throw 0;" + "}catch(e){ await 0; throw e + 1; }".repeat(depth) + "}")();
let thrown;
nested().catch(e => { thrown = e; });
drainMicrotasks();
shouldBe(thrown, depth);

// The innermost handler is the one that counts, at each end of each block.
const log = [];
async function inner() {
    let kept = { name: "kept" };
    try {
        try {
            await 0;
            throw 1;
        } catch (e) {
            log.push("a" + e + kept.name);
            await 0;
            throw e + 1;
        } finally {
            log.push("b" + kept.name);
            await 0;
        }
    } catch (e) {
        log.push("c" + e + kept.name);
    }
    try {
        await 0;
    } catch {
        log.push("no");
    }
    try {
        await 0;
        null.x;
    } catch (e) {
        log.push("d" + kept.name);
    }
    return kept.name;
}
let result;
inner().then(value => { result = value; });
drainMicrotasks();
shouldBe(result, "kept");
shouldBe(log.join(), "a1kept,bkept,c2kept,dkept");
