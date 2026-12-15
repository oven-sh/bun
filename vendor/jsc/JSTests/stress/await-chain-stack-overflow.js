function shouldThrowRangeError(source) {
    let error;
    try {
        (0, eval)(source);
    } catch (caught) {
        error = caught;
    }
    if (!(error instanceof RangeError))
        throw new Error(`bad error for ${source.slice(0, 40)}: ${error}`);
}

const awaits = "await ".repeat(200000);
shouldThrowRangeError(`async function f() { ${awaits} 1 }`);
shouldThrowRangeError(`(async () => ${awaits} 1)`);
shouldThrowRangeError(`(async function* () { yield ${awaits} 1 })`);
shouldThrowRangeError(`class C { async method() { return ${awaits} 1 } }`);

let result;
(0, eval)(`(async () => ${"await ".repeat(100)} 1)`)().then(value => { result = value; });
drainMicrotasks();
if (result !== 1)
    throw new Error(`bad result: ${result}`);
