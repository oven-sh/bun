console.log("SAID body");
export const f = () => 1;
export const url = import.meta.url.split("/").pop(),
  path = import.meta.path.split("/").pop(),
  file = import.meta.file,
  main = import.meta.main,
  dir = import.meta.path.startsWith(import.meta.dir + "/"),
  env = typeof import.meta.env,
  fn = import.meta.filename.split("/").pop();
