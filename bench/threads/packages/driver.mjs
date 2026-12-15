// Appended to each case, which defines job(input) and may define build(), share(), adopt(), toJSON() and fromJSON().
// Both pools are started and warmed before the clock, and have two batches in flight for each member.
const env = process.env,
  cores = Number(env.CORES),
  began = performance.now();
const proc = name => readFileSync(`/proc/${name}`, "latin1");
const mainCpu = () => parseInt(proc(`self/task/${process.pid}/schedstat`)) / 1e6;
const allCpu = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1e3;
};
const megabytes = field => parseInt(proc("self/status").split(`${field}:`)[1]) / 1024;

if (VARIANT === "workers" && !Bun.isMainThread) {
  self.onmessage = ({ data }) => {
    if (data.setup) return (adopt ? adopt(data.shared) : build(), postMessage(0));
    const results = data.inputs.map(input => job(input));
    if (data.form === "clone") postMessage(results);
    else if (data.form === "json") postMessage(JSON.stringify(results.map(r => toJSON(r))));
    else {
      const flat = new Int32Array(results.reduce((n, r) => n + r.length + 1, 0));
      let at = 0;
      for (const r of results) {
        flat[at++] = r.length;
        flat.set(r, at);
        at += r.length;
      }
      postMessage(flat, [flat.buffer]);
    }
  };
} else {
  const inputs = JSON.parse(readFileSync(`in/${NAME}.json`, "utf8")),
    isCheck = !!env.CHECK,
    isLight = !!env.LIGHT;
  let checksum = 0,
    consuming = 0,
    next = 0,
    end = 0,
    batch = 1,
    pass;
  const take = () => {
    const list = [];
    while (list.length < batch && next < end) list.push(inputs[next++ % inputs.length]);
    return list;
  };
  const whole = r =>
    JSON.stringify(ArrayBuffer.isView(r) ? Array.from(r) : r, (k, v) => (k === "parentNode" ? v?.nodeName : v));
  const use = (first, results) => {
    const t = performance.now();
    for (const r of results) checksum += isCheck ? crc32(`${first++} ${whole(r)}`) : isLight ? touch(r) : consume(r);
    consuming += performance.now() - t;
  };
  if (VARIANT !== "workers" || adopt) build();
  if (VARIANT === "serial") {
    pass = () => {
      while (next < end)
        use(
          next,
          take().map(input => job(input)),
        );
    };
  } else if (VARIANT === "threads") {
    // Libraries fill tables at their first use, without a lock.
    if (!HAS_STRUCTURE) for (const input of inputs) job(input);
    const requests = new Channel(256),
      replies = new Channel(256);
    const members = [];
    pass = ({ pool }) => {
      while (members.length < pool)
        members.push(
          new Thread(() => {
            try {
              for (let m; (m = requests.receive());)
                replies.send({ first: m.first, results: m.inputs.map(input => job(input)) });
            } finally {
              requests.close();
              replies.close();
            }
          }),
        );
      let open = 0;
      const feed = () => {
        if (next < end) (open++, requests.send({ first: next, inputs: take() }));
      };
      for (let i = 0; i < 2 * pool; i++) feed();
      while (open-- > 0) {
        const m = replies.receive();
        // A job threw, and join() throws it again.
        if (!m) for (const member of members) member.join();
        feed();
        use(m.first, m.results);
      }
    };
  } else {
    const workers = Array.from(
      { length: Number(env.POOL ?? cores) },
      () => new Worker(new URL(WORKER, import.meta.url)),
    );
    await Promise.all(
      workers.map(
        w =>
          new Promise(resolve => {
            w.onerror = e => {
              console.error(e.message);
              process.exit(1);
            };
            w.onmessage = resolve;
            w.postMessage({ setup: true, shared: share() });
          }),
      ),
    );
    const unflatten = flat => {
      const l = [];
      for (let at = 0; at < flat.length; at += flat[at] + 1) l.push(flat.subarray(at + 1, at + 1 + flat[at]));
      return l;
    };
    pass = ({ pool, form }) =>
      new Promise(resolve => {
        let open = 0;
        const feeds = workers.slice(0, pool).map(w => {
          const firsts = [],
            feed = () => {
              if (next < end) (open++, firsts.push(next), w.postMessage({ form, inputs: take() }));
            };
          w.onmessage = ({ data }) => {
            feed();
            use(
              firsts.shift(),
              form === "clone" ? data : form === "json" ? JSON.parse(data).map(r => fromJSON(r)) : unflatten(data),
            );
            if (--open === 0) resolve();
          };
          return feed;
        });
        for (const feed of [...feeds, ...feeds]) feed();
      });
  }
  const setup = performance.now() - began,
    reports = [];
  for (const config of JSON.parse(env.PASSES)) {
    ((checksum = consuming = next = 0), (end = config.size), (batch = config.batch));
    const m = mainCpu(),
      c = allCpu(),
      t = performance.now();
    await pass(config);
    reports.push({
      ...config,
      ms: performance.now() - t,
      main: mainCpu() - m,
      cpu: allCpu() - c,
      consuming,
      checksum,
      setup,
      rss: megabytes("VmHWM"),
    });
  }
  console.log(JSON.stringify(reports));
  process.exit(0);
}
