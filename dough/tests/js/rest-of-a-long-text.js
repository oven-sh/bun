// Who cuts off what he has read does not copy the rest each time.
for (const unit of ["ab", "a一"]) {
  const text = unit.repeat(2 ** 24);
  let sum = 0;
  for (let at = text.length - 2e6; at < text.length; at += 3) sum += text.slice(at).charCodeAt(0) + text.substring(at - 5000, at).length;
  console.log(sum);
}
