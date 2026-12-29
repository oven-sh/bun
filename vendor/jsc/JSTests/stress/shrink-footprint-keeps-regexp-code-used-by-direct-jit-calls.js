//@ runDefault("--releaseIdleRegExpCodeWhenShrinkingFootprint=1", "--useConcurrentGC=0", "--useConcurrentJIT=0", "--thresholdForJITAfterWarmUp=10", "--thresholdForOptimizeAfterWarmUp=100")
//@ runDefault("--releaseIdleRegExpCodeWhenShrinkingFootprint=1", "--useConcurrentGC=0", "--useConcurrentJIT=0", "--thresholdForJITAfterWarmUp=10", "--thresholdForOptimizeAfterWarmUp=100", "--thresholdForFTLOptimizeAfterWarmUp=100")

// DFG and FTL code calls a RegExp's match-only code directly for RegExp.prototype.test(), without going through RegExp::match.
// That is a use of the code like any other: VM::shrinkFootprintWhenIdle(KeepCodeInUse) with
// releaseIdleRegExpCodeWhenShrinkingFootprint keeps the code of a RegExp that has matched only that way since the last full
// collection began.

function assert(condition, message) {
    if (!condition)
        throw new Error("assertion failed: " + message);
}

function testString(regExp, input) {
    return regExp.test(input);
}
noInline(testString);

const count = 200;
const inUse = 100;
const regExps = [];
// Built once: a concatenation is a rope until its first match resolves it, and such a rope does not take the direct call.
const inputs = [];
for (let i = 0; i < count; ++i) {
    regExps.push(new RegExp("^(a+)b" + i + "[c-f]*(?:x|y" + i + ")$"));
    inputs.push("aaab" + i + "cdefy" + i);
}
function matchFirst(n) {
    let matched = 0;
    for (let i = 0; i < n; ++i) {
        if (testString(regExps[i], inputs[i]))
            ++matched;
    }
    return matched;
}
noInline(matchFirst);

for (let round = 0; round < 5; ++round)
    assert(matchFirst(count) === count, "all match");
const withCodeBefore = $vm.codeBlockCensus().regExpsWithCode;
assert(withCodeBefore >= count, "the RegExps have code: " + withCodeBefore);

fullGC();
// Only optimized code makes the direct call. Without the DFG, numberOfDFGCompiles() is a large number, and every match goes
// through RegExp::match.
assert(numberOfDFGCompiles(testString) >= 1, "testString is optimized code");
// These are in use in the current cycle, through the direct call only.
assert(matchFirst(inUse) === inUse, "match after the collection");

const keepCodeThatNeedsParsing = true;
const keepCodeInUse = true;
$vm.shrinkFootprintWhenIdle(keepCodeThatNeedsParsing, keepCodeInUse);
setTimeout(() => {
    const withCodeAfter = $vm.codeBlockCensus().regExpsWithCode;
    assert(withCodeAfter >= inUse, "RegExps in use kept their code: " + withCodeBefore + " -> " + withCodeAfter);
    assert(withCodeAfter <= withCodeBefore - (count - inUse), "idle RegExps lost their code: " + withCodeBefore + " -> " + withCodeAfter);
    assert(matchFirst(count) === count, "all match again");
    assert($vm.codeBlockCensus().regExpsWithCode >= count, "and have code again");
}, 0);
