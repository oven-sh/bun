// COUNTER: ObjectsParsedIntoRecords = 64
// COUNTER: ObjectsParsedIntoOrdinaryObjects = 0
interface Row {
  id: number;
  name: string;
  email: string;
  active: boolean;
  score: number;
}
const rows: Row[] = JSON.parse(
  '[{"id":0,"name":"n0","email":"e0@x","active":true,"score":0.25,"createdAt":0},{"id":1,"name":"n1","email":"e1@x","active":false,"score":1.75,"createdAt":1},{"id":2,"name":"n2","email":"e2@x","active":false,"score":3.25,"createdAt":2},{"id":3,"name":"n3","email":"e3@x","active":true,"score":4.75,"createdAt":3},{"id":4,"name":"n4","email":"e4@x","active":false,"score":6.25,"createdAt":4},{"id":5,"name":"n5","email":"e5@x","active":false,"score":7.75,"createdAt":5},{"id":6,"name":"n6","email":"e6@x","active":true,"score":9.25,"createdAt":6},{"id":7,"name":"n7","email":"e7@x","active":false,"score":10.75,"createdAt":7},{"id":8,"name":"n8","email":"e8@x","active":false,"score":12.25,"createdAt":8},{"id":9,"name":"n9","email":"e9@x","active":true,"score":13.75,"createdAt":9},{"id":10,"name":"n10","email":"e10@x","active":false,"score":15.25,"createdAt":10},{"id":11,"name":"n11","email":"e11@x","active":false,"score":16.75,"createdAt":11},{"id":12,"name":"n12","email":"e12@x","active":true,"score":18.25,"createdAt":12},{"id":13,"name":"n13","email":"e13@x","active":false,"score":19.75,"createdAt":13},{"id":14,"name":"n14","email":"e14@x","active":false,"score":21.25,"createdAt":14},{"id":15,"name":"n15","email":"e15@x","active":true,"score":22.75,"createdAt":15},{"id":16,"name":"n16","email":"e16@x","active":false,"score":24.25,"createdAt":16},{"id":17,"name":"n17","email":"e17@x","active":false,"score":25.75,"createdAt":17},{"id":18,"name":"n18","email":"e18@x","active":true,"score":27.25,"createdAt":18},{"id":19,"name":"n19","email":"e19@x","active":false,"score":28.75,"createdAt":19},{"id":20,"name":"n20","email":"e20@x","active":false,"score":30.25,"createdAt":20},{"id":21,"name":"n21","email":"e21@x","active":true,"score":31.75,"createdAt":21},{"id":22,"name":"n22","email":"e22@x","active":false,"score":33.25,"createdAt":22},{"id":23,"name":"n23","email":"e23@x","active":false,"score":34.75,"createdAt":23},{"id":24,"name":"n24","email":"e24@x","active":true,"score":36.25,"createdAt":24},{"id":25,"name":"n25","email":"e25@x","active":false,"score":37.75,"createdAt":25},{"id":26,"name":"n26","email":"e26@x","active":false,"score":39.25,"createdAt":26},{"id":27,"name":"n27","email":"e27@x","active":true,"score":40.75,"createdAt":27},{"id":28,"name":"n28","email":"e28@x","active":false,"score":42.25,"createdAt":28},{"id":29,"name":"n29","email":"e29@x","active":false,"score":43.75,"createdAt":29},{"id":30,"name":"n30","email":"e30@x","active":true,"score":45.25,"createdAt":30},{"id":31,"name":"n31","email":"e31@x","active":false,"score":46.75,"createdAt":31},{"id":32,"name":"n32","email":"e32@x","active":false,"score":48.25,"createdAt":32},{"id":33,"name":"n33","email":"e33@x","active":true,"score":49.75,"createdAt":33},{"id":34,"name":"n34","email":"e34@x","active":false,"score":51.25,"createdAt":34},{"id":35,"name":"n35","email":"e35@x","active":false,"score":52.75,"createdAt":35},{"id":36,"name":"n36","email":"e36@x","active":true,"score":54.25,"createdAt":36},{"id":37,"name":"n37","email":"e37@x","active":false,"score":55.75,"createdAt":37},{"id":38,"name":"n38","email":"e38@x","active":false,"score":57.25,"createdAt":38},{"id":39,"name":"n39","email":"e39@x","active":true,"score":58.75,"createdAt":39},{"id":40,"name":"n40","email":"e40@x","active":false,"score":60.25,"createdAt":40},{"id":41,"name":"n41","email":"e41@x","active":false,"score":61.75,"createdAt":41},{"id":42,"name":"n42","email":"e42@x","active":true,"score":63.25,"createdAt":42},{"id":43,"name":"n43","email":"e43@x","active":false,"score":64.75,"createdAt":43},{"id":44,"name":"n44","email":"e44@x","active":false,"score":66.25,"createdAt":44},{"id":45,"name":"n45","email":"e45@x","active":true,"score":67.75,"createdAt":45},{"id":46,"name":"n46","email":"e46@x","active":false,"score":69.25,"createdAt":46},{"id":47,"name":"n47","email":"e47@x","active":false,"score":70.75,"createdAt":47},{"id":48,"name":"n48","email":"e48@x","active":true,"score":72.25,"createdAt":48},{"id":49,"name":"n49","email":"e49@x","active":false,"score":73.75,"createdAt":49},{"id":50,"name":"n50","email":"e50@x","active":false,"score":75.25,"createdAt":50},{"id":51,"name":"n51","email":"e51@x","active":true,"score":76.75,"createdAt":51},{"id":52,"name":"n52","email":"e52@x","active":false,"score":78.25,"createdAt":52},{"id":53,"name":"n53","email":"e53@x","active":false,"score":79.75,"createdAt":53},{"id":54,"name":"n54","email":"e54@x","active":true,"score":81.25,"createdAt":54},{"id":55,"name":"n55","email":"e55@x","active":false,"score":82.75,"createdAt":55},{"id":56,"name":"n56","email":"e56@x","active":false,"score":84.25,"createdAt":56},{"id":57,"name":"n57","email":"e57@x","active":true,"score":85.75,"createdAt":57},{"id":58,"name":"n58","email":"e58@x","active":false,"score":87.25,"createdAt":58},{"id":59,"name":"n59","email":"e59@x","active":false,"score":88.75,"createdAt":59},{"id":60,"name":"n60","email":"e60@x","active":true,"score":90.25,"createdAt":60},{"id":61,"name":"n61","email":"e61@x","active":false,"score":91.75,"createdAt":61},{"id":62,"name":"n62","email":"e62@x","active":false,"score":93.25,"createdAt":62},{"id":63,"name":"n63","email":"e63@x","active":true,"score":94.75,"createdAt":63}]',
);
class User {
  id: number;
  name: string;
  email: string;
  active: boolean;
  score: number;
  constructor(row: Row) {
    this.id = row.id;
    this.name = row.name;
    this.email = row.email;
    this.active = row.active;
    this.score = row.score;
  }
}
const make = (row: Row): User => new User(row);
function f(t: number): number {
  let s = t & 1;
  for (let i = 0; i < 64; i++) {
    const u = make(rows[i]!);
    s += u.id + u.name.length + (u.active ? 1 : 0) + u.score;
  }
  return s;
}
const n = +process.argv[2]! || 40;
let sum = 0;
for (let t = 0; t < n; t++) sum = (sum + f(t)) % 1000003;
console.log(Math.floor(sum));
