async function* f(y) {
  for (let i = 0; i < 2; i++) {
    console.log((y | 0) + 1);
    const v = y % 256;
    await 0;
    console.log(v !== 0);
  }
}
for await (const x of [f][JSON.parse("0")](JSON.parse("3")));
