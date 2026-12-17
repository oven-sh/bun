import { finish, same, together } from "../lib.mjs";
import * as React from "react";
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

function work(id) {
  together();
  render(id);
}

await finish(id => new Thread(work, id));
