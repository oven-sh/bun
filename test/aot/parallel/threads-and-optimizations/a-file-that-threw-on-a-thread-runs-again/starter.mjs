export {};
new Thread(() => {
  import("./early.mjs").then(early => console.log(early.tryToLoad()));
}).join();
