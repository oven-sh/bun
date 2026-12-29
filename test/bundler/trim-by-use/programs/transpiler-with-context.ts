const transpiler = new Bun.Transpiler({ loader: "ts" });
console.log(transpiler.transformSync("let a: number = 1", { context: [1, "two"] }));
console.log(transpiler.transformSync("let b: number = 2", "ts", { context: null }));
