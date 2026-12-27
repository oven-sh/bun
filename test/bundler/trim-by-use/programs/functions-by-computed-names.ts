// No name of a function stands here where it's called.
const from = (...parts: string[]) => parts.join(process.env.NOT_SET ?? "");
const call = (object: any, name: string, ...operands: unknown[]) => object[name](...operands);

const bytes = new Uint8Array([3, 1, 2]);
for (const name of ["to|Sorted", "to|Reversed", "jo|in", "copy|Within", "find|Last|Index"]) {
  const key = from(...name.split("|"));
  console.log(
    key,
    String(
      call(
        bytes,
        key,
        key === "copyWithin"
          ? 0
          : key === "join"
            ? "-"
            : key === "findLastIndex"
              ? (byte: number) => byte === 1
              : undefined,
        1,
      ),
    ),
  );
}
console.log(call(globalThis[from("JS", "ON") as "JSON"], from("string", "ify"), { a: [1, { b: 2 }] }, null, 1));
console.log(
  call(new URLSearchParams("a=1&b=2"), from("to", "String")),
  call(new Headers({ a: "1" }), from("g", "et"), "a"),
);
console.log(
  call([3, 1, 2], from("so", "rt")).join(),
  call("text", from("at"), 1),
  call(new Map([[1, 2]]), from("has"), 1),
);

function ofAnything(value: any, name: string) {
  return typeof value[name] === "function" ? value[name]("x") : value[name];
}
console.log(
  [new Set(["x"]), new Map([["x", 1]]), "xyz", [["x"]], new Float64Array(2)]
    .map(value =>
      [
        ofAnything(value, from("has")),
        ofAnything(value, from("includes")),
        ofAnything(value, from("len", "gth")),
      ].join(),
    )
    .join(" "),
);
