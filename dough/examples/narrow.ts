"use dough";

type Token =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "name"; readonly text: string }
  | { readonly kind: "end" };

function show(token: Token): string {
  switch (token.kind) {
    case "number":
      return token.value.toFixed(1);
    case "name":
      return token.text;
    case "end":
      return ";";
  }
}

function describe(x: unknown): string {
  if (typeof x === "string") return "text of " + x.length;
  if (x instanceof RangeError) return x.message;
  return "something else";
}

console.log(show({ kind: "number", value: 2 }), show({ kind: "end" }));
console.log(
  describe("four"),
  describe(new RangeError("too far")),
  describe(1),
);
