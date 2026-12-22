const bag: any = { first: 1 };
bag.late00 = 0;
bag.late01 = 1;
bag.late02 = 2;
bag.late03 = 3;
bag.late04 = 4;
bag.late05 = 5;
bag.late06 = 6;
bag.late07 = 7;
bag.late08 = 8;
bag.late09 = 9;
bag.late10 = 10;
bag.late11 = 11;
bag.late12 = 12;
bag.late13 = 13;
bag.late14 = 14;
bag.late15 = 15;
bag.late16 = 16;
bag.late17 = 17;
bag.late18 = 18;
bag.late19 = 19;
bag.late20 = 20;
bag.late21 = 21;
bag.late22 = 22;
bag.late23 = 23;
bag.late24 = 24;
bag.late25 = 25;
bag.late26 = 26;
bag.late27 = 27;
bag.late28 = 28;
bag.late29 = 29;
bag.late30 = 30;
bag.late31 = 31;
bag.late32 = 32;
bag.late33 = 33;
bag.late34 = 34;
bag.late35 = 35;
bag.late36 = 36;
bag.late37 = 37;
bag.late38 = 38;
bag.late39 = 39;
bag.late40 = 40;
bag.late41 = 41;
bag.late42 = 42;
bag.late43 = 43;
bag.late44 = 44;
bag.late45 = 45;
bag.late46 = 46;
bag.late47 = 47;
bag.late48 = 48;
bag.late49 = 49;
bag.late50 = 50;
bag.late51 = 51;
bag.late52 = 52;
bag.late53 = 53;
bag.late54 = 54;
bag.late55 = 55;
bag.late56 = 56;
bag.late57 = 57;
bag.late58 = 58;
bag.late59 = 59;
bag.late60 = 60;
bag.late61 = 61;
bag.late62 = 62;
bag.late63 = 63;
bag.late64 = 64;
bag.late65 = 65;
bag.late66 = 66;
bag.late67 = 67;
bag.late68 = 68;
bag.late69 = 69;
bag.late70 = 70;
bag.late71 = 71;
function sumOfLast(): number {
  return bag.late66 + bag.late67 + bag.late68 + bag.late69 + bag.late70 + bag.late71;
}
function sumOfLastAgain(): number {
  return bag.late66 * 2 + bag.late67 * 2 + bag.late68 * 2 + bag.late69 * 2 + bag.late70 * 2 + bag.late71 * 2;
}
function sumOfAll(): number {
  return (
    bag.late00 +
    bag.late01 +
    bag.late02 +
    bag.late03 +
    bag.late04 +
    bag.late05 +
    bag.late06 +
    bag.late07 +
    bag.late08 +
    bag.late09 +
    bag.late10 +
    bag.late11 +
    bag.late12 +
    bag.late13 +
    bag.late14 +
    bag.late15 +
    bag.late16 +
    bag.late17 +
    bag.late18 +
    bag.late19 +
    bag.late20 +
    bag.late21 +
    bag.late22 +
    bag.late23 +
    bag.late24 +
    bag.late25 +
    bag.late26 +
    bag.late27 +
    bag.late28 +
    bag.late29 +
    bag.late30 +
    bag.late31 +
    bag.late32 +
    bag.late33 +
    bag.late34 +
    bag.late35 +
    bag.late36 +
    bag.late37 +
    bag.late38 +
    bag.late39 +
    bag.late40 +
    bag.late41 +
    bag.late42 +
    bag.late43 +
    bag.late44 +
    bag.late45 +
    bag.late46 +
    bag.late47 +
    bag.late48 +
    bag.late49 +
    bag.late50 +
    bag.late51 +
    bag.late52 +
    bag.late53 +
    bag.late54 +
    bag.late55 +
    bag.late56 +
    bag.late57 +
    bag.late58 +
    bag.late59 +
    bag.late60 +
    bag.late61 +
    bag.late62 +
    bag.late63 +
    bag.late64 +
    bag.late65 +
    bag.late66 +
    bag.late67 +
    bag.late68 +
    bag.late69 +
    bag.late70 +
    bag.late71
  );
}
console.log(sumOfLast(), sumOfLastAgain(), sumOfAll(), Object.keys(bag).length, Object.keys(bag).slice(60).join());
delete bag.late03;
delete bag.late70;
bag.late70 = "again";
console.log(
  sumOfLast(),
  Object.keys(bag).slice(60).join(),
  JSON.stringify(bag).length,
  "late03" in bag,
  "late70" in bag,
);
