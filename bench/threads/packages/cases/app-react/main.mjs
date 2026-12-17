import { finish, same, together } from "../../lib.mjs";
import { render } from "./render.jsx";

function work(id) {
  const rows = Array.from({ length: 20 }, (_, n) => n);
  together();
  for (let i = 0; i < 400; i++) {
    const user = `user-${id}-${i}`;
    same("html", render(user, rows), `<ul>${rows.map(n => `<li>${user}:${n}</li>`).join("")}</ul>`);
  }
}

await finish(id => new Thread(work, id));
