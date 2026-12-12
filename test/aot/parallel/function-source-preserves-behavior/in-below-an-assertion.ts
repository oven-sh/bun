// An `in` below a type assertion comes to stand in the head of a loop.
function has(o: object) { for (var found = true ? "x" in o as any : 2; ; ) return found; }
console.log(has({ x: 1 }), new Function("return " + has)()({ x: 1 }));
