require.cache = "cache";
require.extensions = "extensions";
console.log(require.cache, require.extensions);
process.reallyExit = 1;
try {
  process.exit();
} catch (error) {
  console.log(error.message);
}
