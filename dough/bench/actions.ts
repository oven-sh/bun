import { measure } from "./harness.ts";

type State = { readonly count: i32; readonly total: i32; readonly name: string; readonly isOpen: boolean };
type Action = { readonly type: "add"; readonly amount: i32 } | { readonly type: "rename"; readonly name: string } | { readonly type: "toggle" } | { readonly type: "reset" };

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case "add":
      return state.isOpen ? { ...state, count: (state.count + 1) | 0, total: (state.total + action.amount) | 0 } : state;
    case "rename":
      return { ...state, name: action.name };
    case "toggle":
      return { ...state, isOpen: !state.isOpen };
    case "reset":
      return { ...state, count: 0 };
  }
}

const actions: Action[] = [];
let x: i32 = 1;
for (let i = 0; i < 10000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  const kind = (x >>> 16) & 15;
  actions.push(kind < 11 ? { type: "add", amount: x >> 20 } : kind < 13 ? { type: "rename", name: "n" + kind } : kind < 15 ? { type: "toggle" } : { type: "reset" });
}

measure(8, () => {
  let state: State = { count: 0, total: 0, name: "", isOpen: true }, sum = 0;
  for (let round = 0; round < 1000; round++) {
    state = actions.reduce<State>(reduce, state);
    sum += state.count + state.total + state.name.length;
  }
  return sum;
});
