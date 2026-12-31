// A loop reads a value that a statement has put on the prototype. In one turn the instance gets a literal in between, whose field hides the value.
// STATISTIC: AssignedMemberChecks >= 1
class Job { cost; constructor(cost) { this.cost = cost; } }
Job.prototype.retries = 1;
function Urgent() {}
const urgent = { __proto__: Job.prototype, constructor: Urgent, retries: 100 };
function total(job, turn) {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += job.retries;
    if (i === turn) Object.setPrototypeOf(job, urgent);
    sum += job.retries;
  }
  return sum;
}
console.log(total(new Job(1), -1), total(new Job(2), 5), total(new Job(3), -1));
