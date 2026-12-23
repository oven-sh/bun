// An invalid zone leaves the one before it.
// Also with inference.
import { checkpoint, log } from "../system/common.js";

for (const zone of ["Asia/Tokyo", "America/New_York", "Asia/Tokyo", "Europe/Paris"]) process.env.TZ = zone;
checkpoint();
process.env.TZ = "No/Where";
log(new Date(0).getHours());
