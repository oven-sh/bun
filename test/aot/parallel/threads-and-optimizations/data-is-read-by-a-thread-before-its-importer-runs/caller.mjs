globalThis.callOnThread = () =>
  new Thread(() => {
    import("./reader.mjs").then(reader => console.log(reader.read()));
  }).join();
