// What a function that links prototypes did in a load that threw is gone from the next.
for (globalThis.attempt = 1; globalThis.attempt < 4; globalThis.attempt++) {
  try {
    const Cat = require("./animals.cjs");
    console.log(new Cat().speak(), new Cat().walk(), Cat.kind, Cat.__super__.constructor.name);
  } catch (error) {
    console.log(error.message);
  }
}
