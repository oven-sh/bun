// A group's name is an identifier: $, _ or ID_Start, then $, ID_Continue, ZWNJ or ZWJ. The engine's parser and Yarr have to agree on which characters those are.

function parses(make) {
    try {
        make();
        return true;
    } catch (error) {
        if (!(error instanceof SyntaxError))
            throw error;
        return false;
    }
}

// As a name behind a dot, so that no keyword and no second declaration stands in the way.
const isName = name => parses(() => new Function(`({}).${name};`));
const isGroupName = (name, flags) => parses(() => new RegExp(`(?<${name}>a)`, flags));

const codes = new Set;
for (let code = 0; code < 0x3100; ++code)
    codes.add(code);
for (let code = 0x3100; code <= 0x10ffff; code += 607)
    codes.add(code);
for (const code of [0x2e2f, 0xa4cf, 0xa66f, 0xa6e6, 0xa6ef, 0xa7dc, 0xa8e0, 0xff10, 0xff3f, 0xff65, 0x10140, 0x10341, 0x104a0, 0x12400, 0x16a40, 0x1d165, 0x1d7ce, 0x1e2f0, 0x20000, 0x2fa1d, 0xe0100])
    codes.add(code);

// These end the name or the pattern, or are white space and the like where the parser looks for a name.
const isPunctuation = code => code < 0x80 && !/[\w$]/.test(String.fromCharCode(code));
const isSpace = code => /\s/.test(String.fromCharCode(code));

for (const code of codes) {
    if ((code >= 0xd800 && code <= 0xdfff) || isPunctuation(code) || isSpace(code))
        continue;
    const character = String.fromCodePoint(code);
    const message = `U+${code.toString(16)}`;
    for (const name of [character, "a" + character]) {
        const expected = isName(name);
        if (isGroupName(name, "") !== expected || isGroupName(name, "u") !== expected)
            throw new Error(`${message}: ${JSON.stringify(name)} is ${expected ? "a" : "no"} name`);
        if (isGroupName(name === character ? `\\u{${code.toString(16)}}` : `a\\u{${code.toString(16)}}`, "u") !== expected)
            throw new Error(`${message}: escaped, ${JSON.stringify(name)} is ${expected ? "a" : "no"} name`);
    }
}

const match = /(?<Ⅰ>a)(?<b·>c)\k<Ⅰ>/u.exec("aca");
if (match.groups["Ⅰ"] !== "a" || match.groups["b·"] !== "c")
    throw new Error("wrong groups");
if ("aca".replace(/(?<Ⅰ>a)/, "[$<Ⅰ>]") !== "[a]ca")
    throw new Error("wrong replacement");

console.log("done");
