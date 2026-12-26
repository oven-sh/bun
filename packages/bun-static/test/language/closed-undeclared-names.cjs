// A name that sloppy code assigns exists from then on.
function attempt(f) {
  try {
    console.log(f());
  } catch (error) {
    console.log(error.name);
  }
}
early = 1;
function fill() {
  for (key in { x: 1 });
  [left, right] = [early, 2];
}
fill();
const count = process.argv.length;
attempt(() => [key, left, right, typeof late].join());
attempt(() => late);
attempt(() => total++);
attempt(() => (sum += 1));
attempt(() => {
  if (count > 9) late = 1;
  return late;
});
attempt(() => {
  for (late = 0; late < 3; late++);
  return late;
});
attempt(() => typeof late + late);
