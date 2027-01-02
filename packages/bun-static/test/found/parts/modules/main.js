for (const load of [() => import("./weak.js"), () => import("./getter.js")])
  console.log(
    await load().then(
      () => "loaded",
      error => error.name,
    ),
  );
console.log((await import("./counter.js")).next());
if (process.argv.length > 9) console.log(await import("./unused.js"));
