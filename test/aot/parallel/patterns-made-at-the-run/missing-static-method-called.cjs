// The build runs the file to find its patterns, and comes to a call of a method that a built-in constructor lacks.
const pattern = new RegExp("a".toUpperCase());
try {
  Array.missing();
} catch (error) {
  console.log(error.name, pattern);
}
