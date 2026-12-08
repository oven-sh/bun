// A component in a bundle in the commonjs format of bun build reads import.meta through the parameter of the bundle's function, in the compiler's output too.
const views: { View(props: { item: { id: number } }): string } = require("./View.jsx");
console.log(views.View({ item: { id: 7 } }));
