#[mordant::ensures(true)]
fn takes(_units: [(); 1 << 40]) {}

#[mordant::ensures(true)]
pub fn gives() {
    takes([(); 1 << 40]); //~ not supported by `prove`: a constant of type `[(); 1099511627776]`
}
