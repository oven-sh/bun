// The loads are not awaited, so each file may run again if it fails. Its calls enter the factories themselves and no copies.
import("./made-by-a-method.cjs").then(({ kinds }) => {
  console.log("kinds", kinds.join());
  import("./stored-later.cjs");
});
