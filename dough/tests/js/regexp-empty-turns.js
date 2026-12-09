// A loop whose body may always be empty has no use for its minimum.
for (const times of ["+", "*", "{2,}"]) console.log(new RegExp("(?:".repeat(300) + "a?" + (")" + times).repeat(300)).exec("aaab")[0]);
console.log(/(?:(?:a*)*)*b/.test("a".repeat(60)), /(?:|a|ab)+c/.exec("aabc")[0], /(a?)+/.exec("")[1], /(?:(?=a)|b)+/.exec("c"), /(?:a?){2,}?b/.exec("aaab")[0]);
