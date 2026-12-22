// What says that a CommonJS file was an ES module may be a getter: of a star, of its own, or above it. Plain Bun calls it as any other getter, and does not ask it.
import "./log.cjs";
import star_behind_default, * as all_star_behind_default from "./star-behind-default.cjs";
import stars, * as all_stars from "./stars.cjs";
import star_of_star, * as all_star_of_star from "./star-of-star.cjs";
import helper, * as all_helper from "./helper.cjs";
import own_getter, * as all_own_getter from "./own-getter.cjs";
import hidden_getter, * as all_hidden_getter from "./hidden-getter.cjs";
import inherited, * as all_inherited from "./inherited.cjs";
import instance, * as all_instance from "./instance.cjs";
import throws, * as all_throws from "./throws.cjs";
import inherited_value, * as all_inherited_value from "./inherited-value.cjs";
import replaces, * as all_replaces from "./replaces.cjs";
const shown = value => (typeof value === "object" && value ? "{" + Object.keys(value).join() + "}" : String(value));
console.log("while loading", log.join());
log.length = 0;
for (const [name, byDefault, all] of [
  ["star-behind-default", star_behind_default, all_star_behind_default],
  ["stars", stars, all_stars],
  ["star-of-star", star_of_star, all_star_of_star],
  ["helper", helper, all_helper],
  ["own-getter", own_getter, all_own_getter],
  ["hidden-getter", hidden_getter, all_hidden_getter],
  ["inherited", inherited, all_inherited],
  ["instance", instance, all_instance],
  ["throws", throws, all_throws],
  ["inherited-value", inherited_value, all_inherited_value],
  ["replaces", replaces, all_replaces],
])
  console.log(
    name,
    shown(byDefault),
    Object.keys(all)
      .map(key => key + "=" + shown(all[key]))
      .join(" "),
    log.splice(0).join(),
  );
for (const name of ["star-behind-default", "own-getter", "inherited"]) {
  const again = await {
    "star-behind-default": () => import("./star-behind-default.cjs"),
    "own-getter": () => import("./own-getter.cjs"),
    inherited: () => import("./inherited.cjs"),
  }[name]();
  console.log(name, shown(again.default), log.splice(0).join());
}
