// What lies under `index` of a match (exec) comes out by assign and is used as what it is.
function find(re, text) {
  return re.exec(text);
}
function byForIn(o, name) {
  let found;
  for (const k in o) {
    if (k === name) found = o[k];
  }
  return found;
}
function use(e) {
  return e + 1;
}
const m = /(?<n>a)/.exec("xa");
console.log(use(Object.assign({}, m).index));
