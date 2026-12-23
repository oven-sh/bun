#![feature(cfg_eval)]

#[mordant::ensures(true)]
#[cfg_eval]
pub fn below() {} //~ a macro changed this after a `mordant` attribute was expanded. Put it above

#[mordant::ensures(true)]
#[cfg_eval]
#[mordant::ensures(true)]
pub fn between() {} //~ a macro changed this after a `mordant` attribute was expanded. Put it above
