const rows = [];
for (let n = 0; n < +process.argv[2]; n++) rows.push({ x: n + 0.5, y: n / 4, z: -n - 0.5 });
let right = 0;
for (let n = 0; n < rows.length; n++) if (rows[n].x + rows[n].z === 0 && rows[n].y * 4 === n) right++;
console.log(right === rows.length);
