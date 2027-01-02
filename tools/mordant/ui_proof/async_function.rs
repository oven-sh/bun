// An `async` body runs when polled.

#[mordant::ensures(false)] //~ mordant: `async` functions aren't supported
pub async fn later() {}
