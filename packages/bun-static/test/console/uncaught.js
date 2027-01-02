import "../system/common.js";
import { errors } from "./values.js";

const value = [...errors(), "text", 1, null, { message: "m", code: 1 }, [1]].at(+process.env.VALUE);
process.env.REJECTS ? Promise.reject(value) : reportError(value);
