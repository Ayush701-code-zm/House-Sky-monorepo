/**
 * One-shot E2E probe for agent create, top-up, sale/commission, tree.
 * Cleans up the probe agent + sale afterward.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const Employee = require('../src/models/Employee');
const User = require('../src/models/User');
const AgentTopUp = require('../src/models/AgentTopUp');
const Transaction = require('../src/models/Transaction');
const Commission = require('../src/models/Commission');
const Notification = require('../src/models/Notification');
const Plot = require('../src/models/Plot');
const { getMLMTree, RANK_RULES, calculateEmployeeSalesMetrics } = require('../src/services/mlmEngine');

const API = process.env.SEED_API_URL || 'http://127.0.0.1:5001/api/v1';
const results = [];
const push = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
};

async function main() {
  const loginRes = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env.ADMIN_EMAIL || 'admin@houseandsky.com',
      password: process.env.ADMIN_PASSWORD || 'Admin@123456',
    }),
  });
  const login = await loginRes.json();
  if (!loginRes.ok || !login.token) throw new Error(`login failed: ${login.message || loginRes.status}`);
  const token = login.token;
  const h = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const rootId = String(login.employee.id || login.employee._id);

  const createRes = await fetch(`${API}/employees`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({
      fullName: 'E2E Probe Agent',
      email: 'anandayush155@gmail.com',
      phone: '9999900155',
      password: 'E2E@Test123',
      role: 'AGENT',
      parentId: rootId,
    }),
  });
  const createBody = await createRes.json();
  const emp = createBody.employee;
  push(
    'D create reused contact',
    createRes.ok && emp?.currentRank === 'Advisor',
    `status=${createRes.status} code=${emp?.employeeCode} rank=${emp?.currentRank} msg=${createBody.message || ''}`
  );
  if (!createRes.ok) process.exit(1);
  const empId = String(emp.id || emp._id);

  await mongoose.connect(process.env.MONGODB_URI);
  const before = await Employee.findById(empId).lean();

  const topRes = await fetch(`${API}/agent-topups`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ employeeId: empId, amount: 1111, paymentNote: 'E2E topup' }),
  });
  const topBody = await topRes.json();
  const afterTop = await Employee.findById(empId).lean();
  const salesUnchanged =
    afterTop.selfSalesCount === before.selfSalesCount && afterTop.teamSalesCount === before.teamSalesCount;
  push(
    'A topup no sales change',
    topRes.ok && salesUnchanged,
    `self ${before.selfSalesCount}->${afterTop.selfSalesCount} team ${before.teamSalesCount}->${afterTop.teamSalesCount} email=${topBody.topUp?.emailStatus} inApp=${!!topBody.topUp?.inAppNotifiedAt}`
  );
  push('E in-app notified', !!topBody.topUp?.inAppNotifiedAt, `emailStatus=${topBody.topUp?.emailStatus}`);
  push(
    'E email status recorded',
    ['FAILED', 'SENT', 'NO_EMAIL'].includes(topBody.topUp?.emailStatus),
    `${topBody.topUp?.emailStatus} ${topBody.topUp?.emailError || ''}`
  );

  const plot = await Plot.findOne({ status: 'AVAILABLE' }).lean();
  let tx = null;
  if (!plot) {
    push('B find available plot', false, 'none');
  } else {
    const sellRes = await fetch(`${API}/plots/${plot._id}/status`, {
      method: 'PUT',
      headers: h,
      body: JSON.stringify({
        status: 'SOLD',
        sellerEmployeeId: empId,
        ownerName: 'E2E Buyer',
        paymentMode: 'NET_BANKING',
      }),
    });
    const sellBody = await sellRes.json();
    const afterSale = await Employee.findById(empId).lean();
    push(
      'B sale increments self',
      sellRes.ok && afterSale.selfSalesCount === before.selfSalesCount + 1,
      `status=${sellRes.status} self ${before.selfSalesCount}->${afterSale.selfSalesCount} plotStatus=${sellBody.status}`
    );

    tx = await Transaction.findOne({ plotId: plot._id, status: 'COMPLETED' }).sort({ createdAt: -1 });
    const comms = tx ? await Commission.find({ transactionId: tx._id }) : [];
    const royaltyRows = comms.filter((c) => Number(c.turnoverAmount || 0) > 0);
    const totalPaid = comms.reduce((s, c) => s + Number(c.commissionAmount || 0), 0);
    const amount = Number(tx?.amount || 0);
    const pct = amount ? (totalPaid / amount) * 100 : 0;
    push('C commission rows created', comms.length > 0, `rows=${comms.length} paid=${totalPaid} pct=${pct.toFixed(2)} royalties=${royaltyRows.length}`);
    push('C royalty at most once', royaltyRows.length <= 1, `royaltyRows=${royaltyRows.length}`);
    push('C payout <= 25%', pct <= 25.01, `pct=${pct.toFixed(2)}`);

    if (tx) {
      await Commission.deleteMany({ transactionId: tx._id });
      await Transaction.deleteOne({ _id: tx._id });
      await Employee.findByIdAndUpdate(empId, { $inc: { selfSalesCount: -1 } });
      let cur = await Employee.findById(empId);
      while (cur) {
        await calculateEmployeeSalesMetrics(cur._id);
        cur = cur.parentId ? await Employee.findById(cur.parentId) : null;
      }
      await fetch(`${API}/plots/${plot._id}/status`, {
        method: 'PUT',
        headers: h,
        body: JSON.stringify({ status: 'AVAILABLE' }),
      });
    }
  }

  if (topBody.topUp?._id) {
    await Notification.deleteMany({ 'meta.topUpId': topBody.topUp._id });
    await AgentTopUp.deleteOne({ _id: topBody.topUp._id });
  }
  const empDoc = await Employee.findById(empId);
  if (empDoc) {
    await User.deleteOne({ _id: empDoc.userId });
    await Employee.deleteOne({ _id: empId });
  }

  const tree = await getMLMTree();
  let bad = 0;
  let nodes = 0;
  const walk = (x) => {
    nodes += 1;
    const sum = (x.children || []).reduce((s, c) => s + c.selfSalesCount + c.teamSalesCount, 0);
    if (sum !== x.teamSalesCount) bad += 1;
    const rule = RANK_RULES.find((r) => r.rank === x.currentRank);
    if (rule && (x.selfSalesCount < rule.minSelfSales || x.teamSalesCount < rule.minTeamSales)) bad += 1;
    (x.children || []).forEach(walk);
  };
  walk(tree);
  push('tree consistency', bad === 0, `nodes=${nodes} problems=${bad}`);

  await mongoose.disconnect();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nSummary: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
