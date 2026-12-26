// @bun
function hashOf(key) {
    switch (typeof key) {
    case "number":
        if ((key | 0) == key)
            return key;
        key = "" + key;
    case "string":
        var h = 0;
        for (var i = 0; i < key.length; ++i)
            h = (((31 * h) | 0) + key.charCodeAt(i)) | 0;
        return h;
    }
    return 0;
}

function find(table, key, hash) {
    var entry = table[hash & (table.length - 1)];
    while (entry && (entry.hash != hash || entry.key != key))
        entry = entry.next;
    return entry;
}

function lookup(table, key) {
    return find(table, key, hashOf(key));
}

function insert(table, key, value) {
    var hash = hashOf(key);
    var index = hash & (table.length - 1);
    table[index] = { key, hash, value, next: table[index] };
}

function sum(table, keys) {
    var result = 0;
    for (var i = 0; i < keys.length; ++i) {
        var entry = lookup(table, keys[i]);
        if (entry)
            result += entry.value;
    }
    return result;
}
noInline(sum);

var table = new Array(128);
var keys = ["seed"];
keys.pop();
for (var i = 0; i < 128; ++i) {
    insert(table, i, i * 2);
    keys.push(i);
}

var expected = 0;
for (var i = 0; i < 128; ++i)
    expected += i * 2;

for (var i = 0; i < testLoopCount / 5; ++i) {
    var result = sum(table, keys);
    if (result !== expected)
        throw new Error("bad result " + result);
}

insert(table, 1.5, 7);
insert(table, "key", 11);
keys.push(1.5, "key", "missing", 2.5);
for (var i = 0; i < Math.max(testLoopCount / 50, 2); ++i) {
    var result = sum(table, keys);
    if (result !== expected + 18)
        throw new Error("bad mixed result " + result);
}
