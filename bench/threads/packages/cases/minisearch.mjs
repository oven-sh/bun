import MiniSearch from "minisearch";
const index = new MiniSearch({ fields: ["text"] });
const build = () =>
  JSON.parse(readFileSync("in/paths.json", "utf8")).forEach((p, id) =>
    index.add({ id, text: readFileSync(p, "latin1") }),
  );
const job = q =>
  index
    .search(q, { prefix: true })
    .slice(0, 10)
    .map(r => r.id);
function consume(l) {
  let t = 0;
  for (let i = 0; i < l.length; i++) t += l[i];
  return t;
}
