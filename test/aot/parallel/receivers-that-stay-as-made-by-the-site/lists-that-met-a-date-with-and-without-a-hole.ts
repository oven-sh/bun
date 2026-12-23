// A list meets a Date that was made first, and valueOf() parts them again. Only the reads of the dense one rule out a hole.
// STATISTIC: ReadsOfListsWithoutHoles = 2
function itemsOfDense(input: any, isList: boolean) {
  if (!isList) return "";
  const list: number[] = input.valueOf();
  let text = "";
  for (let i = 0; i < list.length; i++) text += list[i] + ";";
  return text;
}
function itemsOfHoley(input: any, isList: boolean) {
  if (!isList) return "";
  const list: number[] = input.valueOf();
  let text = "";
  for (let i = 0; i < list.length; i++) text += list[i] + ";";
  return text;
}
console.log(itemsOfDense(new Date(0), false), itemsOfDense([1, 2, 3].slice().slice().slice(), true));
console.log(itemsOfHoley(new Date(0), false), itemsOfHoley([1, , 3].slice().slice().slice(), true));
