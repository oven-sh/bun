// @bun
// The converted strings are fresh, and nothing else refers to them.

function convert(i) {
    let integer = String(i * 7 + 3);
    let decimal = String(i) + '.5';
    if (!(i % 1024))
        edenGC(); // The strings are only in the frame of the compiled code.
    return +integer + Number(decimal);
}
noInline(convert);

function convertInLoop(i) {
    let result = 0;
    for (let j = 0; j < 3; ++j)
        result += +(i + j + '') * 2;
    return result;
}
noInline(convertInLoop);

let garbage = [];
for (let i = 0; i < testLoopCount; ++i) {
    let value = convert(i);
    if (value !== i * 7 + 3 + i + 0.5)
        throw new Error('bad value: ' + value + ' for ' + i);
    value = convertInLoop(i);
    if (value !== i * 6 + 6)
        throw new Error('bad value in loop: ' + value + ' for ' + i);
    garbage[i & 63] = [i];
    if (!(i % 4096))
        edenGC();
}
