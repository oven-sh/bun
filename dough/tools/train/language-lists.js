// A registry, a pipeline and a scheduler: what programs usually ask of collections, iterators and promises.
let seed = 5,
  sum = 0;
const upTo = n => ((seed = (Math.imul(seed, 48271) + 11) | 0) >>> 9) % n;
const keep = v => void (sum = (sum * 31 + (typeof v === "number" ? v : typeof v === "string" ? v.length : v ? 1 : 0)) | 0);
const often = (n, each) => {
  for (let i = 0; i < n; i++) keep(each(i));
};
const inTurn = async (n, each) => {
  for (let i = 0; i < n; i++) keep(await each(i));
};
const NAMES = "id title owner state width height color parent rank note".split(" "),
  N = 20000;
const row = i => ({ id: i, title: "t" + (i & 15), owner: NAMES[i % 10], state: i % 3 });

function lists() {
  const make = n => Array.from({ length: n }, () => upTo(500)),
    some = make(40),
    rows = Array.from({ length: 30 }, (_, k) => row(upTo(99))),
    halves = some.map(x => x / 2),
    words = rows.map(r => r.owner + r.id);
  often(N, i => {
    const a = some.slice(0, 12);
    a.push(i, 1);
    a.unshift(i);
    a.splice(3, 2, i, i, i);
    a.length = 9;
    a.copyWithin(0, 4);
    a.fill(0, 7);
    return a.shift() + a.pop() + a.reverse()[0] + a.concat(some, 1).length;
  });
  for (const a of [some, halves, words, rows]) {
    often(
      N / 2,
      i =>
        a.indexOf(a[i % 30]) +
        a.lastIndexOf(a[i % 9]) +
        a.includes(i) +
        a.findIndex(x => x === a[7]) +
        a.findLastIndex(x => x === a[2]) +
        !a.find(x => x === i) +
        !a.findLast(x => x === i) +
        !a.at(-2),
    );
    often(
      N / 2,
      i =>
        a.map(x => x).length +
        a.filter((x, k) => k & 1).length +
        a.reduce(n => n + 1, 0) +
        a.reduceRight(n => n + 1, 0) +
        a.some(x => x === i) +
        a.every(x => x !== i) +
        a.flatMap(x => [x, x]).length,
    );
    often(
      N / 2,
      i =>
        a.toReversed().length +
        a.with(i % 30, a[0]).length +
        a.toSpliced(2, 3, a[1]).length +
        [...a, ...a].length +
        Array.from(a).length +
        Array.of(...a).length +
        [a, [a]].flat(2).length,
    );
    often(
      N / 20,
      i =>
        a.toSorted().length +
        a.slice().sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)).length +
        a.join("|").length +
        a.toString().length +
        a.toLocaleString().length,
    );
    often(N / 4, i => {
      let n = 0;
      a.forEach(() => n++);
      for (const x of a) n++;
      for (const [k, x] of a.entries()) n += k;
      for (const k of a.keys()) n -= k;
      for (const x of a.values()) n++;
      for (const k in a) n++;
      return n;
    });
  }
  often(
    N,
    i =>
      new Array(i & 15).fill(i).length +
      Array(3).join("-").length +
      Array.from({ length: 5 }, (_, k) => k * i)[2] +
      Array.from("abc", c => c + i).length +
      [, i, , 2].flat().length +
      Array.prototype.map.call("ab", c => c).length,
  );
  often(
    N / 4,
    i =>
      Object.groupBy(rows, r => r.owner).id?.length +
      Map.groupBy(rows, r => r.state).size +
      rows.toSorted((x, y) => x.id - y.id || x.owner.localeCompare(y.owner))[0].id,
  );
  often(8, () => {
    const thin = [];
    for (let k = 0; k < 20; k++) thin[k * 5000] = k;
    let n = 0;
    thin.forEach(() => n++);
    return n + Object.keys(thin).length;
  });
  often(200, () => make(400).sort((x, y) => x - y)[9] + make(300).map(String).sort()[9]);
}

function registries() {
  const keys = Array.from({ length: 200 }, (_, k) => row(k)),
    by = new Map(),
    seen = new Set(),
    notes = new WeakMap(),
    marked = new WeakSet(),
    odd = new Set([1, 3, 5, 7, 9]),
    low = new Set([1, 2, 3]);
  often(N * 3, i => {
    const k = [i & 255, "k" + (i & 255), keys[i % 200], i / 8, BigInt(i & 15)][i % 5];
    by.set(k, i);
    seen.add(k);
    return by.get(k) + by.has(i) + seen.has(k) + (i % 7 ? 0 : by.delete(k) + seen.delete(k)) + by.size + seen.size;
  });
  often(N, i => {
    const k = i & 1 ? keys[i % 200] : {};
    notes.set(k, i);
    marked.add(k);
    return notes.get(k) + notes.has(keys[0]) + marked.has(k) + (i % 3 ? 0 : notes.delete(k) + marked.delete(k));
  });
  often(
    N,
    i =>
      by.getOrInsert(i & 63, i) +
      by.getOrInsertComputed("c" + (i & 63), () => i) +
      notes.getOrInsert(keys[i % 200], i) +
      notes.getOrInsertComputed(keys[i % 9], () => i),
  );
  often(
    N,
    i =>
      new Map([
        [i, 1],
        ["a", 2],
      ]).size +
      new Set([i, i, 2]).size +
      new Set(low).size +
      new Map(new Map([[1, i]])).size +
      new WeakMap([[by, i]]).has(by) +
      new WeakSet([by]).has(by) +
      !new WeakRef(keys[i % 200]).deref(),
  );
  often(
    N,
    i =>
      odd.union(low).size +
      odd.intersection(low).size +
      odd.difference(low).size +
      odd.symmetricDifference(low).size +
      odd.isSubsetOf(low) +
      odd.isSupersetOf(low) +
      odd.isDisjointFrom(low),
  );
  often(N / 4, i => {
    const m = new Map(keys.slice(0, 12).map(k => [k.id, k])),
      s = new Set(m.keys());
    let n = [...m].length + [...s].length + [...m.values()].length + Array.from(s.entries()).length;
    m.forEach(v => (n += v.id));
    s.forEach(v => (n += v));
    for (const [k, v] of m) n += k;
    for (const v of s) n += v;
    m.clear();
    s.clear();
    return n;
  });
  const gone = new FinalizationRegistry(() => {});
  often(N, i => (gone.register({}, i, keys[i % 200]), i % 5 ? 0 : gone.unregister(keys[i % 200])));
}

function pipelines() {
  function* upward(n) {
    try {
      for (let k = 0; k < n; k++) if (yield k) return -1;
    } finally {
      sum++;
    }
  }
  function* both(n) {
    yield* upward(n);
    yield* [1, 2];
    yield* "ab";
  }
  const byHand = n => ({
    [Symbol.iterator]() {
      let k = 0;
      return { next: () => (k < n ? { value: k++, done: false } : { value: undefined, done: true }), return: () => ({}) };
    },
  });
  often(N, i => {
    let n = 0;
    for (const x of upward(9)) if ((n += x) > (i & 31)) break;
    for (const x of byHand(5)) if (x === i % 7) break;
    const [a, b] = byHand(4),
      [c] = upward(3);
    return n + a + b + c;
  });
  often(
    N,
    i =>
      [...both(4)].length +
      [...byHand(6)].length +
      Array.from(upward(5), x => x).length +
      Math.max(...upward(4)) +
      new Set(upward(4)).size +
      new Map(upward(3).map(x => [x, x])).size,
  );
  often(N, i => {
    const g = upward(5);
    g.next();
    g.next(i & 1);
    try {
      g.throw(i);
    } catch {}
    return upward(2).return(i).value + g.next().done;
  });
  often(
    N,
    i =>
      upward(12)
        .filter(x => x & 1)
        .map(x => x * i)
        .drop(1)
        .take(3)
        .toArray().length +
      upward(6).reduce((a, x) => a + x) +
      upward(3)
        .flatMap(x => [x, x])
        .toArray().length,
  );
  often(
    N,
    i =>
      upward(6).some(x => x > 3) +
      upward(6).every(x => x < 3) +
      upward(6).find(x => x === 4) +
      !upward(3).forEach(keep) +
      Iterator.from(byHand(3)).toArray().length +
      [3, 4]
        .values()
        .map(x => x)
        .next().value +
      Iterator.concat([i], upward(2)).toArray().length +
      Iterator.zip([[i], upward(2)]).toArray().length,
  );
}

async function schedule() {
  async function* ticks(n) {
    try {
      for (let k = 0; k < n; k++) yield await k;
    } finally {
      sum++;
    }
  }
  async function* relay(n) {
    yield* ticks(n);
    yield* [1];
  }
  const soon = async v => v,
    fails = async v => {
      throw v;
    },
    thenable = v => ({ then: done => done(v) });
  await inTurn(
    N,
    async i =>
      (await soon(i)) + (await i) + (await thenable(i)) + (await fails(i).catch(e => e)) + (await new Promise(done => done(soon(i)))),
  );
  await inTurn(N, i =>
    Promise.resolve(i)
      .then(x => x + 1)
      .then(soon)
      .finally(() => {})
      .then(fails)
      .then(null, e => e)
      .catch(keep),
  );
  await inTurn(
    N / 2,
    async i =>
      (await Promise.all([soon(i), i, thenable(2)])).length +
      (await Promise.allSettled([fails(i), i])).length +
      (await Promise.race([soon(i), new Promise(() => {})])) +
      (await Promise.any([fails(1), soon(i)])),
  );
  await inTurn(N / 2, async i => {
    const { promise, resolve } = Promise.withResolvers();
    queueMicrotask(() => resolve(i));
    try {
      await Promise.reject(i);
    } catch {}
    return (await promise) + (await Promise.try(soon, i));
  });
  await inTurn(N / 4, async i => {
    let n = 0;
    for await (const x of relay(5)) if ((n += x) > (i & 15)) break;
    for await (const x of [soon(1), 2]) n += x;
    const g = ticks(3);
    await g.next();
    await g.return(i);
    await g.throw(i).catch(keep);
    return n + (await Array.fromAsync(ticks(3))).length;
  });
  const feed = n => ({
    [Symbol.asyncIterator]() {
      let k = 0;
      return { next: async () => ({ value: k, done: k++ === n }), return: async () => ({}) };
    },
  });
  await inTurn(N / 4, async i => {
    let n = 0;
    for await (const x of feed(6)) if ((n += x) > (i & 15)) break;
    return n;
  });
  await inTurn(N / 4, async i => {
    const all = new AsyncDisposableStack();
    all.defer(soon);
    all.use({ async [Symbol.asyncDispose]() {} });
    await all.disposeAsync();
    return all.disposed;
  });
  await inTurn(
    N / 10,
    i =>
      new Promise(
        done => (clearTimeout(setTimeout(keep, 50)), clearInterval(setInterval(keep, 50)), process.nextTick(() => setImmediate(done, i))),
      ),
  );
}

async function platform() {
  const target = new EventTarget(),
    heard = e => keep(e.type);
  often(N, i => {
    target.addEventListener("a", heard, { once: !(i & 1) });
    target.dispatchEvent(i & 2 ? new Event("a", { cancelable: true }) : new CustomEvent("a", { detail: i }));
    target.removeEventListener("a", heard);
  });
  often(N, i => {
    const c = new AbortController();
    c.signal.addEventListener("abort", heard);
    c.abort(i);
    return (
      c.signal.aborted + AbortSignal.any([c.signal]).aborted + AbortSignal.abort().reason.name + new DOMException("m", "AbortError").code
    );
  });
  often(
    N,
    i =>
      new Blob(["a" + i, new Uint8Array(4)], { type: "text/plain" }).slice(1).size +
      new File(["x"], "n" + i).name +
      new TextDecoder().decode(new TextEncoder().encode("é" + i)) +
      performance.now(),
  );
  often(
    N / 4,
    i =>
      new TransformStream().readable.locked +
      new ReadableStream({ start: c => c.enqueue(i) }).tee().length +
      new WritableStream().getWriter().desiredSize +
      new MessageChannel().port1.close(),
  );
  await inTurn(N / 10, i =>
    new Response(
      new Blob(["x".repeat(99), "y" + i]).stream().pipeThrough(new TransformStream({ transform: (part, c) => c.enqueue(part) })),
    ).text(),
  );
}

for (const part of [lists, registries, pipelines]) part();
schedule()
  .then(platform)
  .then(() => console.log(typeof sum));
