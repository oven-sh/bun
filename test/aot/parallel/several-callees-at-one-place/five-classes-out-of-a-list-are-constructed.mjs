class A {
  constructor(n) {
    this.n = n;
  }
  m() {
    return 1;
  }
}
class B {
  constructor(n) {
    this.n = n;
  }
  m() {
    return 2;
  }
}
class D {
  constructor(n) {
    this.n = n;
  }
  m() {
    return 3;
  }
}
class E {
  constructor(n) {
    this.n = n;
  }
  m() {
    return 4;
  }
}
class F {
  constructor(n) {
    this.n = n;
  }
  m() {
    return 5;
  }
}
const t = [A, B, D, E, F];
const pick = i => (i === 0 ? t[0] : i === 1 ? t[1] : i === 2 ? t[2] : i === 3 ? t[3] : t[4]);
let s = 0;
for (let i = 0; i < 4; i++) s += new (pick(i))(i).n;
console.log(s);
