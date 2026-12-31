// The environment is copied under both of its names, out of a variable, behind a default, and by Object.assign(). Nothing else of the library is compiled for that.
// STATISTIC: ImageFunctionsEmitted <= 20 Todo on win32: the object is a proxy there, which windowsEnv() of the library makes: 397 functions
const variables = process.env;
const none = {};
const copies = [
  { ...process.env, A: "1" },
  { ...Bun.env, A: "1" },
  { ...variables, A: "1" },
  { ...(process.env ?? none), A: "1" },
  Object.assign({}, process.env, { A: "1" }),
];
for (const copy of copies) console.log(copy.A, Object.keys(copy).length > 1);
console.log(process.env.A === undefined);
