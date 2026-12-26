const [live, pool, ring] = [[], [], []];
for (let i = 0; i < +process.argv[2]; i++) live.push({ i, list: [i], parent: live[i >> 1] });
for (let n = 0; n < 1500; n++) pool.push([]);
const before = process.cpuUsage().user;
for (let round = 0; round < 70; round++) {
  for (const row of pool) for (let i = 0; i < 3000; i++) row.push(i + 0.5);
  for (let i = 0; i < 1e5; i++) ring[i % 100] = { pair: [i, i], other: ring[(i + 7) % 100]?.pair };
  for (const row of pool) row.length = 300;
}
console.log(process.cpuUsage().user - before, live.length);
