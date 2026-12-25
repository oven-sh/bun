// With so many values across its awaits, the function keeps them in its saved frame. Each pause tests the view again.
// Env: BUN_JSC_useJSThreads=1
// COUNTER: operationAOTPauseBurst >= 400
const word = new Int32Array(new SharedArrayBuffer(8));
const view = new Uint8Array(50_000 + word[0]);
const list = [];
for (let i = 0; i < 50_000; i++) list.push(i & 7);

async function sum(view, list, count) {
  let total = 0;
  const v0 = await word[0], v1 = await word[0], v2 = await word[0], v3 = await word[0], v4 = await word[0];
  const v5 = await word[0], v6 = await word[0], v7 = await word[0], v8 = await word[0], v9 = await word[0];
  const v10 = await word[0], v11 = await word[0], v12 = await word[0], v13 = await word[0], v14 = await word[0];
  const v15 = await word[0], v16 = await word[0], v17 = await word[0], v18 = await word[0], v19 = await word[0];
  const v20 = await word[0], v21 = await word[0], v22 = await word[0], v23 = await word[0], v24 = await word[0];
  const v25 = await word[0], v26 = await word[0], v27 = await word[0], v28 = await word[0], v29 = await word[0];
  const v30 = await word[0], v31 = await word[0], v32 = await word[0], v33 = await word[0], v34 = await word[0];
  const v35 = await word[0], v36 = await word[0], v37 = await word[0], v38 = await word[0], v39 = await word[0];
  for (let i = 0; i < count; i++) total += view.length + list[i];
  await 0;
  return total + view.length + v0 + v1 + v2 + v3 + v4 + v5 + v6 + v7 + v8 + v9 + v10 + v11 + v12 + v13 + v14 + v15
    + v16 + v17 + v18 + v19 + v20 + v21 + v22 + v23 + v24 + v25 + v26 + v27 + v28 + v29 + v30 + v31 + v32 + v33 + v34 + v35 + v36 + v37 + v38 + v39;
}

const thread = new Thread(() => {
  if (!word[1]) return;
  list[0] = 1;
  view.buffer.transfer();
});
let total = 0;
for (let round = 0; round < 20; round++) total += await sum(view, list, 50_000 + word[0]);
console.log(total);
thread.join();
