function* f() {}
(async () => {
  f();
  try {
    (g => {
      while (!g.next().done);
    })(missing());
  } catch (e) {
    console.log(e.name);
  }
})();
