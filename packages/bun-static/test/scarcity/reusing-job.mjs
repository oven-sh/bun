// The storage of a long list is freed between the slices of a look, and then holds numbers that point into the cells at the start of the heap.
const [rows, lists, numbers] = [[], [], []];
let [turns, sum] = [0, 0];
function step() {
  while (rows.length < 2e4) rows.push({ n: rows.length, tags: [1] });
  lists[turns % 8] = rows.slice(0, 3000 + (turns % 999));
  const words = (numbers[turns % 5] = new Int32Array(6000 + 2 * (turns % 999)));
  for (let n = 0; n < words.length; n += 2) ((words[n] = (64 << 20) + 256 * n + 4), (words[n + 1] = 1));
  sum += numbers[0][1] + lists[0][1].tags[0];
  if (++turns < 3000) setTimeout(step, 0);
  else console.log(sum);
}
setTimeout(step, 0);
