// Many async functions in flight at once.
async function load(id: number) {
  await null;
  return { id, tags: [id % 3, id % 5] };
}

async function handle(id: number) {
  const user = await load(id);
  const related = await Promise.all(user.tags.map(tag => load(id + tag)));
  return related.reduce((sum, item) => sum + (item.id % 7), 0);
}

async function connection(id: number, requests: number) {
  let total = 0;
  for (let i = 0; i < requests; i++) total += await handle(id + i);
  return total;
}

async function main(requests: number) {
  const totals = await Promise.all(Array.from({ length: 10000 }, (_, id) => connection(id, requests)));
  console.log(totals.reduce((a, b) => a + b, 0));
}

main(Number(process.argv[2]));
