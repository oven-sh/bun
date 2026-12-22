// The field of an object is stored by a method that every turn of a loop calls before it reads the field. Nothing has been stored yet in front of the loop.
class R {
  reset(b) {
    this.b = b;
  }
}
function go(b, n) {
  const r = new R();
  let s = 0;
  for (let k = 0; k < n; k++) {
    r.reset(b);
    for (let i = 0; i < r.b.length; i++) s += r.b[i];
  }
  return s;
}
function F() {}
F.prototype.reset = function (b) {
  this.b = b;
};
function goByFunction(b, n) {
  const r = new F();
  let s = 0;
  for (let k = 0; k < n; k++) {
    r.reset(b);
    for (let i = 0; i < r.b.length; i++) s += r.b[i];
  }
  return s;
}
class InMethod {
  reset(b) {
    this.b = b;
  }
  run(b) {
    let s = 0,
      k = 0;
    do {
      this.reset(b);
      for (let i = 0; i < this.b.length; i++) s += this.b[i];
    } while (++k < 2);
    return s;
  }
}
class InConstructor {
  constructor(b) {
    let s = 0,
      k = 0;
    do {
      this.reset(b);
      for (let i = 0; i < this.b.length; i++) s += this.b[i];
    } while (++k < 2);
    this.s = s;
  }
  reset(b) {
    this.b = b;
  }
}
class Rows {
  reset(rows) {
    this.rows = rows;
  }
}
function goOverRows(rows, n) {
  const r = new Rows();
  let s = 0;
  for (let k = 0; k < n; k++) {
    r.reset(rows);
    for (let i = 0; i < r.rows.length; i++) for (let j = 0; j < r.rows[i].length; j++) s += r.rows[i][j];
  }
  return s;
}
class Inner {
  list;
  constructor(list) {
    this.list = list;
  }
}
class Outer {
  reset(list) {
    this.inner = new Inner(list);
  }
}
function goThroughTwoFields(list, n) {
  const r = new Outer();
  let s = 0;
  for (let k = 0; k < n; k++) {
    r.reset(list);
    for (let i = 0; i < r.inner.list.length; i++) s += r.inner.list[i];
  }
  return s;
}
class View {
  reset(view) {
    this.view = view;
  }
}
function goOverView(view, n) {
  const r = new View();
  let s = 0;
  for (let k = 0; k < n; k++) {
    r.reset(view);
    for (let i = 0; i < r.view.length; i++) s += r.view[i];
  }
  return s;
}
class Store {
  reset(b) {
    this.b = b;
  }
}
function goAndStore(b, n) {
  const r = new Store();
  for (let k = 0; k < n; k++) {
    r.reset(b);
    for (let i = 0; i < r.b.length; i++) r.b[i] += k;
  }
  return b.join();
}
class Never {
  reset(b) {
    this.b = b;
  }
}
function goNever(b, n) {
  const r = new Never();
  let s = 0;
  for (let k = 0; k < n; k++) {
    r.reset(b);
    for (let i = 0; i < r.b.length; i++) s += r.b[i];
  }
  return s;
}
class Declared {
  b;
  reset(b) {
    this.b = b;
  }
}
function goDeclared(b, n) {
  const r = new Declared();
  let s = 0;
  for (let k = 0; k < n; k++) {
    r.reset(b);
    for (let i = 0; i < r.b.length; i++) s += r.b[i];
  }
  return s;
}
console.log(go([1, 2], 2), goByFunction([1, 2], 2), new InMethod().run([1, 2]), new InConstructor([1, 2]).s);
console.log(goOverRows([[1, 2], [3]], 2), goThroughTwoFields([1, 2], 2), goOverView(new Float64Array([1, 2]), 2));
console.log(goAndStore([1, 2], 3), goNever([1, 2], +!JSON.parse("1")), goDeclared([1, 2], 2));
