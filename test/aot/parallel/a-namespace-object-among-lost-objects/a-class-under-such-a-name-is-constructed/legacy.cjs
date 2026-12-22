exports[["Ma", "ker"].join("")] = function Maker() {
  let work = 0;
  for (let i = 0; i < 2; i++) work = (work + i) | 0;
  this.tag = "t" + work;
};
