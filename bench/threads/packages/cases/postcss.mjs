import postcss from "postcss";
function job(s) {
  const root = postcss.parse(s);
  root.walkComments(c => {
    c.remove();
  });
  root.walkDecls(d => {
    d.raws.before = "";
  });
  return root.toString();
}
const consume = s => Buffer.from(s).length;
