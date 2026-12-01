const { order } = require("./order.ts");
console.log("the body of the cart");
exports.cart = () => "cart with " + order();
