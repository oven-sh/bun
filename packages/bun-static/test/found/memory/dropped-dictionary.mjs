// default, default check
// Every other dictionary of the image dies. Its table holds a cell and is cleared, and its neighbors have marked its card.
function make(n) {
  const dictionary = {};
  dictionary["key" + n] = "";
  return dictionary;
}
const all = [0, 1, 2, 3, 4, 5, 6, 7].map(make);
function main(few) {
  for (let n = 0; n < all.length; n++) {
    all[n]["key" + n] = "value " + n * few;
    if (n % 2) all[n] = all[n - 1];
    else ((all[n]["more" + few] = Object.keys(all[n]).join()), delete all[n]["less" + few]);
  }
  const kept = [];
  for (let n = 0; n < 4e6; n++) kept[n % 1e6] = { text: "text " + n, dictionary: all[n % all.length] };
  console.log(kept[3].dictionary["key" + few] === "value " + 2 * few && kept[3].text && "done");
}
main(process.argv.length);
