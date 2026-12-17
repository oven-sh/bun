import { OVERLAP, THREADS, joinAll, same, threw, together } from "../lib.mjs";
import React from "react";
import { renderToString } from "react-dom/server";

function render(id) {
  const { createContext, createElement: h, useContext, useMemo, useState } = React;
  const User = createContext("nobody");
  function Row({ n }) {
    const user = useContext(User);
    const [count] = useState(n);
    return h("li", null, useMemo(() => `${user}:${count}`, [user, count]));
  }
  const rows = Array.from({ length: 20 }, (_, n) => n);
  for (let i = 0; i < 400; i++) {
    const user = `user-${id}-${i}`;
    const html = renderToString(h(User.Provider, { value: user }, h("ul", null, rows.map(n => h(Row, { key: n, n })))));
    same("html", html, `<ul>${rows.map(n => `<li>${user}:${n}</li>`).join("")}</ul>`);
  }
}

const meet = () => together(THREADS + 1);

async function work(id) {
  meet();
  render(id);
}

// Main works at the same time as the threads. With THREADS=1 or SERIAL=1 it goes first so that nothing overlaps.
const onMain = async () => (meet(), render("main"));
if (!OVERLAP) await onMain().catch(threw);
const done = joinAll(id => new Thread(() => work(id).catch(threw)));
if (OVERLAP) await onMain().catch(threw);
await done;
console.log("ok");
