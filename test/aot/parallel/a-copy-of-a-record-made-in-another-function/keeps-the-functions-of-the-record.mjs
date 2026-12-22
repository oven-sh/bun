var flag = 1;
const say = f => {
  let r;
  try {
    r = f();
  } catch (e) {
    r = e.name;
  }
  console.log(String(r));
};
var held = (() => {
  var p = flag
    ? {
        other() {
          return A;
        },
        one: 1,
      }
    : {};
  var A = { two: 2 };
  return p;
})();
say(() => ({ ...held }).of);
say(() => ({ ...held }).other().two);
say(() => {
  const copy = { ...held };
  return copy.other === held.other && copy.other === copy.other;
});
say(() => {
  const copy = { ...held, one: 3 };
  copy.other = 4;
  return copy.one + copy.other + typeof held.other;
});
say(() => Object.keys({ ...held }).join());
const copies = [];
for (let i = 0; i < 3; i++) copies.push({ ...held });
say(() => copies.map(copy => copy.other().two + copy.one).join());
say(() => new Set(copies.map(copy => copy.other)).size);
