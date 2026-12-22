function F() {}
class B {
  *[Symbol.iterator]() {
    try {
      for (let i = 0; F.list;)
        switch (i) {
          case 0:
          case 1:
            yield i * X.k;
          default:
        }
    } catch {}
  }
}
class S extends B {}
function count(w) {
  let c = 0;
  for (const y of w) c++;
  console.log(c);
}
try {
  count(new S());
} catch {}
