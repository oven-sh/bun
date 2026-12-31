#[mordant::trusted("calls C")]
#[mordant::leaf]
#[mordant::ensures(true)]
fn scan() {}

#[mordant::ensures(true)]
pub fn scans() {
    scan()
}
