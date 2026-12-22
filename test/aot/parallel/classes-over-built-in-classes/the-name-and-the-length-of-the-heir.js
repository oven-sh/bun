// STATISTIC: ImageFunctionsEmitted <= 30
class Tags extends Set {}
class Pairs extends Map {
  constructor(a, b) {
    super();
  }
}
console.log(
  Tags.name,
  Tags.length,
  Pairs.name,
  Pairs.length,
  Object.hasOwn(Tags, "prototype"),
  "from" in class extends Array {},
);
