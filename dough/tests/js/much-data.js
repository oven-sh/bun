// Literals that hold much data and nothing else, in functions that run more than once.
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join();
const row = i => many(40, j => (i * 7 + j * j) % 10 ** (1 + (j % 4)));
const texts = {
  grid: `[${many(400, i => `[${row(i)}]`)}]`,
  commas: `[${many(400, i => `[${row(i)}, ]`)},\n]`,
  flat: `[${many(400, row)}]`,
  odd: `[${many(400, i => `[${row(i)},0,0x1f,1234567890123,-4,7 ,8,/* c */9,"a",[],{}]`)}]`,
  records: `[${many(900, i => `{id:${i},name:'n${i}',tags:[1,2,${i}],at:{x:${i / 4},y:null},${i % 7 ? "" : "more:true,"}}`)}]`,
  wide: `{${many(3000, i => `k${i}:{v:[${i},${i}]}`)},5:1,"2":[0]}`,
  octal: `[${many(400, i => `[${row(i)},017]`)}]`,
  holes: `[${many(400, i => `[${row(i)},,1]`)}]`,
};
for (const [name, text] of Object.entries(texts)) {
  const make = (0, eval)(`(function () { return ${text}; })`), seen = [];
  for (let k = 0; k < 5; k++) {
    const it = make(), first = Object.values(it).at(-1);
    let h = 0;
    for (const c of JSON.stringify(it)) h = (h * 31 + c.charCodeAt(0)) | 0;
    seen.push(h);
    if (typeof first === "object") (first.x = k), (first[0] = {}), Object.freeze(first);
    it.length = 1;
    it.extra = k;
  }
  console.log(name, text.length > 32768, seen.join());
}
