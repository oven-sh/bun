new Thread(async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  const response = await fetch('data:application/json,{"items":[1]}', { signal: controller.signal });
  const { items } = await response.json();
  clearTimeout(timer);
  await new Promise(done => process.nextTick(done));
  await new Promise(done => setTimeout(done, items.length));
});
