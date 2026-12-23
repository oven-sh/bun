const set = new Set();
try {
  for (let n = 0, count = +process.argv[2]; n < count; n++) set.add(n);
} catch (error) {
  console.log(error.name, set.add(1).size > 6e7, (set.clear(), set.add(1).size));
}
