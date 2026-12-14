// @bun @bun-cjs
// Reference: bun build --compile
// The build expands import.meta.glob() in the module of a bundle in the commonjs format of bun build.
(function(exports, require, module, __filename, __dirname) {const pages = import.meta.glob("./pages/*.cjs", { eager: true });
console.log(Object.keys(pages).length, pages["./pages/a.cjs"].title, exports === module.exports);
})
