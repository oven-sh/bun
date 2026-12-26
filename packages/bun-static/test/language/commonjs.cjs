const child = require("./files/child.cjs");
console.log(child.state, module.parent, module.children[0].exports === child, module.children[0].loaded);
for (let n = 0; n < 2; n++)
  try {
    console.log(require("./files/throws.cjs"));
  } catch (error) {
    console.log(error.message, module.children.length);
  }
console.log(
  this === exports,
  require("./files/marked.cjs").default,
  (function () {
    return typeof this;
  })(),
);

const name = ["um", "d.cjs"].join("");
console.log(require(require("path").join(__dirname, "files", name)), require(`./files/../files/${name}`).marked);
console.log(require(require.resolve("./files/child.cjs")) === child, module.id, module.filename.split("/").pop());
