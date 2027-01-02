const all = [];
for (let n = 0; n < +process.argv[2]; n++) all.push(new Uint8Array(600 + (n % 7)));
console.log(all.length);
