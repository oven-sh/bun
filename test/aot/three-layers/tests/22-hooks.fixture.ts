import { check } from "../src/show";
import { Bus, createStore, useState, useMemo, render, resetHooks, h, toText, type Element } from "../src/store";
import { makeUser, type User } from "../src/models";
const F = "22";
check(F, "bus", () => {
  const bus = new Bus<{ add: number; user: User }>();
  const got: unknown[] = [];
  const off = bus.on("add", function (this: unknown, n, name) {
    got.push([n, name, this === bus]);
  });
  bus.on("add", n => got.push(n * 2));
  bus.on("user", u => got.push(u.name));
  const a = bus.emit("add", 1);
  off();
  const b = bus.emit("add", 2);
  return [a, b, bus.emit("user", makeUser(1)), got, bus.log, bus.count()];
});
check(F, "store", () => {
  type A = { type: "inc"; by: number } | { type: "reset" };
  const store = createStore(
    (state: { n: number; log: string[] }, action: A) =>
      action.type === "inc" ? { n: state.n + action.by, log: [...state.log, action.type] } : { n: 0, log: [] },
    { n: 0, log: [] as string[] },
  );
  const seen: number[] = [];
  const stop = store.subscribe(st => seen.push(st.n));
  store.dispatch({ type: "inc", by: 2 });
  store.dispatch({ type: "inc", by: 3 });
  stop();
  store.dispatch({ type: "reset" });
  return [store.getState(), seen];
});
check(F, "hooks", () => {
  resetHooks();
  let made = 0;
  let set: (n: number | ((old: number) => number)) => void = () => {};
  const Counter = (props: { step: number }) => {
    const [n, setN] = useState(0);
    const doubled = useMemo(() => (made++, n * 2), [n]);
    set = setN;
    return `${n}/${doubled}/${props.step}`;
  };
  const a = render(Counter, { step: 1 });
  set(5);
  const b = render(Counter, { step: 1 });
  const c = render(Counter, { step: 2 });
  set(old => old + 1);
  return [a, b, c, render(Counter, { step: 2 }), made];
});
check(F, "elements", () => {
  const Item = (props: { label: string; children: Array<Element | string> }) =>
    h("li", { class: "item" }, props.label, ...props.children);
  const List = (props: { users: User[] }) =>
    h(
      "ul",
      null,
      ...props.users.map(u =>
        h(Item, { key: String(u.id), label: u.name }, u.roles.length > 1 ? h("b", null, "admin") : ""),
      ),
    );
  const tree = h(List, { users: [1, 2].map(makeUser) });
  return [toText(tree), tree.key, Object.keys(tree.props), typeof tree.type];
});
