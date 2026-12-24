// Wherever the heap starts, this string has the address that the header of a closure on the stack spells.
function main(size) {
  // The handlers keep these from being inlined.
  const search = () => {
    try {
      return "a".repeat(size).indexOf("b");
    } finally {
      size += 0;
    }
  };
  const collect = () => {
    try {
      Bun.gc(true);
    } finally {
      size += 0;
    }
    return process.memoryUsage.rss();
  };
  for (let n = 0; n < 3; n++) console.log(search(), Math.min(collect(), collect()) < size / 2);
}
main(3e8 * process.argv.length);
