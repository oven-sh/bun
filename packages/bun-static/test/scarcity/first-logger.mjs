// An object with methods has a class of its own, so it stays a constant.
const lines = () => ({
  all: [],
  add(line) {
    return this.all.push(line);
  },
});
let app = { log: lines() };
setTimeout(() => {
  console.log(app.log.add(process.argv.length));
  app = null;
}, 1);
