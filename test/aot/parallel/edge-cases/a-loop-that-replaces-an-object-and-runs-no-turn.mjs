function g() {
  let v = { q: 7 };
  for (let i; i--;) v = {};
  console.log(v);
  if (process.argv[9]) g.apply(null, arguments);
}
g([]);
