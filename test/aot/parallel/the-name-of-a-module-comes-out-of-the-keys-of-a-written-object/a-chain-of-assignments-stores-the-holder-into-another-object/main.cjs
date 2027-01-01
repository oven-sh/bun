const holder = {};
let uses;
holder.far = uses = {
  one(found) {
    return found.name;
  },
  two(found) {
    return found.name;
  },
};
holder.far.extra = found => found.name;
for (const name in uses) console.log("SAID", name, uses[name](require(`./${name}.cjs`)));
