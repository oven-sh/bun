const cookie = Bun.Cookie.parse("a=b; Expires=Wed, 21 Oct 2026 07:28:00 GMT");
console.log(
  String((cookie.expires as any).toTemporalInstant()),
  cookie.expires!.toLocaleDateString("de", { timeZone: "UTC" }),
);
