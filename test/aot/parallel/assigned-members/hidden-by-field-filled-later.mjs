// An object between an instance and its class's prototype has an empty field under the name of an assigned value. A loop fills the slot in line, which the run time does not hear of.
// STATISTIC: AssignedMemberChecks >= 1
class Job { cost; constructor(cost) { this.cost = cost; } }
function Defaults(retries) { this.rank = 1; if (retries) this.retries = retries; }
Defaults.prototype = Object.create(Job.prototype);
function total(job) { let sum = 0; for (let i = 0; i < 10; i++) sum += job.retries; return sum; }
function fill(list) { for (let i = 0; i < list.length; i++) list[i].retries = 100; }
const special = new Job(1), defaults = new Defaults(0);
Object.setPrototypeOf(special, defaults);
console.log(Object.keys(defaults).join());
fill([new Defaults(3), new Defaults(0), defaults]);
Job.prototype.retries = 1;
console.log(total(special), total(new Job(2)));
