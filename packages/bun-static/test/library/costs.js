// Each piece of work takes about as long for either input. A copy or a scan too many makes that hundreds of times.

const repeated = (text, count) => text.repeat(count + (process.argv.length >> 9));
let sum = 0;
function timeOf(work, input) {
  const start = performance.now();
  work(input);
  return performance.now() - start;
}
function compare(name, easy, hard, work) {
  console.log(
    name,
    [1, 2, 3].some(() => timeOf(work, hard) < 20 * timeOf(work, easy) + 100),
  );
}

compare("a sum with the end of a growing string", "a", "я", letter => {
  const [box, more, other] = [{ all: repeated(letter, 300) }, repeated(letter, 40), repeated("b", 60)];
  for (let n = 0; n < 30000; n++) {
    box.all += more;
    sum += box.all.indexOf(letter, box.all.length - 5) + (box.all.slice(-40) + other).charCodeAt(99);
  }
});
console.log(sum > 0);
