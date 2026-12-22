// STATISTIC: SiteCachedReadsEmitted >= 1
interface Row {
  id: number;
  name: string;
  email: string;
  active: boolean;
  score: number;
}
const sample: Row = { id: 1, name: "a", email: "e", active: true, score: 1 };
if (sample.id !== 1) throw new Error("s");
const rows = JSON.parse(
  '[{"id":0,"name":"n0","email":"e0@x","active":true,"score":0.25},{"id":7,"name":"n1","email":"e1@x","active":false,"score":1.75},{"id":14,"name":"n2","email":"e2@x","active":false,"score":3.25},{"id":21,"name":"n3","email":"e3@x","active":true,"score":4.75},{"id":28,"name":"n4","email":"e4@x","active":false,"score":6.25},{"id":35,"name":"n5","email":"e5@x","active":false,"score":7.75},{"id":42,"name":"n6","email":"e6@x","active":true,"score":9.25},{"id":49,"name":"n7","email":"e7@x","active":false,"score":10.75},{"id":56,"name":"n8","email":"e8@x","active":false,"score":12.25},{"id":63,"name":"n9","email":"e9@x","active":true,"score":13.75},{"id":6,"name":"n10","email":"e10@x","active":false,"score":15.25},{"id":13,"name":"n11","email":"e11@x","active":false,"score":16.75},{"id":20,"name":"n12","email":"e12@x","active":true,"score":18.25},{"id":27,"name":"n13","email":"e13@x","active":false,"score":19.75},{"id":34,"name":"n14","email":"e14@x","active":false,"score":21.25},{"id":41,"name":"n15","email":"e15@x","active":true,"score":22.75},{"id":48,"name":"n16","email":"e16@x","active":false,"score":24.25},{"id":55,"name":"n17","email":"e17@x","active":false,"score":25.75},{"id":62,"name":"n18","email":"e18@x","active":true,"score":27.25},{"id":5,"name":"n19","email":"e19@x","active":false,"score":28.75},{"id":12,"name":"n20","email":"e20@x","active":false,"score":30.25},{"id":19,"name":"n21","email":"e21@x","active":true,"score":31.75},{"id":26,"name":"n22","email":"e22@x","active":false,"score":33.25},{"id":33,"name":"n23","email":"e23@x","active":false,"score":34.75},{"id":40,"name":"n24","email":"e24@x","active":true,"score":36.25},{"id":47,"name":"n25","email":"e25@x","active":false,"score":37.75},{"id":54,"name":"n26","email":"e26@x","active":false,"score":39.25},{"id":61,"name":"n27","email":"e27@x","active":true,"score":40.75},{"id":4,"name":"n28","email":"e28@x","active":false,"score":42.25},{"id":11,"name":"n29","email":"e29@x","active":false,"score":43.75},{"id":18,"name":"n30","email":"e30@x","active":true,"score":45.25},{"id":25,"name":"n31","email":"e31@x","active":false,"score":46.75},{"id":32,"name":"n32","email":"e32@x","active":false,"score":48.25},{"id":39,"name":"n33","email":"e33@x","active":true,"score":49.75},{"id":46,"name":"n34","email":"e34@x","active":false,"score":51.25},{"id":53,"name":"n35","email":"e35@x","active":false,"score":52.75},{"id":60,"name":"n36","email":"e36@x","active":true,"score":54.25},{"id":3,"name":"n37","email":"e37@x","active":false,"score":55.75},{"id":10,"name":"n38","email":"e38@x","active":false,"score":57.25},{"id":17,"name":"n39","email":"e39@x","active":true,"score":58.75},{"id":24,"name":"n40","email":"e40@x","active":false,"score":60.25},{"id":31,"name":"n41","email":"e41@x","active":false,"score":61.75},{"id":38,"name":"n42","email":"e42@x","active":true,"score":63.25},{"id":45,"name":"n43","email":"e43@x","active":false,"score":64.75},{"id":52,"name":"n44","email":"e44@x","active":false,"score":66.25},{"id":59,"name":"n45","email":"e45@x","active":true,"score":67.75},{"id":2,"name":"n46","email":"e46@x","active":false,"score":69.25},{"id":9,"name":"n47","email":"e47@x","active":false,"score":70.75},{"id":16,"name":"n48","email":"e48@x","active":true,"score":72.25},{"id":23,"name":"n49","email":"e49@x","active":false,"score":73.75},{"id":30,"name":"n50","email":"e50@x","active":false,"score":75.25},{"id":37,"name":"n51","email":"e51@x","active":true,"score":76.75},{"id":44,"name":"n52","email":"e52@x","active":false,"score":78.25},{"id":51,"name":"n53","email":"e53@x","active":false,"score":79.75},{"id":58,"name":"n54","email":"e54@x","active":true,"score":81.25},{"id":1,"name":"n55","email":"e55@x","active":false,"score":82.75},{"id":8,"name":"n56","email":"e56@x","active":false,"score":84.25},{"id":15,"name":"n57","email":"e57@x","active":true,"score":85.75},{"id":22,"name":"n58","email":"e58@x","active":false,"score":87.25},{"id":29,"name":"n59","email":"e59@x","active":false,"score":88.75},{"id":36,"name":"n60","email":"e60@x","active":true,"score":90.25},{"id":43,"name":"n61","email":"e61@x","active":false,"score":91.75},{"id":50,"name":"n62","email":"e62@x","active":false,"score":93.25},{"id":57,"name":"n63","email":"e63@x","active":true,"score":94.75}]',
) as unknown as Row[];
class User {
  id: number;
  score: number;
  constructor(r: any) {
    this.id = r.id;
    this.score = r.score;
  }
}
class Admin extends User {
  name: string;
  constructor(r: any) {
    super(r);
    this.name = r.name;
  }
}
function f(t: number): number {
  let s = t & 1;
  for (let i = 0; i < 64; i++) {
    const u = new Admin(rows[i]!);
    s += u.id + u.score + u.name.length;
  }
  return s;
}
const n = +(process.argv[2] ?? 3);
let sum = 0;
for (let t = 0; t < n; t++) sum = (sum + f(t)) % 1000003;
console.log(Math.floor(sum));
