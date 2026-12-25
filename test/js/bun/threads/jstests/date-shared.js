//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// Setters of different fields do not undo each other, and no thread leaves the fields of an older time behind.
{
    const date = new Date(Date.UTC(2020, 0, 1));
    const fields = ["Hours", "Minutes", "Seconds", "Milliseconds"];
    inParallel(4, index => {
        const set = date[`setUTC${fields[index]}`];
        const get = date[`getUTC${fields[index]}`];
        for (let i = 0; i < 5000; ++i) {
            set.call(date, i % 20);
            shouldBe(get.call(date), i % 20);
        }
    });
    shouldBe(date.toISOString(), "2020-01-01T19:19:19.019Z");
}

{
    const times = [Date.UTC(1999, 5, 15), Date.UTC(2031, 10, 15), NaN];
    const years = [1999, 2031, NaN];
    const texts = times.map(time => new Date(time).toString());
    const date = new Date(times[0]);
    inParallel(4, index => {
        for (let i = 0; i < 5000; ++i) {
            if (index) {
                assert(years.includes(date.getFullYear()));
                assert(texts.includes(date.toString()));
                continue;
            }
            date.setTime(times[i % 3]);
            shouldBe(date.getFullYear(), years[i % 3]);
        }
    });
}

inParallel(4, index => {
    for (let i = 0; i < 500; ++i) {
        const date = new Date(1970 + 20 * index, i % 12, 1 + i % 28, 12);
        shouldBe(Date.parse(date.toString()), date.getTime());
        shouldBe(date.getMonth(), i % 12);
    }
});
