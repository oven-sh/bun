import * as all from "./outer.mjs";
export const look = () =>
  Object.keys(all).filter(key => key.startsWith("beside")).length + " " + all.beside7 + " " + all.bottom;
