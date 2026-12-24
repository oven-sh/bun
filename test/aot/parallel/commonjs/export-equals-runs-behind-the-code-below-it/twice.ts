// @ts-nocheck
const order = ["above"];
export = order.push("first");
order.push("between");
export = (order.push("second"), order);
order.push("below");
