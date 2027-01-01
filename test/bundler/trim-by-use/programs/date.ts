const winter = new Date(Date.UTC(2026, 0, 15, 12, 30, 45, 678));
const summer = new Date(2026, 6, 4, 8, 15);
console.log(winter.getHours(), winter.getTimezoneOffset(), summer.getUTCHours(), summer.getTimezoneOffset());
console.log(String(winter), "|", summer.toDateString(), "|", `${summer}`);
console.log(new Date("2026-03-08T02:30:00").toISOString(), Date.parse("Nov 1 2026 01:30"));
console.log(Date().length > 20, JSON.stringify({ winter }), winter.toUTCString());
process.env.TZ = "Asia/Tokyo";
console.log(winter.getHours(), new Date(0).toString());
