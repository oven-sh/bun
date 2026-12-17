import fs from "node:fs";
import cp from "node:child_process";
const cores = navigator.hardwareConcurrency;
const s = { over:0, n:0, done:0, live:0, peak:0, busy:0, gate:0 };
const get = k => Atomics.load(s,k), add=(k,c=1)=>Atomics.add(s,k,c)+c;
const many=(n,f)=>Array.from({length:n},(_,i)=>new Thread(f,i));
const all=t=>Promise.all(t.map(x=>x.asyncJoin()));
const now=()=>performance.now();
function wall(ms){for(const e=now()+ms;now()<e&&!get("over"););}
function work(ms){let x=1;for(let i=0,n=ms*600000;i<n;i++)x=(Math.imul(x,1103515245)+12345)|0;return x;}
function peak(c){for(let p;(p=get("peak"))<c;)Atomics.compareExchange(s,"peak",p,c);}
async function busy(n=cores){many(n,()=>{add("busy");while(!get("over"));});while(get("busy")<n)await Bun.sleep(1);await Bun.sleep(300);}
const time=async f=>{const t=now();await f();return Math.round(now()-t)+"ms";};
const C={
 async burststream(burst,rate,ms){await busy();const lat=[];const ts=[];const t=now();let i=-burst;while(now()-t<5000){while(i<(now()-t)*rate/1000){i++;const b=now();ts.push(new Thread(()=>{lat.push(now()-b);work(0.05);return Bun.sleep(+ms)}));}await Bun.sleep(1);}await all(ts);lat.sort((a,b)=>a-b);return `total ${Math.round(now()-t)} p50 ${lat[lat.length>>1].toFixed(1)} max ${lat.at(-1).toFixed(0)}`;},
 async share2(n,ms,k){work(5);await busy(+k);return time(()=>all(many(+n,()=>work(+ms))));},
 async sleepmem(n,ms){await busy();return time(()=>all(many(+n,async()=>{const m=new Uint8Array(2<<20);await Bun.sleep(+ms);return m.length})));},
 async sleepfj(n,ms){await busy();let go=1;(async()=>{while(go){await new Thread(()=>{}).asyncJoin();await Bun.sleep(2)}})();await Bun.sleep(50);return time(()=>all(many(+n,async()=>{await Bun.sleep(+ms)})));},
 async two(n){await busy();new Thread(async()=>{let made=0;while(!get("over")){while(made-get("done")<100){new Thread(()=>{wall(20);add("done")});made++}await Bun.sleep(5)}});await Bun.sleep(500);const t=now();new Thread(()=>all(many(+n,()=>{add("n");while(get("n")<n&&!get("over"));})));while(get("n")<n&&now()-t<15000)await Bun.sleep(2);return `${Math.round(now()-t)}ms n=${get("n")}`;},
 async sql(n){const {Database}=require("bun:sqlite");many(+n,()=>{if(get("over"))return;peak(add("live"));const db=new Database(":memory:");db.query("with recursive c(x) as (select 1 union all select x+1 from c where x<500000) select count(*) from c").get();db.close();add("live",-1)});await Bun.sleep(2000);return "";},

 async hurry(n,steps,secs){many(+n,()=>{if(get("over"))return;peak(add("live"));for(let i=0;i<steps&&!get("over");i++)new Thread(work,0.06).join();add("live",-1);add("done")});await Bun.sleep(secs*1000);return "done "+get("done");},
 async hurrymem(n,steps,secs){many(+n,()=>{if(get("over"))return;peak(add("live"));const m=new Uint8Array(400<<10).fill(1);for(let i=0;i<steps&&!get("over");i++)new Thread(work,0.06).join();add("live",-1);add("done");return m.length});await Bun.sleep(secs*1000);return "done "+get("done");},
 async spawns(n){await busy();return time(()=>all(many(+n,()=>Bun.spawn(["sleep","0.1"]).exited)));},
 async poolbusy(n){for(let i=0;i<300;i++)Bun.password.hash("x",{algorithm:"bcrypt",cost:10});return time(async()=>{many(+n,async()=>{const m=new Uint8Array(2<<20);fs.promises.stat("/");add("n");await Bun.sleep(1000);return m.length});while(get("n")<n)await Bun.sleep(1)});},
 async fifo2(n){const d=fs.mkdtempSync(import.meta.dir+"/f");cp.execSync("mkfifo "+d+"/p");const fd=fs.openSync(d+"/p","r+");const r=await time(async()=>{many(+n,()=>{add("n");fs.read(fd,Buffer.alloc(2<<20),0,1,null,()=>{})});while(get("n")<n)await Bun.sleep(1)});fs.writeSync(fd,Buffer.alloc(+n));fs.rmSync(d,{recursive:true});return r;},

 async cal(){work(20);return time(()=>work(10));},
 async holes2(n,bytes,lim=25){const t=now();many(+n,()=>{const m=new Uint8Array(+bytes);add("n");while(get("n")<n&&!get("over"));add("done");return m.length});let k=0;await Bun.sleep(100);while(get("n")<n&&now()-t<lim*1000){new Thread(()=>add("gate"));k++;await Bun.sleep(4);}return `${Math.round(now()-t)}ms started=${get("n")} short=${k} ran=${get("gate")}`;},
 async holes3(pre,n,bytes,lim=25){const t=now();many(+n,()=>{const m=new Uint8Array(+bytes);add("n");while(get("n")<n&&!get("over"));add("done");return m.length});let k=0;await Bun.sleep(100);while(get("n")<n&&now()-t<lim*1000){await Promise.race([all(many(+pre,()=>add("gate"))),Bun.sleep(1000)]);k++;}return `${Math.round(now()-t)}ms started=${get("n")} short=${k} ran=${get("gate")}`;},
 async newc2(k,kind){const job=()=>{if(get("over"))return;const m=new Uint8Array(1<<20);wall(200);return m.length};many(400,job);await Bun.sleep(300);for(let i=0;i<k;i++){new Thread(()=>kind=="idle"?Atomics.wait(s,"over",0):wall(1e9));await Bun.sleep(20);}return time(()=>new Thread(()=>{}).asyncJoin());},
 async stream(rate,ms){await busy();const lat=[];const ts=[];const t=now();let i=0;while(now()-t<4000){while(i<(now()-t)*rate/1000){i++;const b=now();ts.push(new Thread(()=>{lat.push(now()-b);return Bun.sleep(+ms)}));}await Bun.sleep(1);}await all(ts);lat.sort((a,b)=>a-b);return `total ${Math.round(now()-t)} p50 ${lat[lat.length>>1].toFixed(1)} max ${lat.at(-1).toFixed(0)}`;},
 async sleepers2(n,ms){await busy();return time(()=>all(many(+n,i=>Bun.sleep(1+(i*7919)%ms))));},
 async fifo(n,sl){const d=fs.mkdtempSync(import.meta.dir+"/f");cp.execSync("mkfifo "+d+"/p");const fd=fs.openSync(d+"/p","r+");const r=await time(async()=>{many(+n,()=>{add("n");fs.read(fd,Buffer.alloc(1),0,1,null,()=>{})});while(get("n")<n)await Bun.sleep(1)});fs.writeSync(fd,Buffer.alloc(+n));fs.rmSync(d,{recursive:true});return r;},
 async hashlat(n){many(+n,async()=>{await Bun.password.hash("x",{algorithm:"bcrypt",cost:10})});await Bun.sleep(100);return time(()=>all(many(40,()=>Bun.sleep(20))));},
 async lateTrial(sl){await busy();const t=now();many(3,()=>Bun.sleep(+sl));let go=true;const job=()=>{wall(20);add("done")};let made=0;while(now()-t<+sl+500){while(made-get("done")<120){new Thread(job);made++}await Bun.sleep(5);}let first=0;many(8,()=>{if(add("n")==1)first=now();while(get("n")<8&&!get("over"));});while(get("n")<8&&now()-t<75000)await Bun.sleep(2);return `barrier ${Math.round(now()-first)}ms n=${get("n")}`;},
 async deep(d,w,secs){const f=async n=>{if(!n||get("over"))return;peak(add("live",+w));await all(many(+w,()=>f(n-1)));add("live",-w);add("done")};const p=new Thread(f,+d).asyncJoin();await Promise.race([p,Bun.sleep(secs*1000)]);return get("done");},

 async sleepers(n,ms){await busy();return time(()=>all(many(+n,()=>Bun.sleep(+ms))));},
 async syncsleepers(n,ms){await busy();return time(()=>all(many(+n,()=>Bun.sleepSync(+ms))));},
 async blockbarrier(n,bytes){await busy();return time(()=>all(many(+n,()=>{const m=new Uint8Array(+bytes);if(add("n")==n){Atomics.store(s,"gate",1);Atomics.notify(s,"gate");}Atomics.wait(s,"gate",0);return m.length})));},
 async share(n,ms){work(50);await busy();return time(()=>all(many(+n,()=>work(+ms))));},
 async ffi(n,ms){const {dlopen}=require("bun:ffi");const l=dlopen("libc.so.6",{usleep:{args:["u32"],returns:"i32"}});return time(()=>all(many(+n,()=>{peak(add("live"));l.symbols.usleep(ms*1000);add("live",-1)})));},
 async holes(n,bytes,stream,lim=20){const t=now();many(+n,()=>{const m=new Uint8Array(+bytes);add("n");while(get("n")<n&&!get("over"));add("done");return m.length});let k=0;while(get("n")<n&&now()-t<lim*1000){if(+stream){await Promise.race([new Thread(()=>{}).asyncJoin(),Bun.sleep(1000)]);k++}await Bun.sleep(1);}return `${Math.round(now()-t)}ms started=${get("n")} short=${k}`;},
 async garbage(n,mb,lim=20){globalThis.keep=Array.from({length:+mb},()=>new Array(131072).fill(1.5));const t=now();many(+n,()=>{add("n");let o;while(get("n")<n&&!get("over"))o=new Array(20).fill(0);return o});while(get("n")<n&&now()-t<lim*1000)await Bun.sleep(1);return `${Math.round(now()-t)}ms started=${get("n")}`;},
 async newcomers(k,kind){work(50);many(300,()=>get("over")||work(100));await Bun.sleep(300);for(let i=0;i<k;i++){new Thread(()=>kind=="idle"?Atomics.wait(s,"over",0):wall(1e9));await Bun.sleep(20);}return time(()=>new Thread(()=>{}).asyncJoin());},
 async fib(d){const f=async n=>{if(n<2)return n;peak(add("live",2));const a=new Thread(f,n-1),b=new Thread(f,n-2);const r=await Promise.all([a.asyncJoin(),b.asyncJoin()]);add("live",-2);return r[0]+r[1]};return time(()=>new Thread(f,+d).asyncJoin());},
 async tree(d,w){const f=async n=>{if(!n)return;peak(add("live",+w));await all(many(+w,()=>f(n-1)));add("live",-w)};return time(()=>new Thread(f,+d).asyncJoin());},
 async longest(sl,n){work(50);const t=now();let first=0;many(+n,i=>i<200&&i%3==0?Bun.sleep(+sl):wall(50));many(20,()=>{if(add("n")==1)first=now();while(get("n")<20&&!get("over"));});while(get("n")<20&&now()-t<40000)await Bun.sleep(2);return `total ${Math.round(now()-t)} barrier ${Math.round(now()-first)}ms n=${get("n")}`;},
};
const [name,...a]=process.argv.slice(2);
let r;try{r=await C[name](...a)}catch(e){r="ERR "+e.message}
const st=fs.readFileSync("/proc/self/status","utf8");
console.log(process.execPath.slice(-2),name,a.join(" "),"=>",r,"peak",get("peak"),st.match(/VmHWM:\s+(\d+)/)[1]>>10,"MB thr",st.match(/Threads:\s+(\d+)/)[1]);
Atomics.store(s,"over",1);Atomics.notify(s,"over");process.exit(0);
