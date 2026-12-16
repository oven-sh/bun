// answers: without-library
// # a direct eval that control never reaches evaluates nothing and one that it does reach does: behind a label, in a function declared behind a return, in `finally`, in a generator that is left
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 25 of 25 of 25
// # CHECK-NEXT: exited with 0
function dead(o){ return o; eval("o=1; var leak=1") }
report("after return: " + dead(5));
function label(o){ var a=1; out: { if(o) break out; return a; } eval("a=2"); return a }
report("label: " + [label(0),label(1)]);
function labelIn(o){ var a=1; out: { break out; eval("a=9"); } eval("a+=1"); return a }
report("jumped over, then one: " + labelIn());
function sw(o){ var a=0; switch(o){ case 1: a=1; break; eval("a=7"); case 2: eval("a=2"); break; default: eval("var b=3"); a=b } return a }
report("switch: " + [sw(1),sw(2),sw(3)]);
function behind(){ var a=1; g(); return a; function g(){ eval("a=4") } }
report("function behind return: " + behind());
function behind2(){ var a=1; return g; function g(){ eval("a++"); return a } }
report("handed out: " + behind2()());
function fin(){ var a=1; try { return a } finally { eval("a=5"); report('fin'+a) } }
report("finally: " + fin());
function finOver(){ try { return 1 } finally { return eval("6") } }
report("finally returns: " + finOver());
function cat(){ var a=1; try { throw 1; eval("a=8") } catch(e){ eval("a=3") } return a }
report("catch: " + cat());
function* gen(){ var a=1; try { while(true) yield a } finally { eval("a=6"); report('gen'+a) } }
report("generator: " + (() => { var g=gen(); g.next(); return JSON.stringify(g.return(9)); })());
function* gen2(){ while(true) yield 1; eval("report = null") }
report("generator dead: " + (() => { var g=gen2(); g.next(); return JSON.stringify(g.return(9)); })());
function loop(){ var a=0; while(true){ if(a++>2) break } eval("a+=10"); return a }
report("loop broken: " + loop());
function forever(o){ for(;;){ if(o) return o } eval("o=0") }
report("loop left by return: " + forever(3));
function cont(){ var r=0; for(var i=0;i<3;i++){ continue; eval("r=99") } return r }
report("continue: " + cont());
function iff(){ var a=1; if(false) eval("a=2"); if(true) eval("a+=1"); return a }
report("if: " + iff());
function dow(){ var a=1; do { break; eval("a=2") } while(eval("a=3")); return a }
report("do while: " + dow());
function expr(){ var a=1; return (function(){ return eval("a") })() ; (function(){ eval("a=2") })() }
report("iife: " + expr());
function args(x){ return arguments.length; eval("x") }
report("arguments: " + args(1,2));
function both(a){ if(a) { return a; eval("a=2") } return eval("typeof a") }
report("both: " + [both(1),both(0)]);
function klass(){ var a=1; class C { static { eval("a=7") } } return a; class D { static { eval("a=8") } } }
report("static: " + klass());
function arrow(){ var a=1; var f=()=>{ throw new Error('x'); eval("a=2") }; try{ f() }catch(e){ a=e.message } return a }
report("arrow: " + arrow());
var flag=1; if(flag) eval("flag=2");
report("file: " + flag);
report("end");
