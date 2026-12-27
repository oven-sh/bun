function load(which) {
  return require(which);
}
const name = process.argv.length > 99 ? process.argv[99] : ["no", "such", "module"].join("-");
try {
  load(name);
} catch (error) {
  console.log(error.code, error.name);
}
