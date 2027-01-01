const kit = require("kit");
exports.read = () => [typeof kit, Object.keys(kit).sort().join(), typeof kit.default, kit.next(), kit.label].join(" ");
