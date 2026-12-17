function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + ", expected: " + expected);
}

function sources(text, change) {
    const result = [];
    JSON.parse(text, function (key, value, context) {
        result.push(key + (Object.hasOwn(context, "source") ? "=" + context.source : ""));
        change?.call(this, key, value, context);
        return value;
    });
    return result.join(" ");
}

shouldBe(sources('{"a":1.0,"b":[-0,"x",{"c":null}],"d":{}}'), 'a=1.0 0=-0 1="x" c=null 2 b d ');
shouldBe(sources(" 1e3 "), "=1e3");
shouldBe(sources('"\\u0061"'), '="\\u0061"');

shouldBe(sources('{"a":1,"a":1.0}'), "a=1.0 ");
shouldBe(sources('{"a":1,"b":2,"a":[3]}'), "0=3 a b=2 ");
shouldBe(sources('{"a":1,"a":1.0}', function () { this.b = 1; }), "a=1.0 ");

shouldBe(sources('{"b":1.0,"10":2.0,"2":3.0,"a":4.0}'), "2=3.0 10=2.0 b=1.0 a=4.0 ");

const count = 40;
let text = "", inOrder = "", byIndex = "";
for (let i = 0; i < count; i++) {
    text += `${i ? "," : ""}"k${i}":${i}.0,"${count - i}":${i}e0`;
    inOrder += `k${i}=${i}.0 `;
    byIndex = `${count - i}=${i}e0 ` + byIndex;
}
shouldBe(sources(`{${text}}`), byIndex + inOrder);
shouldBe(sources(`[{${text}},{${text}}]`), byIndex + inOrder + "0 " + byIndex + inOrder + "1 ");

shouldBe(sources('{"a":1,"b":2,"c":3}', function (key) { if (key === "a") this.b = 7; }), "a=1 b c=3 ");
shouldBe(sources('{"a":1,"b":2,"c":3}', function (key) { if (key === "a") delete this.b; }), "a=1 b c=3 ");
shouldBe(sources('{"a":1,"b":{"x":2}}', function (key) { if (key === "a") this.b = [2]; }), "a=1 0 b ");
shouldBe(sources("[1,[2,3]]", function (key) { if (key === "0" && this.length === 2 && Array.isArray(this[1])) this[1] = { x: 2 }; }), "0=1 x 1 ");
shouldBe(sources("[1,2,3]", function (key) { if (key === "0") this.length = 1; }), "0=1 1 2 ");

const contexts = [];
JSON.parse('{"a":1,"b":[2,3]}', (key, value, context) => { contexts.push(context); context.extra = key; return value; });
shouldBe(JSON.stringify(contexts), '[{"source":"1","extra":"a"},{"source":"2","extra":"0"},{"source":"3","extra":"1"},{"extra":"b"},{"extra":""}]');
shouldBe(new Set(contexts).size, 5);

const depth = 4000;
shouldBe(sources("[".repeat(depth) + "1" + "]".repeat(depth)).split(" ").length, depth + 1);
