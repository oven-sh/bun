// Emphasis that is never closed: every attempt looks for a partner of its own and finds none.
// With the JIT on, this measures the JIT. For Yarr's flat program, which runs run-time patterns in ahead-of-time compiled programs, set JSC_useRegExpJIT=0 and JSC_useRegExpImageMode=1 on every VM.
(function() {
    const subject = "*b".repeat(4000) + " ";
    const pattern = new RegExp("(\\*\\*|__|\\*|_)(.+?)\\1(?!\\w)", "g");
    const actual = subject.replace(pattern, "x").length;
    if (actual !== 8001)
        throw new Error("bad result: " + actual);
})();
