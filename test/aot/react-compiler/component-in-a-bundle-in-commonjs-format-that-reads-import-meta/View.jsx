// @bun @bun-cjs
(function(exports, require, module, __filename, __dirname, $Bun_import_meta) {const { jsx } = require("react/jsx-runtime");
function View(props) {
  "use memo";
  const label = [props.item.id + ": " + $Bun_import_meta.file];
  return jsx("p", { children: label });
}
console.log(typeof $Bun_import_meta.url);
exports.View = View;
})
