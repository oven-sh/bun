// The build goes through the start of the program to find the texts of patterns, and meets a callee that is undefined.
console.log(new RegExp("a".repeat(process.argv.length)).test("b"));
try {
  Promise.missing();
} catch (error) {
  console.log(error.name);
}
