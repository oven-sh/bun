const date = new Date(1e12);
for (const zone of [undefined, "Asia/Tokyo", "America/New_York", "Asia/Tokyo", "UTC"]) {
  if (zone) process.env.TZ = zone;
  const follow = ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"].every(name => {
    const expected = date[name](undefined, { timeZone: process.env.TZ });
    return date[name]() === expected && date[name](undefined, undefined) === expected;
  });
  console.log(follow);
}
