//@ runDefault("--collectContinuously=1")

for (let i = 0; i < testLoopCount; i++) {
    const re = new RegExp(`(?<y${i}>\\d+)-(?<m>\\d+)`);
    re.exec("2024-01");
    re.exec("ሴ 99-12");
    re.test("1-2");
    re.test("ሴ 1-2");
}
