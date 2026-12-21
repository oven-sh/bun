// Without hot module reloading, import.meta.hot has only the members that Bun gives it. Any other one is undefined, and reading it is no error.
const result = read => {
  try {
    return String(read());
  } catch (error) {
    return error.name;
  }
};

console.log(result(() => import.meta.hot.ours));
console.log(result(() => import.meta.hot?.ours));
console.log(result(() => import.meta.hot["ours"]));
console.log(result(() => import.meta.hot[`ours`]));
console.log(result(() => import.meta["hot"].ours));
console.log(result(() => typeof import.meta.hot.ours));
console.log(result(() => !import.meta.hot.ours));
console.log(result(() => import.meta.hot.ours ?? "nothing"));
console.log(result(() => (import.meta.hot.ours ? "there" : "not there")));
console.log(result(() => import.meta.hot.ours && "there"));
console.log(result(() => import.meta.hot.ours?.("argument")));
console.log(result(() => import.meta.hot?.ours?.("argument")));
console.log(result(() => import.meta.hot.ours?.member));
console.log(result(() => import.meta.hot.ours("argument")));
console.log(result(() => import.meta.hot.ours.member));
console.log(result(() => import.meta.hot.accept()));
console.log(result(() => import.meta.hot.data.ours));

// As Vite's own tests write it.
if (import.meta.hot) import.meta.hot.acceptExports(["a"], () => {});
console.log(typeof import.meta.hot);
