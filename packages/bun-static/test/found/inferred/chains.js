let count = process.argv.length >> 9;
class C {
  #hidden(n) {
    return [this === c, n];
  }
  m(n) {
    return [this === c, n];
  }
  make() {
    return n => n;
  }
  static call = v => (v?.#hidden)(count++, (c?.m)());
}
const c = new C();
for (const v of [undefined, {}, c])
  for (const f of [
    C.call,
    v => (v?.m)(count++, (c?.m)()),
    v => (v?.make())(count++, (c?.m)()),
    v => (v?.m.call)(v, (v?.m)(count++)),
  ])
    try {
      console.log(String(f(v)), count);
    } catch (error) {
      console.log(error.name, count);
    }
