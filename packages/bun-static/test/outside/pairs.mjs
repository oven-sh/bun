const [map, count] = [new Map(), +process.argv[2]];
try {
  for (let n = 0; n < count; n++) process.argv[3] ? map.getOrInsert(n, n) : map.set(n, n);
} catch (error) {
  console.log(error.name, map.set(1, 2).size > 5e7, (map.clear(), map.set(1, 1).size));
}
