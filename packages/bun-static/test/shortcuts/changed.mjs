import { fresh } from "./show.mjs";

function changed() {
  const calls = [];
  const replaced = [String, Array].flatMap(({ prototype }) =>
    "charAt charCodeAt forEach includes indexOf slice"
      .split(" ")
      .map(name => ({ prototype, name, old: prototype[name] })),
  );
  const source = fresh("(?<x>[c-ea]+)|/");
  for (const { prototype, name } of replaced) prototype[name] = () => calls.push(name);
  const re = new RegExp(new RegExp(source), "g");
  const found = [re.exec("xa").groups.x, "a".replace(re, "[$<x>]"), re.source, re.flags, /b/.test("a")];
  for (const { prototype, name, old } of replaced) prototype[name] = old;
  console.log(found.join(), calls.join());
}

setTimeout(changed);
