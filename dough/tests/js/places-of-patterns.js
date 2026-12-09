const g = () => {}, o = {}, where = e => /:(\d+:\d+)/.exec(Bun.inspect(e).split("\n").find(l => /^\s+at /.test(l)))[1];
const all = [
  async p => {
    const {
      a,
    } = g();
  },
  async p => {
    const {
      a,
    } = p;
  },
  async p => {
    const {
      a: { b },
    } = o;
  },
  async p => {
    const {
      a,
    } = await p;
  },
  async p => {
    let a;
    ({
      a,
    } = o.x);
  },
  async p => {
    const [a] = g();
  },
  async p => (await g()).a,
  async p => (p = g()).a,
  async p => (p + 1)(),
];
(async () => {
  for (const f of all) await f().catch(e => console.log(where(e), e.message));
})();
