module.exports = exports = {
  one(found) {
    return found.name;
  },
  two(found) {
    return found.name;
  },
};
module.exports.extra = found => found.name;
for (const name in exports) console.log("SAID", name, exports[name](require(`./${name}.cjs`)));
