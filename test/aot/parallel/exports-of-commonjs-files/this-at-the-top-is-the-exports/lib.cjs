this.viaThis = function viaThis(n) {
  let work = 0;
  for (let i = 0; i < 2; i++) work = (work + i) | 0;
  return "t" + n;
};
Object.assign(this, { assigned: "a" });
