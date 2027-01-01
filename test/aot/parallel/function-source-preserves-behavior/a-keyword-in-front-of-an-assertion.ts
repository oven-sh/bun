// The space behind a keyword and the parenthesis that an erased assertion needs are at one place of the text.
// @ts-nocheck
function f() { return!process.platform + 1 as any * 2; }
console.log(f(), new Function("return " + f)()());
