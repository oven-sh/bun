// Bun.dns.getCacheStats only counts the names that the engine looks up, so such a program leaves fetch, WebSocket and Bun.connect with a name to that.
// Spelled: (dns|Dns|DNS)\d*\??\.getCacheStats\b|\bgetCacheStats\b[\w\s,:]*\} = [\w.]*\bdns\d*\b

module.exports = { counts: host => !!host && !$sys.addressBytes(host.replace(/^\[(.*)\]$/, "$1")) };
