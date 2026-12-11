globalThis.callOnThread = () =>
  new Thread(() => {
    import("./helpers.mjs")
      .then(helpers => helpers.wrap(1))
      .then(console.log, error => console.log(error.name));
  }).join();
