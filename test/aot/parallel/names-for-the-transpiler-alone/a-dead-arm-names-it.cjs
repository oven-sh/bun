// Guards: the transpiler reads a name under the require as written alone, and in no dead arm.
const flag = process.argv.length > 99 ? 1 : 0;
try {
  console.log(typeof require(false ? "bun:os" : ["bun:os", "path"][flag]).cpus);
} catch (e) {
  console.log(e.code);
}
