const all = [];
function main() {
  function g(l) {
    let n = 0;
    for (let i = 0; i < l.length; i++) n += l[i].m();
    return n;
  }
  console.log(g(JSON.parse("[]")));
  class E {}
  class C {
    m() {
      return this instanceof E;
    }
  }
  JSON.parse("{}").kept = C;
  all.push(new C());
  console.log(g(all));
}
main();
