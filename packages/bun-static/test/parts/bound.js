// Bound functions share their slots until one of those changes.
const show = f => [f.name, f.length, Reflect.ownKeys(f).join()].join(" ");
for (let round = 0; round < 2; round++)
  for (let count = 0; count < 7; count++) {
    const given = Array.from({ length: count }, (_, n) => "given " + n);
    function plain(a, b, c) {
      return new.target ? void (this.all = [...arguments]) : [this, ...arguments];
    }
    const [arrow, long] = [(...all) => all, (a, b, c, d, e, f, g, h, i, j) => [a, e]];
    for (const target of [plain, arrow, long, plain.bind(1, 2), Math.max]) {
      if (round) target.name;
      const [f, g, h] = [0, 1, 2].map(() => target.bind(...given));
      if (!round && target !== Math.max) Object.defineProperty(target, "name", { value: "late" });
      Object.defineProperty(g, "length", { value: 40 });
      (delete h.name, delete h.length);
      for (let n = 0; n < 9; n++) h["k" + n] = n;
      Bun.gc(true);
      console.log(show(f), show(g), show(h), JSON.stringify([f(), g(1, 2), h(1, 2, 3, 4, 5)]));
    }
    const Made = Object.freeze(plain.bind(...given));
    console.log(new Made(1).all.join(), new plain() instanceof Made, new Made() instanceof Made.bind(), show(Made));
  }
