// A literal lies between an instance and the prototype of its class. Its fields hide the value, the method and the accessors that statements put on the prototype later.
// STATISTIC: AssignedMemberChecks >= 4
class Job { cost; constructor(cost) { this.cost = cost; } }
function values(job) { let sum = 0; for (let i = 0; i < 10; i++) sum += job.retries; return sum; }
function calls(job) { let sum = 0; for (let i = 0; i < 10; i++) sum += job.weigh(); return sum; }
function reads(job) { let sum = 0; for (let i = 0; i < 10; i++) sum += job.delay; return sum; }
function stores(job) { for (let i = 0; i < 10; i++) job.fee = 1; return job.cost; }
const special = new Job(1);
Object.setPrototypeOf(special, { __proto__: Job.prototype, retries: 11, weigh() { return 12; }, delay: 13, fee: 0 });
Job.prototype.retries = 1;
Job.prototype.weigh = function () { return 2; };
Object.defineProperty(Job.prototype, "delay", { get() { return 3; } });
Object.defineProperty(Job.prototype, "fee", { set(fee) { this.cost += fee; } });
for (const job of [special, new Job(1)]) console.log(values(job), calls(job), reads(job), stores(job));
