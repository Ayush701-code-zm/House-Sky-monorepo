/**
 * Demo of the House & Sky Business Promotion Plan. Every member is created as
 * Advisor, given plot sales, then evaluated bottom-up by the rank engine, so
 * each rank in the tree is earned rather than assigned.
 *
 * Usage: node scripts/seedRankDemoFlow.js
 * Needs the API running locally. Admin login: ADMIN_EMAIL / ADMIN_PASSWORD.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Employee = require('../src/models/Employee');

const API = process.env.SEED_API_URL || 'http://127.0.0.1:5001/api/v1';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@houseandsky.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@123456';
const PASSWORD = 'Demo@123456';

// self = plots sold personally; team = every plot sold below that person,
// computed by the engine. Comments show the team total each node should reach.
// Core Member needs 2 Sales Directors in the downline: one per main leg.
const n = (key, name, self, expect, children = []) => ({ key, name, self, expect, children });
const TREE = n('core', 'Aarav Sharma', 5, 'Core Member', [                         // team 500
  n('sd1', 'Vikram Singh', 130, 'Sales Director', [                                // team 100
    n('ssm1', 'Neha Gupta', 10, 'Senior Sales Manager', [                          // team 50
      n('sm1', 'Rohan Mehta', 6, 'Sales Manager', [                                // team 20
        n('bdm1', 'Priya Nair', 4, 'Business Development Manager', [               // team 11
          n('stl1', 'Karan Joshi', 3, 'Senior Team Leader', [                      // team 4
            n('adv1', 'Amit Verma', 2, 'Advisor'),
            n('adv2', 'Pooja Iyer', 2, 'Advisor'),
          ]),
          n('tl1', 'Sneha Reddy', 2, 'Team Leader', [                              // team 2
            n('adv3', 'Deepak Rao', 2, 'Advisor'),
          ]),
        ]),
        n('adv4', 'Manish Jain', 5, 'Advisor'),
      ]),
      n('tl2', 'Ritu Malhotra', 4, 'Team Leader', [                                // team 3
        n('adv5', 'Kavya Menon', 3, 'Advisor'),
      ]),
      n('stl2', 'Arjun Bose', 12, 'Senior Team Leader', [                          // team 5
        n('adv6', 'Ishaan Das', 5, 'Advisor'),
      ]),
    ]),
    n('bdm2', 'Simran Kaur', 25, 'Business Development Manager', [                // team 10
      n('adv7', 'Tanvi Shah', 6, 'Advisor'),
      n('adv8', 'Yash Patil', 4, 'Advisor'),
    ]),
    n('adv9', 'Rakesh Yadav', 5, 'Advisor'),
  ]),
  n('sd2', 'Rahul Kapoor', 130, 'Sales Director', [                                // team 105
    n('sm2', 'Anjali Desai', 20, 'Sales Manager', [                                // team 22
      n('adv10', 'Nikhil Arora', 12, 'Advisor'),
      n('adv11', 'Meera Pillai', 10, 'Advisor'),
    ]),
    n('ssm2', 'Suresh Chauhan', 8, 'Senior Sales Manager', [                       // team 55
      n('adv12', 'Divya Saxena', 30, 'Advisor'),
      n('adv13', 'Kunal Verma', 25, 'Advisor'),
    ]),
  ]),
  n('stl3', 'Harsh Vardhan', 30, 'Senior Team Leader', [                           // team 5
    n('adv14', 'Bhavna Kulkarni', 5, 'Advisor'),
  ]),
]);

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${data?.message || ''}`);
  return data;
}

async function createTree(node, parentId, depth, legNumber, ctx, out) {
  const tag = ctx.tag;
  const res = await api('POST', '/employees', {
    token: ctx.token,
    body: {
      fullName: node.name,
      email: `${node.key}.${tag}@demo.houseandsky.local`,
      phone: `9${String(ctx.phoneBase + out.length).padStart(9, '0')}`,
      password: PASSWORD,
      role: 'AGENT',
      parentId,
      legNumber,
    },
  });
  const emp = res.employee;
  const id = String(emp.id || emp._id);
  out.push({ ...node, id, code: emp.employeeCode, depth, createdRank: emp.currentRank });
  const kids = node.children || [];
  for (let i = 0; i < kids.length; i += 1) {
    await createTree(kids[i], id, depth + 1, i + 1, ctx, out);
  }
}

async function main() {
  const login = await api('POST', '/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  const token = login.token;
  const rootId = String(login.employee.id || login.employee._id);
  const ctx = { token, tag: Date.now().toString().slice(-6), phoneBase: Number(Date.now().toString().slice(-8)) };

  const members = [];
  await createTree(TREE, rootId, 0, 1, ctx, members);
  console.log(`Created ${members.length} members, all as: ${[...new Set(members.map((m) => m.createdRank))].join(', ')}`);

  await mongoose.connect(process.env.MONGODB_URI);
  for (const m of members) {
    await Employee.findByIdAndUpdate(m.id, { selfSalesCount: m.self, joiningDate: new Date() });
  }

  // Deepest first, so Sales Directors exist before Core Member is checked.
  const ordered = [...members].sort((a, b) => b.depth - a.depth);
  for (const m of ordered) {
    const result = await api('POST', `/employees/${m.id}/evaluate-rank`, { token });
    m.rank = result.currentRank;
    m.team = result.metrics.teamSalesCount;
    m.qualified = result.qualified;
    m.rate = result.commissionRate;
  }
  await mongoose.disconnect();

  // The admin heads the tree and is ranked by the same rules as everyone else.
  const rootResult = await api('POST', `/employees/${rootId}/evaluate-rank`, { token });
  console.log(
    `\nTree head ${login.employee.employeeCode || ''}: self ${rootResult.metrics.selfSalesCount}, team ${rootResult.metrics.teamSalesCount} -> ${rootResult.currentRank} (${rootResult.commissionRate}%)`
  );

  console.log('\nCode      Name             Self  Team  Earned rank                    Rate  Check');
  for (const m of members) {
    const ok = m.rank === m.expect ? 'OK' : `EXPECTED ${m.expect}`;
    console.log(
      `${m.code.padEnd(9)} ${('  '.repeat(m.depth) + m.name).padEnd(22)} ${String(m.self).padStart(4)}  ${String(m.team).padStart(4)}  ${m.rank.padEnd(30)} ${String(m.rate).padStart(3)}%  ${ok}`
    );
  }
  const failed = members.filter((m) => m.rank !== m.expect);
  console.log(failed.length ? `\n${failed.length} rank(s) did not match.` : '\nAll ranks earned as expected.');
  console.log(`Agent password: ${PASSWORD}`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
