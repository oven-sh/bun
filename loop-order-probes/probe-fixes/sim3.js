// Model of the loop phase orders. Logical clock in ms. Not Bun: a model to derive orders for designs that are not built.
class Sim {
  constructor(variant) { this.v = variant; this.now = 0; this.log = []; this.imm = []; this.closing = []; this.timers = []; this.pool = []; this.io = []; this.seq = 0; this.late = false; this.polls = 0; this.zeroPolls = 0; }
  L(s) { this.log.push(s); }
  setImmediate(fn) { this.imm.push(fn); }
  setTimeout(fn, ms) { this.timers.push({ due: this.now + Math.max(1, ms), seq: this.seq++, fn }); }
  busy(ms) { this.now += ms; }
  poolWork(fn, dur = 0.1) { this.pool.push({ doneAt: this.now + dur, seq: this.seq++, fn }); }
  ioReady(fn, delay = 0) { this.io.push({ readyAt: this.now + delay, seq: this.seq++, fn }); }
  connect(fn) { this.ioReady(fn, 0); }
  destroy(name = 'close') { if (this.v.closeSlot) this.closing.push(() => this.L(name)); else this.setImmediate(() => this.L(name)); }
  // phases
  tasks() { let n = 0; for (;;) { this.pool.sort((a, b) => a.doneAt - b.doneAt || a.seq - b.seq); const i = this.pool.findIndex(p => p.doneAt <= this.now); if (i < 0) break; const [p] = this.pool.splice(i, 1); p.fn(); n++; } return n; }
  check() { const b = this.imm; this.imm = []; for (const f of b) f(); return b.length > 0; }
  close() { const b = this.closing; this.closing = []; for (const f of b) f(); }
  runTimers() { const now0 = this.now; let fired = false; for (;;) { this.timers.sort((a, b) => a.due - b.due || a.seq - b.seq); if (!this.timers.length || this.timers[0].due > now0) break; const t = this.timers.shift(); t.fn(); fired = true; } return fired; }
  hasDue() { return this.timers.some(t => t.due <= this.now); }
  nextWake(includePool) { let t = Infinity; for (const x of this.timers) t = Math.min(t, x.due); for (const x of this.io) t = Math.min(t, x.readyAt); if (includePool) for (const x of this.pool) t = Math.min(t, x.doneAt); return t; }
  // poll: returns after dispatching ready io. nodePool: also runs pool completions that were done when the wait returned.
  poll(block, nodePool) {
    this.polls++; if (!block) this.zeroPolls++;
    const ready = () => this.io.some(x => x.readyAt <= this.now) || this.pool.some(x => x.doneAt <= this.now);
    if (block && !ready()) { const t = this.nextWake(true); if (t !== Infinity && t > this.now) this.now = t; }
    const at = this.now;
    const ios = this.io.filter(x => x.readyAt <= at).sort((a, b) => a.readyAt - b.readyAt || a.seq - b.seq);
    this.io = this.io.filter(x => x.readyAt > at);
    const pools = nodePool ? this.pool.filter(x => x.doneAt <= at).sort((a, b) => a.doneAt - b.doneAt || a.seq - b.seq) : [];
    if (nodePool) this.pool = this.pool.filter(x => x.doneAt > at);
    const all = [...ios.map(x => ({ t: x.readyAt, seq: x.seq, fn: x.fn })), ...pools.map(x => ({ t: x.doneAt, seq: x.seq, fn: x.fn }))].sort((a, b) => a.t - b.t || a.seq - b.seq);
    for (const x of all) x.fn();
  }
  alive() { return this.imm.length || this.timers.length || this.pool.length || this.io.length || this.closing.length; }
  pendingTasks() { return this.pool.some(x => x.doneAt <= this.now); }
  run(main) { main(this); this.v.loop(this); return this.log.join(','); }
}
const guard = (s, f) => { let n = 0; while (s.alive()) { if (++n > 10000) { s.L('LOOP!'); break; } f(); } };
const V = {
  node: { closeSlot: true, loop: s => { s.runTimers(); guard(s, () => { s.poll(!(s.imm.length || s.closing.length), true); s.check(); s.close(); s.runTimers(); }); } },
  main: { loop: s => guard(s, () => { s.tasks(); s.check(); s.poll(!(s.imm.length || s.pendingTasks())); s.runTimers(); }) },
  pureMove: { loop: s => guard(s, () => { s.tasks(); s.poll(!(s.imm.length || s.pendingTasks())); s.check(); s.runTimers(); }) },
  asWritten: { loop: s => guard(s, () => { const ran = s.tasks() > 0; let cb = false; if (ran) { cb = s.check(); cb = s.runTimers() || cb; } s.poll(!(cb || s.imm.length || s.pendingTasks())); s.check(); s.runTimers(); }) },
  // as-written with main's first turn (entry evaluation counts as a poll phase)
  portFirstMain: { loop: s => { let first = true; guard(s, () => { const ran = s.tasks() > 0 || first; first = false; let cb = false; if (ran) { cb = s.check(); cb = s.runTimers() || cb; } s.poll(!(cb || s.imm.length || s.pendingTasks())); s.check(); s.runTimers(); }); } },
  // candidate 5: rule (b), the first turn discards the tasks-ran flag (Node's first turn)
  hybrid: { loop: s => { let first = true; guard(s, () => { let ran = s.tasks() > 0; if (first) { ran = false; first = false; } let cb = false; if (ran) { cb = s.check(); cb = s.runTimers() || cb; } s.poll(!(cb || s.imm.length || s.pendingTasks())); s.check(); s.runTimers(); }); } },
  // candidate 6: tasks taken when the wait returns, run after the I/O dispatch; close slot; no timers pass before the first poll
  structural: { closeSlot: true, loop: s => guard(s, () => { s.poll(!(s.imm.length || s.closing.length), true); s.check(); s.close(); s.runTimers(); }) },
  hybridClose: { closeSlot: true, loop: s => guard(s, () => { const ran = s.tasks() > 0; let cb = false; if (ran) { cb = s.check(); s.close(); cb = s.runTimers() || cb; } s.poll(!(cb || s.imm.length || s.closing.length || s.pendingTasks())); s.check(); s.close(); s.runTimers(); }) },
  // rule (b) only when no immediate was pending before the tick
  portEmptyOnly: { loop: s => guard(s, () => { const n0 = s.imm.length; const ran = s.tasks() > 0 && n0 === 0; let cb = false; if (ran) { cb = s.check(); cb = s.runTimers() || cb; } s.poll(!(cb || s.imm.length || s.pendingTasks())); s.check(); s.runTimers(); }) },
  // rule (b) as a poll-less pass: return to the caller before polling when it ran a callback (at most once in a row)
  portNoPoll: { loop: s => { let skipped = false; guard(s, () => { const ran = s.tasks() > 0; let cb = false; if (ran) { cb = s.check(); cb = s.runTimers() || cb; } if (cb && !skipped) { skipped = true; return; } skipped = false; s.poll(!(cb || s.imm.length || s.pendingTasks())); s.check(); s.runTimers(); }); } },

  // check-after-poll-port, detector B (mark): pre-pass only when the immediate queue grew since the last timers pass
  portMark: { loop: s => { s.mark = 0; const check = () => { s.mark = 0; return s.check(); }; guard(s, () => { s.tasks(); let cb = false; if (s.imm.length > s.mark) { cb = check(); cb = s.runTimers() || cb; s.mark = s.imm.length; } s.poll(!(cb || s.imm.length || s.pendingTasks())); check(); s.runTimers(); s.mark = s.imm.length; }); } },
  M1_secondPass: { loop: s => guard(s, () => { s.tasks(); s.check(); s.poll(!(s.imm.length || s.pendingTasks())); s.check(); s.runTimers(); }) },
  M3_lateWhenEmpty: { loop: s => guard(s, () => { s.tasks(); s.check(); const n0 = s.imm.length; s.poll(!(n0 || s.pendingTasks())); if (n0 === 0) s.check(); s.runTimers(); }) },
  M7_sticky: { loop: s => guard(s, () => { s.tasks(); if (!s.late) s.check(); const n0 = s.imm.length; s.poll(!(n0 || s.pendingTasks())); if (s.late || n0 === 0) { s.check(); s.late = s.imm.length > 0; } s.runTimers(); }) },
  // detect-and-redo: only when a timer is due right after a poll that queued immediates onto an empty queue
  M9_dueOnly: { loop: s => guard(s, () => { s.tasks(); s.check(); const n0 = s.imm.length; s.poll(!(n0 || s.pendingTasks())); if (n0 === 0 && s.imm.length > 0 && s.hasDue()) s.check(); s.runTimers(); }) },
  M9_dueSticky: { loop: s => guard(s, () => { s.tasks(); if (!s.late) s.check(); const n0 = s.imm.length; s.poll(!(n0 || s.pendingTasks())); if (s.late || (n0 === 0 && s.imm.length > 0 && s.hasDue())) { s.check(); s.late = s.imm.length > 0; } s.runTimers(); }) },
  timersBeforePoll: { loop: s => guard(s, () => { s.tasks(); let cb = s.check(); cb = s.runTimers() || cb; s.poll(!(cb || s.imm.length || s.pendingTasks())); }) },
  deferTimers: { loop: s => { let skipped = false; guard(s, () => { s.tasks(); s.check(); const n0 = s.imm.length; s.poll(!(n0 || s.pendingTasks())); if (s.imm.length > n0 && !skipped) { skipped = true; } else { skipped = false; s.runTimers(); } }); } },
};
const cells = {
  'order.js io: T1+I+busy5': s => s.ioReady(() => { s.setTimeout(() => s.L('timeout'), 1); s.setImmediate(() => s.L('immediate')); s.busy(5); }),
  'close-order.js io: T1+destroy+busy5': s => s.ioReady(() => { s.setTimeout(() => s.L('timeout'), 1); s.destroy(); s.busy(5); }),
  'p1b top: T1+I+busy5': s => { s.setTimeout(() => s.L('timeout'), 1); s.setImmediate(() => s.L('immediate')); s.busy(5); },
  'p4 imm: T1+I2+busy5': s => s.setImmediate(() => { s.setTimeout(() => s.L('timeout'), 1); s.setImmediate(() => s.L('immediate2')); s.busy(5); }),
  'p5 timer: T2+I+busy5': s => s.setTimeout(() => { s.setTimeout(() => s.L('timeout2'), 1); s.setImmediate(() => s.L('immediate')); s.busy(5); }, 1),
  'p6 pool: T1+I+busy5': s => s.poolWork(() => { s.setTimeout(() => s.L('timeout'), 1); s.setImmediate(() => s.L('immediate')); s.busy(5); }),
  'p7 io: pool+T1+busy20': s => s.ioReady(() => { s.poolWork(() => s.L('pool'), 0.5); s.setTimeout(() => s.L('timeout'), 1); s.busy(20); }),
  'p8 pool: connect+I': s => s.poolWork(() => { s.connect(() => s.L('connect')); s.setImmediate(() => s.L('immediate')); }),
  'cc1 io>imm1: T1+imm2+write+busy8; data: immP': s => s.ioReady(() => s.setImmediate(() => { s.L('imm1'); s.setTimeout(() => s.L('timeout'), 1); s.setImmediate(() => s.L('imm2')); s.ioReady(() => { s.L('io'); s.setImmediate(() => s.L('immP')); }); s.busy(8); })),
  'cc2 io: destroy+pool+T1+busy20': s => s.ioReady(() => { s.poolWork(() => s.L('pool'), 0.5); s.setTimeout(() => s.L('timeout'), 1); s.destroy(); s.busy(20); }),
  'cc3 T armed earlier, due in data spin; I': s => { s.ioReady(() => s.setTimeout(() => s.L('timeout'), 6)); s.ioReady(() => { s.setImmediate(() => s.L('immediate')); s.busy(15); }, 2); },
  'c2 imm: T1+destroy+busy5': s => s.ioReady(() => s.setImmediate(() => { s.setTimeout(() => s.L('timeout'), 1); s.destroy(); s.busy(5); })),
  'c3 timer: destroy+I+T2+busy5': s => s.ioReady(() => s.setTimeout(() => { s.destroy(); s.setImmediate(() => s.L('immediate')); s.setTimeout(() => s.L('timeout2'), 1); s.busy(5); }, 1)),
  'c4 io: destroy then I': s => s.ioReady(() => { s.destroy(); s.setImmediate(() => s.L('immediate')); }),
  'c4b io: I then destroy, T1, busy5': s => s.ioReady(() => { s.setImmediate(() => s.L('immediate')); s.destroy(); s.setTimeout(() => s.L('timeout'), 1); s.busy(5); }),
  'timer queues I, socket readable': s => { s.ioReady(() => s.L('io'), 2); s.setTimeout(() => { s.setImmediate(() => s.L('immediate')); s.busy(3); }, 1); },
  'imm arms T1+busy, socket readable': s => s.ioReady(() => s.setImmediate(() => { s.ioReady(() => s.L('io')); s.setTimeout(() => s.L('timeout'), 1); s.busy(5); })),
  'immediate-queue test (hit must be 10)': s => { let hit = 0, ticked = false; const run = () => { if (hit === 0) { s.setTimeout(() => { ticked = true; }, 1); s.busy(20); } if (ticked) return; hit++; s.setImmediate(run); }; for (let i = 0; i < 10; i++) s.setImmediate(run); s.setTimeout(() => s.L('hit=' + hit), 100); },
  'hop: io>immA writes; immB expects recv': s => s.ioReady(() => s.setImmediate(() => { let recv = false; s.ioReady(() => { recv = true; }); s.setImmediate(() => s.L(recv ? 'B-after-recv' : 'B-BEFORE-recv')); })),
  'hop+task: same, a pool task completes between': s => s.ioReady(() => s.setImmediate(() => { let recv = false; s.ioReady(() => { recv = true; }); s.poolWork(() => {}, 0); s.setImmediate(() => s.L(recv ? 'B-after-recv' : 'B-BEFORE-recv')); })),
  'top: immA writes; immB expects recv': s => s.setImmediate(() => { let recv = false; s.ioReady(() => { recv = true; }); s.setImmediate(() => s.L(recv ? 'B-after-recv' : 'B-BEFORE-recv')); }),
  'first turn: io already readable + top-level I': s => { s.ioReady(() => s.L('message')); s.setImmediate(() => s.L('immediate')); },
  'first turn after module-load tasks: io readable + I': s => { s.poolWork(() => {}, 0); s.ioReady(() => s.L('message')); s.setImmediate(() => s.L('immediate')); },
  'io: T1+busy, no immediates (timer latency)': s => s.ioReady(() => { s.setTimeout(() => s.L('timeout'), 1); s.busy(5); s.ioReady(() => s.L('io2'), 0); }),
  'p8 while an io-born immediate chain is alive': s => s.ioReady(() => { let n = 0; const link = () => { if (++n < 4) s.setImmediate(link); }; s.setImmediate(link); s.poolWork(() => { s.connect(() => s.L('connect')); s.setImmediate(() => s.L('immediate')); }, 0.05); s.busy(1); }),
};
Object.assign(cells, {
  'COUNT 100x pool->setImmediate ping-pong': s => { let n = 0; const go = () => s.poolWork(() => s.setImmediate(() => { if (++n < 100) go(); else s.L('done'); }), 0.1); go(); },
  'COUNT 100x timer fires (chain of setTimeout 1)': s => { let n = 0; const go = () => s.setTimeout(() => { if (++n < 100) go(); else s.L('done'); }, 1); go(); },
  'COUNT 100x setImmediate hops': s => { let n = 0; const go = () => s.setImmediate(() => { if (++n < 100) go(); else s.L('done'); }); go(); },
  'COUNT 100x io echo (data cb writes, peer readable 0.1 later)': s => { let n = 0; const go = () => s.ioReady(() => { if (++n < 100) go(); else s.L('done'); }, 0.1); go(); },
  'COUNT 100x io cb -> setImmediate -> write': s => { let n = 0; const go = () => s.ioReady(() => s.setImmediate(() => { if (++n < 100) go(); else s.L('done'); }), 0.1); go(); },
  'COUNT 100x pool round trips (no immediates)': s => { let n = 0; const go = () => s.poolWork(() => { if (++n < 100) go(); else s.L('done'); }, 0.1); go(); },
});
Object.assign(cells, {
  'hop with a due timer: io: T1+busy5+immA writes; immB expects recv': s => s.ioReady(() => { s.setTimeout(() => s.L('timeout'), 1); s.setImmediate(() => { s.L('A'); let recv = false; s.ioReady(() => { recv = true; }); s.setImmediate(() => s.L(recv ? 'B-after-recv' : 'B-BEFORE-recv')); }); s.busy(5); }),
  'io: I then a second io cb in the same poll arms due T': s => { s.ioReady(() => s.setImmediate(() => s.L('immediate'))); s.ioReady(() => { s.setTimeout(() => s.L('timeout'), 1); s.busy(5); }); },
  'early chain alive + io: T1+I+busy5 (mixed)': s => { let n = 0; const link = () => { s.busy(0.0005); if (++n < 12) s.setImmediate(link); }; s.setImmediate(link); s.ioReady(() => { s.setTimeout(() => s.L('timeout'), 1); s.setImmediate(() => s.L('immediate')); s.busy(5); }, 0.001); },
});
Object.assign(cells, {
  'p8 while a late chain (born beside a due timer) is alive': s => s.ioReady(() => { s.setTimeout(() => {}, 1); let n = 0; const link = () => { s.busy(0.02); if (++n < 8) s.setImmediate(link); }; s.setImmediate(link); s.poolWork(() => { s.connect(() => s.L('connect')); s.setImmediate(() => s.L('immediate')); }, 5.05); s.busy(5); }),
  'unref-like: io cb arms T1 (due), nothing else': s => s.ioReady(() => { s.setTimeout(() => s.L('timeout'), 1); s.busy(5); s.L('io-done'); }),
  'pool cb: I + destroy + T1 + busy5': s => s.poolWork(() => { s.setImmediate(() => s.L('immediate')); s.destroy(); s.setTimeout(() => s.L('timeout'), 1); s.busy(5); }),
  'timer cb: T2 due now(busy) + io ready': s => { s.ioReady(() => s.L('io'), 1.5); s.setTimeout(() => { s.setTimeout(() => s.L('timeout2'), 1); s.busy(5); }, 1); },
});


Object.assign(cells, {
  // a timer queues an immediate; a pool callback (task) then starts a connect; node and main run the immediate before the connect is reported
  'N1 timer queues I; then a pool cb starts connect': s => s.ioReady(() => s.setTimeout(() => { s.setImmediate(() => s.L('immediate')); s.poolWork(() => s.connect(() => s.L('connect')), 0.01); s.busy(1); }, 1)),
  // same with the immediate queued by an immediate
  'N1b imm queues I; then a pool cb starts connect': s => s.ioReady(() => s.setImmediate(() => { s.setImmediate(() => s.L('immediate')); s.poolWork(() => s.connect(() => s.L('connect')), 0.01); s.busy(1); })),
  // hop where the task itself queues an immediate
  'N2 hop + a pool cb that queues an immediate between': s => s.ioReady(() => s.setImmediate(() => { let recv = false; s.ioReady(() => { recv = true; }); s.poolWork(() => s.setImmediate(() => {}), 0); s.setImmediate(() => s.L(recv ? 'B-after-recv' : 'B-BEFORE-recv')); })),
  // IPC: channel opened lazily; a message already in the socket is dropped when polled with no listener (node parks it: modelled by nodePending)
  'N3 IPC: timer cb opens channel (send), listener added in setImmediate': s => s.ioReady(() => s.setTimeout(() => { let listener = false; s.ioReady(() => { if (listener || s.v.closeSlot) s.L('delivered'); else s.L('DROPPED'); }); s.setImmediate(() => { listener = true; }); }, 1)),
  'N3b IPC: top level opens channel (send), listener added in setImmediate': s => { let listener = false; s.ioReady(() => { if (listener || s.v.closeSlot) s.L('delivered'); else s.L('DROPPED'); }); s.setImmediate(() => { listener = true; }); },
  'N3c IPC: io cb opens channel (send), listener added in setImmediate': s => s.ioReady(() => { let listener = false; s.ioReady(() => { if (listener || s.v.closeSlot) s.L('delivered'); else s.L('DROPPED'); }); s.setImmediate(() => { listener = true; }); }),
  'N3d IPC: pool cb opens channel (send), listener added in setImmediate': s => s.poolWork(() => { let listener = false; s.ioReady(() => { if (listener || s.v.closeSlot) s.L('delivered'); else s.L('DROPPED'); }); s.setImmediate(() => { listener = true; }); }),
  'N3e IPC: immediate opens channel (send), listener added in setImmediate': s => s.setImmediate(() => { let listener = false; s.ioReady(() => { if (listener || s.v.closeSlot) s.L('delivered'); else s.L('DROPPED'); }); s.setImmediate(() => { listener = true; }); }),
  // pool cb arms a due timer while a socket is readable
  'N4 pool cb: T1+busy5, socket readable': s => s.poolWork(() => { s.ioReady(() => s.L('io')); s.setTimeout(() => s.L('timeout'), 1); s.busy(5); }),
  // clearTimeout from an immediate queued in the same io callback
  'N5 io: T1 + I(clearTimeout) + busy5': s => s.ioReady(() => { let cleared = false; s.setTimeout(() => { if (!cleared) s.L('timeout'); }, 1); s.setImmediate(() => { cleared = true; s.L('immediate'); }); s.busy(5); }),
  // clearImmediate from a due timer armed in the same io callback
  'N6 io: T1(clearImmediate) + I + busy5': s => s.ioReady(() => { let cleared = false; s.setTimeout(() => { cleared = true; s.L('timeout'); }, 1); s.setImmediate(() => { if (!cleared) s.L('immediate'); }); s.busy(5); }),
});
const names = ['node','main','portFirstMain','portMark','asWritten'];
const res = {};
for (const [cell, fn] of Object.entries(cells)) {
  res[cell] = {};
  for (const name of names) { const s = new Sim(V[name]); const out = s.run(fn); res[cell][name] = { out, polls: s.polls, zero: s.zeroPolls }; }
}
const isCount = c => c.startsWith('COUNT');
for (const name of names.slice(1)) {
  let eq = 0, n = 0; const worse = [], better = [], still = [];
  for (const cell of Object.keys(res)) { if (isCount(cell)) continue; n++; const r = res[cell]; const okN = r[name].out === r.node.out; const mainOk = r.main.out === r.node.out; if (okN) eq++; if (okN && !mainOk) better.push(cell); if (!okN && mainOk) worse.push(cell + ' => ' + r[name].out + ' (node/main: ' + r.node.out + ')'); if (!okN && !mainOk) still.push(cell + ' => ' + r[name].out + ' (node: ' + r.node.out + '; main: ' + r.main.out + ')'); }
  console.log('\n== ' + name + ': ' + eq + '/' + n + ' order cells equal node');
  console.log('  fixed vs main (' + better.length + '):'); for (const c of better) console.log('    + ' + c);
  console.log('  WORSE than main (' + worse.length + '):'); for (const c of worse) console.log('    - ' + c);
  console.log('  still unlike node (' + still.length + '):'); for (const c of still) console.log('    ~ ' + c);
}
console.log('\n== poll counts');
for (const cell of Object.keys(res)) if (isCount(cell)) console.log('  ' + cell + ': ' + names.map(n => n + ' ' + res[cell][n].polls + '/' + res[cell][n].zero).join(', '));
