/**
 * Sequential end-to-end flow checks (one after another).
 * Usage: node scripts/flowCheckSequential.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const mongoose = require('mongoose');
const Employee = require('../src/models/Employee');
const User = require('../src/models/User');
const AgentTopUp = require('../src/models/AgentTopUp');
const Transaction = require('../src/models/Transaction');
const Commission = require('../src/models/Commission');
const Notification = require('../src/models/Notification');
const Plot = require('../src/models/Plot');
const {
  getMLMTree,
  RANK_RULES,
  calculateEmployeeSalesMetrics,
  evaluateAndUpgradeRank,
  isRankQualified,
  countSeniorSalesDirectors,
  refreshUplineRanks,
} = require('../src/services/mlmEngine');

const API = process.env.SEED_API_URL || 'http://127.0.0.1:5001/api/v1';
const LOG = '/Users/ayushanand/Developer/Autoroma-perume/.cursor/debug-e67702.log';
const results = [];

function log(flow, hypothesisId, message, data) {
  fs.appendFileSync(
    LOG,
    `${JSON.stringify({
      sessionId: 'e67702',
      runId: 'flow-check',
      flow,
      hypothesisId,
      location: 'flowCheckSequential.js',
      message,
      data,
      timestamp: Date.now(),
    })}\n`
  );
}

function push(flow, name, ok, detail) {
  results.push({ flow, name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${flow}] ${name}: ${detail}`);
  log(flow, name, ok ? 'PASS' : 'FAIL', { detail });
}

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function treeIdentity() {
  const tree = await getMLMTree();
  let bad = 0;
  let nodes = 0;
  const walk = (x) => {
    nodes += 1;
    const sum = (x.children || []).reduce((s, c) => s + c.selfSalesCount + c.teamSalesCount, 0);
    if ((x.children || []).length && sum !== x.teamSalesCount) bad += 1;
    (x.children || []).forEach(walk);
  };
  if (tree) walk(tree);
  return { bad, nodes };
}

async function main() {
  console.log('\n=== FLOW 1: Create agent (shared contact → Advisor) ===');
  const { res: loginRes, data: login } = await api('POST', '/auth/login', {
    body: {
      email: process.env.ADMIN_EMAIL || 'admin@houseandsky.com',
      password: process.env.ADMIN_PASSWORD || 'Admin@123456',
    },
  });
  if (!loginRes.ok || !login.token) throw new Error(`login failed: ${login.message || loginRes.status}`);
  const token = login.token;
  const rootId = String(login.employee.id || login.employee._id);

  const phone = `9${String(Date.now()).slice(-9)}`;
  const { res: createRes, data: createBody } = await api('POST', '/employees', {
    token,
    body: {
      fullName: 'FlowCheck Probe',
      email: 'anandayush155@gmail.com',
      phone,
      password: 'Flow@Test123',
      role: 'AGENT',
      parentId: rootId,
    },
  });
  const emp = createBody.employee;
  const empId = emp ? String(emp.id || emp._id) : null;
  push(
    'F1',
    'create reused email → Advisor',
    createRes.ok && emp?.currentRank === 'Advisor',
    `status=${createRes.status} code=${emp?.employeeCode} rank=${emp?.currentRank} msg=${createBody.message || ''}`
  );
  if (!empId) {
    console.log('\nStopped: create failed');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGODB_URI);
  const before = await Employee.findById(empId).lean();

  console.log('\n=== FLOW 2: Top-up (no sales + notify) ===');
  const { res: topRes, data: topBody } = await api('POST', '/agent-topups', {
    token,
    body: { employeeId: empId, amount: 2222, paymentNote: 'FlowCheck topup' },
  });
  const afterTop = await Employee.findById(empId).lean();
  const salesUnchanged =
    afterTop.selfSalesCount === before.selfSalesCount && afterTop.teamSalesCount === before.teamSalesCount;
  push(
    'F2',
    'topup does not change sales',
    topRes.ok && salesUnchanged,
    `self ${before.selfSalesCount}->${afterTop.selfSalesCount} team ${before.teamSalesCount}->${afterTop.teamSalesCount}`
  );
  push('F2', 'in-app notify set', !!topBody.topUp?.inAppNotifiedAt, `inApp=${!!topBody.topUp?.inAppNotifiedAt}`);
  push(
    'F2',
    'email status recorded',
    ['FAILED', 'SENT', 'NO_EMAIL'].includes(topBody.topUp?.emailStatus),
    `${topBody.topUp?.emailStatus} ${topBody.topUp?.emailError || ''}`.trim()
  );
  // meta is Mixed: ObjectId stored in DB will not match a raw JSON string without casting.
  const topUpId = topBody.topUp?._id
    ? new mongoose.Types.ObjectId(String(topBody.topUp._id))
    : null;
  const notif = topUpId
    ? await Notification.findOne({ 'meta.topUpId': topUpId }).lean()
    : null;
  push('F2', 'notification row created', !!notif, `found=${!!notif} category=${notif?.category || ''}`);

  console.log('\n=== FLOW 3: Sale + commission + Core royalty once ===');
  const plot = await Plot.findOne({ status: 'AVAILABLE' }).lean();
  push('F3', 'available plot found', !!plot, plot ? String(plot._id) : 'none');
  let tx = null;
  if (plot) {
    const { res: sellRes, data: sellBody } = await api('PUT', `/plots/${plot._id}/status`, {
      token,
      body: {
        status: 'SOLD',
        sellerEmployeeId: empId,
        ownerName: 'FlowCheck Buyer',
        paymentMode: 'NET_BANKING',
      },
    });
    const afterSale = await Employee.findById(empId).lean();
    push(
      'F3',
      'sale increments self +1',
      sellRes.ok && afterSale.selfSalesCount === before.selfSalesCount + 1,
      `status=${sellRes.status} self ${before.selfSalesCount}->${afterSale.selfSalesCount} plot=${sellBody.status || sellBody.message || ''}`
    );

    tx = await Transaction.findOne({ plotId: plot._id, status: 'COMPLETED' }).sort({ createdAt: -1 });
    const comms = tx ? await Commission.find({ transactionId: tx._id }) : [];
    const royaltyRows = comms.filter((c) => Number(c.turnoverAmount || 0) > 0);
    const totalPaid = comms.reduce((s, c) => s + Number(c.commissionAmount || 0), 0);
    const amount = Number(tx?.amount || 0);
    const pct = amount ? (totalPaid / amount) * 100 : 0;
    push('F3', 'commission rows created', comms.length > 0, `rows=${comms.length} paid=${totalPaid}`);
    push('F3', 'Core royalty ≤ 1', royaltyRows.length <= 1, `royaltyRows=${royaltyRows.length}`);
    push('F3', 'payout ≤ 25%', pct <= 25.01, `pct=${pct.toFixed(2)}`);
    log('F3', 'C', 'commission detail', {
      amount,
      pct,
      royaltyRows: royaltyRows.length,
      rows: comms.map((c) => ({
        rate: c.commissionRate,
        diff: c.differentialRate,
        turnover: c.turnoverAmount,
        amount: c.commissionAmount,
        depth: c.levelDepth,
      })),
    });
  }

  console.log('\n=== FLOW 4: Rank promote-only / unqualified commission gate ===');
  const seller = await Employee.findById(empId);
  const prevRank = seller.currentRank;
  // Force a display-only higher title without meeting criteria, then evaluate — must not demote.
  seller.currentRank = 'Team Leader';
  await seller.save();
  const evalForced = await evaluateAndUpgradeRank(empId);
  push(
    'F4',
    'never demotes earned/assigned title',
    evalForced.currentRank === 'Team Leader',
    `forced=Team Leader afterEval=${evalForced.currentRank} qualified=${evalForced.qualified}`
  );
  push(
    'F4',
    'unqualified title → 0% rate',
    evalForced.qualified === false && evalForced.commissionRate === 0,
    `qualified=${evalForced.qualified} rate=${evalForced.commissionRate}`
  );
  // Restore Advisor for cleanup path
  await Employee.findByIdAndUpdate(empId, { currentRank: prevRank });

  // Real promotion path: with 1 self sale from Flow 3, Advisor should be qualified.
  const afterRestore = await evaluateAndUpgradeRank(empId);
  push(
    'F4',
    'Advisor qualifies with 1 self sale',
    afterRestore.currentRank === 'Advisor' && afterRestore.qualified === true,
    `rank=${afterRestore.currentRank} qualified=${afterRestore.qualified} self=${afterRestore.metrics.selfSalesCount}`
  );

  console.log('\n=== FLOW 5: Tree metrics + parent-move refresh ===');
  const beforeMove = await treeIdentity();
  push('F5', 'tree identity before move', beforeMove.bad === 0, `nodes=${beforeMove.nodes} bad=${beforeMove.bad}`);

  // Park probe under Aarav briefly via API, then back under root — metrics must stay consistent.
  const aarav = await Employee.findOne({ employeeCode: 'H&S-1004' });
  const probe = await Employee.findById(empId);
  const originalParent = probe.parentId;
  const aaravTeamBefore = aarav.teamSalesCount;
  const rootBefore = await Employee.findById(originalParent);

  const { res: moveRes } = await api('PUT', `/employees/${empId}`, {
    token,
    body: { parentId: String(aarav._id) },
  });
  const aaravMid = await Employee.findById(aarav._id);
  const probeMid = await Employee.findById(empId);
  const midIdentity = await treeIdentity();
  push(
    'F5',
    'API parent move refreshes metrics',
    moveRes.ok &&
      String(probeMid.parentId) === String(aarav._id) &&
      aaravMid.teamSalesCount === aaravTeamBefore + probeMid.selfSalesCount + probeMid.teamSalesCount &&
      midIdentity.bad === 0,
    `status=${moveRes.status} aaravTeam ${aaravTeamBefore}->${aaravMid.teamSalesCount} probeSelf=${probeMid.selfSalesCount} identityBad=${midIdentity.bad}`
  );

  await api('PUT', `/employees/${empId}`, { token, body: { parentId: String(originalParent) } });
  const aaravBack = await Employee.findById(aarav._id);
  const rootBack = await Employee.findById(originalParent);
  const afterMove = await treeIdentity();
  push(
    'F5',
    'move back restores teams',
    aaravBack.teamSalesCount === aaravTeamBefore && afterMove.bad === 0,
    `aarav ${aaravBack.teamSalesCount} (was ${aaravTeamBefore}) rootTeam=${rootBack?.teamSalesCount} bad=${afterMove.bad}`
  );

  // Cleanup sale / topup / probe agent
  if (tx) {
    await Commission.deleteMany({ transactionId: tx._id });
    await Transaction.deleteOne({ _id: tx._id });
    await Employee.findByIdAndUpdate(empId, { $inc: { selfSalesCount: -1 } });
    await refreshUplineRanks(empId);
    if (plot) {
      await api('PUT', `/plots/${plot._id}/status`, { token, body: { status: 'AVAILABLE' } });
    }
  }
  if (topUpId) {
    await Notification.deleteMany({ 'meta.topUpId': topUpId });
    await AgentTopUp.deleteOne({ _id: topUpId });
  }
  const empDoc = await Employee.findById(empId);
  if (empDoc) {
    const parentId = empDoc.parentId;
    await User.deleteOne({ _id: empDoc.userId });
    await Employee.deleteOne({ _id: empId });
    if (parentId) await refreshUplineRanks(parentId);
  }

  const finalIdentity = await treeIdentity();
  push('F5', 'tree identity after cleanup', finalIdentity.bad === 0, `nodes=${finalIdentity.nodes} bad=${finalIdentity.bad}`);

  // Spot-check PDF demo heads still healthy
  const aaravFinal = await Employee.findOne({ employeeCode: 'H&S-1004' });
  const sd = await countSeniorSalesDirectors(aaravFinal._id);
  const q = isRankQualified(aaravFinal.currentRank, {
    selfSalesCount: aaravFinal.selfSalesCount,
    teamSalesCount: aaravFinal.teamSalesCount,
    activeLegsCount: aaravFinal.activeLegsCount,
    salesDirectorCount: sd,
  });
  push(
    'F5',
    'Aarav still Core qualified',
    aaravFinal.currentRank === 'Core Member' && aaravFinal.teamSalesCount === 500 && q,
    `rank=${aaravFinal.currentRank} team=${aaravFinal.teamSalesCount} sd=${sd} qualified=${q}`
  );

  await mongoose.disconnect();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n=== Summary: ${results.length - failed}/${results.length} passed ===`);
  for (const r of results) {
    if (!r.ok) console.log(`  FAIL ${r.flow} ${r.name}: ${r.detail}`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
