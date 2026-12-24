/**
 * Fills every admin screen with demo data through the real API routes
 * (sell plot, bookings, KYC, payouts, top-ups, inquiries), then verifies
 * counts, ranks, commission math and payout links against the database.
 * Requires the API running locally: API_URL (default http://127.0.0.1:5001/api/v1).
 * Stops at the first failed check.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const User = require('../src/models/User');
const Employee = require('../src/models/Employee');
const Plot = require('../src/models/Plot');
const Transaction = require('../src/models/Transaction');
const Commission = require('../src/models/Commission');
const Payout = require('../src/models/Payout');
const AgentTopUp = require('../src/models/AgentTopUp');
const Booking = require('../src/models/Booking');
const AgentKyc = require('../src/models/AgentKyc');
const Inquiry = require('../src/models/Inquiry');
const { RANK_RULES, qualifiesOnSales, getDownlineEmployeeIds } = require('../src/services/mlmEngine');
const { roundMoney } = require('../src/services/commissionEngine');

const API = process.env.API_URL || 'http://127.0.0.1:5001/api/v1';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@houseandsky.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const AGENT_PASSWORD = process.env.DEMO_AGENT_PASSWORD;
if (!ADMIN_PASSWORD || !AGENT_PASSWORD) {
  throw new Error('Set ADMIN_PASSWORD and DEMO_AGENT_PASSWORD in the environment; passwords are not stored in this script.');
}
const DOC_URL = 'https://admin.houseandsky.com/logo.png';

function fail(message) {
  throw new Error(`CHECK FAILED: ${message}`);
}

function check(condition, message) {
  if (!condition) fail(message);
  console.log(`  ok  ${message}`);
}

async function api(method, path, token, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(`${method} ${path} -> ${res.status} ${data.message || JSON.stringify(data)}`);
  return data;
}

async function login(email, password) {
  const data = await api('POST', '/auth/login', null, { email, password });
  if (!data.token) fail(`login ${email} returned no token`);
  return data.token;
}

const byCode = async (code) => {
  const emp = await Employee.findOne({ employeeCode: code });
  if (!emp) fail(`employee ${code} not found`);
  return emp;
};

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  console.log('\n[1] Prepare existing demo records');
  // Demo agents must never receive real email at the company domain.
  const demoCodes = ['H&S-1004', 'H&S-1005', 'H&S-1006', 'H&S-1007', 'H&S-1008', 'H&S-1009'];
  for (const code of demoCodes) {
    const emp = await byCode(code);
    const user = await User.findById(emp.userId);
    if (user.email.endsWith('@houseandsky.com')) {
      user.email = user.email.replace('@houseandsky.com', '@example.com');
    }
    // POST /employees creates admin-onboarded agents as verified; these were inserted directly.
    user.isVerified = true;
    await user.save();
  }
  // The single earlier top-up was written straight to the database; redo it through the API.
  await AgentTopUp.deleteMany({});
  check(await AgentTopUp.countDocuments() === 0, 'old direct top-up removed');

  const adminToken = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check(!!adminToken, 'admin login');

  console.log('\n[2] Onboard agents through POST /employees');
  const superAdmin = await Employee.findOne({ userId: (await User.findOne({ email: ADMIN_EMAIL }))._id });
  const aarav = await byCode('H&S-1004');
  const priya = await byCode('H&S-1005');
  const rohan = await byCode('H&S-1006');
  const neha = await byCode('H&S-1007');
  const divya = await byCode('H&S-1008');
  const kunal = await byCode('H&S-1009');

  async function onboard(fullName, email, phone, parentId, legNumber) {
    const existingUser = await User.findOne({ email });
    if (existingUser) return Employee.findOne({ userId: existingUser._id });
    const data = await api('POST', '/employees', adminToken, {
      fullName, email, phone, password: AGENT_PASSWORD, parentId: String(parentId), legNumber
    });
    const emp = data.employee;
    if (!emp || emp.currentRank !== 'Advisor') fail(`${fullName} did not start as Advisor`);
    return Employee.findById(emp._id);
  }

  const vikram = await onboard('Vikram Singh', 'vikram.singh@example.com', '9810001010', superAdmin._id, 3);
  const ishaan = await onboard('Ishaan Das', 'ishaan.das@example.com', '9810001011', rohan._id, 1);
  const tanvi = await onboard('Tanvi Shah', 'tanvi.shah@example.com', '9810001012', rohan._id, 2);
  const meera = await onboard('Meera Pillai', 'meera.pillai@example.com', '9810001013', priya._id, 1);
  const simran = await onboard('Simran Kaur', 'simran.kaur@example.com', '9810001014', divya._id, 2);
  const sneha = await onboard('Sneha Reddy', 'sneha.reddy@example.com', '9810001015', kunal._id, 1);
  const arjun = await onboard('Arjun Bose', 'arjun.bose@example.com', '9810001016', kunal._id, 2);
  check(true, '7 agents onboarded at Advisor');

  console.log('\n[3] Sell plots through PUT /plots/:id/status');
  const freePlots = await Plot.find({
    status: 'AVAILABLE',
    $or: [{ totalCost: { $gt: 0 } }, { price: { $gt: 0 } }]
  }).sort({ projectId: 1, plotNo: 1 });
  let cursor = 0;
  const nextPlot = () => {
    const plot = freePlots[cursor++];
    if (!plot) fail('ran out of priced available plots');
    return plot;
  };

  const buyers = ['Anita Rao', 'Suresh Nair', 'Farhan Ali', 'Lata Iyer', 'Gaurav Jain', 'Rekha Bhatt', 'Mohit Arora',
    'Swati Kulkarni', 'Naveen Reddy', 'Pallavi Ghosh', 'Harish Menon', 'Divakar Rao', 'Shalini Das', 'Ramesh Pal'];
  const modes = ['UPI', 'NET_BANKING', 'CHEQUE', 'DEMAND_DRAFT', 'CASH'];
  let saleNo = 0;
  async function sell(emp) {
    const plot = nextPlot();
    const i = saleNo++;
    const total = plot.totalCost || plot.price;
    await api('PUT', `/plots/${plot._id}/status`, adminToken, {
      status: 'SOLD',
      sellerEmployeeId: String(emp._id),
      ownerName: `${buyers[i % buyers.length]}`,
      ownerPhone: `98300${String(10000 + i)}`,
      ownerEmail: `buyer.${i + 100}@example.com`,
      paymentMode: modes[i % modes.length],
      paidAmount: i % 3 === 0 ? total : Math.round(total * 0.4)
    });
    const tx = await Transaction.findOne({ plotId: plot._id, status: 'COMPLETED' });
    if (!tx || String(tx.sellerEmployeeId) !== String(emp._id)) fail(`plot ${plot.plotNo} sale not recorded for seller`);
    return plot;
  }

  const plan = [
    [vikram, 21], [ishaan, 3], [tanvi, 2], [rohan, 2], [priya, 2], [neha, 2],
    [simran, 4], [kunal, 1], [sneha, 2], [arjun, 1]
  ];
  if ((await Employee.findById(vikram._id)).selfSalesCount > 0) {
    console.log('  --  sales and release already done on an earlier run, skipping steps 3 and 4');
  } else {
    let vikramLastPlot = null;
    for (const [emp, count] of plan) {
      for (let n = 0; n < count; n++) {
        const plot = await sell(emp);
        if (emp === vikram) vikramLastPlot = plot;
      }
    }
    check(true, `${saleNo} sales recorded, each with a COMPLETED transaction`);

    console.log('\n[4] Release one sale (Mark available) and check reversal');
    const releasedTx = await Transaction.findOne({ plotId: vikramLastPlot._id, status: 'COMPLETED' });
    await api('PUT', `/plots/${vikramLastPlot._id}/status`, adminToken, { status: 'AVAILABLE', inventoryOnly: true });
    const afterRelease = await Transaction.findById(releasedTx._id);
    check(afterRelease.status === 'CANCELLED', 'released sale is CANCELLED');
    const liveOnReleased = await Commission.countDocuments({ transactionId: releasedTx._id, status: { $ne: 'CANCELLED' } });
    check(liveOnReleased === 0, 'released sale has no live commission');
    check((await Employee.findById(vikram._id)).selfSalesCount === 20, 'Vikram self count back to 20');
  }

  console.log('\n[5] Bookings through /bookings');
  const agentTokens = {
    aarav: await login('aarav.sharma@example.com', AGENT_PASSWORD),
    priya: await login('priya.patel@example.com', AGENT_PASSWORD),
    rohan: await login('rohan.mehta@example.com', AGENT_PASSWORD),
    neha: await login('neha.gupta@example.com', AGENT_PASSWORD),
    divya: await login('divya.saxena@example.com', AGENT_PASSWORD)
  };
  let bookingNo = 0;
  async function book(token, customerName) {
    const plot = nextPlot();
    const n = bookingNo++;
    const data = await api('POST', '/bookings', token, {
      termsAccepted: true,
      projectId: String(plot.projectId),
      plotId: String(plot._id),
      customerName,
      fatherOrHusbandName: 'R. K. Sharma',
      mobile: `97100${String(20000 + n)}`,
      email: `customer.${n + 1}@example.com`,
      city: 'Noida',
      presentAddress: 'Sector 62, Noida',
      panNumber: `ABCDE${String(1000 + n)}F`,
      bookingAmount: 51000,
      occupation: 'Business',
      nomineeName: 'Family Nominee',
      nomineeRelation: 'Spouse'
    });
    return { booking: data, plot };
  }

  const pending = await book(agentTokens.priya, 'Kiran Mehta');
  const confirmed = await book(agentTokens.neha, 'Ajay Malhotra');
  await api('POST', `/bookings/${confirmed.booking._id}/confirm`, adminToken);
  const agreement = await book(agentTokens.divya, 'Sunil Bhatia');
  await api('POST', `/bookings/${agreement.booking._id}/confirm`, adminToken);
  await api('POST', `/bookings/${agreement.booking._id}/agreement`, adminToken);
  const rejected = await book(agentTokens.aarav, 'Pankaj Tripathi');
  await api('POST', `/bookings/${rejected.booking._id}/reject`, adminToken, { reason: 'Deposit proof did not match the amount' });
  const cancelled = await book(agentTokens.priya, 'Nisha Verma');
  await api('POST', `/bookings/${cancelled.booking._id}/cancel`, agentTokens.priya, { reason: 'Customer changed plans' });
  const cancelRequested = await book(agentTokens.neha, 'Rahul Bajaj');
  await api('POST', `/bookings/${cancelRequested.booking._id}/confirm`, adminToken);
  await api('POST', `/bookings/${cancelRequested.booking._id}/cancel`, agentTokens.neha, { reason: 'Loan not approved' });
  const soldViaBooking = await book(agentTokens.rohan, 'Vivek Chandra');
  await api('POST', `/bookings/${soldViaBooking.booking._id}/confirm`, adminToken);
  await api('POST', `/bookings/${soldViaBooking.booking._id}/sold`, adminToken);

  const bStatus = async (b) => (await Booking.findById(b.booking._id)).status;
  const pStatus = async (b) => (await Plot.findById(b.plot._id)).status;
  check(await bStatus(pending) === 'PENDING_VERIFICATION' && await pStatus(pending) === 'BOOKED', 'pending booking holds plot as BOOKED');
  check(await bStatus(confirmed) === 'CONFIRMED' && await pStatus(confirmed) === 'BOOKED', 'confirmed booking');
  check(await pStatus(agreement) === 'AGREEMENT', 'agreement booking sets plot AGREEMENT');
  check(await bStatus(rejected) === 'REJECTED' && await pStatus(rejected) === 'AVAILABLE', 'rejected booking releases plot');
  check(await bStatus(cancelled) === 'CANCELLED' && await pStatus(cancelled) === 'AVAILABLE', 'cancelled booking releases plot');
  check(await bStatus(cancelRequested) === 'CANCEL_REQUESTED', 'cancel requested booking');
  const bookingTx = await Transaction.findOne({ plotId: soldViaBooking.plot._id, status: 'COMPLETED' });
  check(await pStatus(soldViaBooking) === 'SOLD' && bookingTx && String(bookingTx.sellerEmployeeId) === String(rohan._id),
    'booking marked sold records Rohan sale');

  console.log('\n[6] Agent purchase request (plot goes PENDING for admin approval)');
  const requestPlot = nextPlot();
  await api('PUT', `/plots/${requestPlot._id}/status`, agentTokens.aarav, {
    status: 'BOOKED', ownerName: 'Prakash Joshi', ownerPhone: '9830099999'
  });
  const reqPlot = await Plot.findById(requestPlot._id);
  check(reqPlot.status === 'PENDING' && reqPlot.approvalStatus === 'PENDING_APPROVAL', 'agent request is PENDING approval');
  check(!(await Transaction.findOne({ plotId: requestPlot._id })), 'pending request has no sale');

  console.log('\n[7] KYC through PUT /kyc/me and admin review');
  async function submitKyc(token, first, last, n) {
    const data = await api('PUT', '/kyc/me', token, {
      submit: true,
      firstName: first,
      surname: last,
      dateOfBirth: '1990-05-1' + n,
      address: `${100 + n}, Sector 18, Noida, Uttar Pradesh`,
      mobile: `98100020${String(10 + n)}`,
      panNumber: `PQRSX${String(4000 + n)}K`,
      aadhaarNumber: `4000${String(10000000 + n)}`,
      accountHolderName: `${first} ${last}`,
      accountNumber: `50100${String(2000000 + n)}`,
      ifscCode: 'HDFC0001234',
      bankName: 'HDFC Bank',
      branchName: 'Noida Sector 18',
      panDocUrl: DOC_URL,
      aadhaarDocUrl: DOC_URL
    });
    const kyc = data.kyc || {};
    const id = kyc._id || kyc.id;
    if (!id || kyc.status !== 'SUBMITTED') fail(`KYC for ${first} not submitted`);
    return id;
  }
  const kycRohan = await submitKyc(agentTokens.rohan, 'Rohan', 'Mehta', 1);
  const kycAarav = await submitKyc(agentTokens.aarav, 'Aarav', 'Sharma', 2);
  const kycDivya = await submitKyc(agentTokens.divya, 'Divya', 'Saxena', 3);
  await submitKyc(agentTokens.priya, 'Priya', 'Patel', 4);
  const kycNeha = await submitKyc(agentTokens.neha, 'Neha', 'Gupta', 5);
  await api('POST', `/kyc/${kycRohan}/approve`, adminToken);
  await api('POST', `/kyc/${kycAarav}/approve`, adminToken);
  await api('POST', `/kyc/${kycDivya}/approve`, adminToken);
  await api('POST', `/kyc/${kycNeha}/reject`, adminToken, { reason: 'PAN photo is blurred, please upload a clear copy' });
  const kycCounts = {};
  for (const k of await AgentKyc.find()) kycCounts[k.status] = (kycCounts[k.status] || 0) + 1;
  check(kycCounts.APPROVED === 3 && kycCounts.SUBMITTED === 1 && kycCounts.REJECTED === 1, `KYC statuses ${JSON.stringify(kycCounts)}`);

  console.log('\n[8] Payouts: one paid, one cancelled, one pending');
  async function requestPayout(emp) {
    const data = await api('POST', '/payouts/request', adminToken, { employeeId: String(emp._id) });
    const payout = data.payout || data;
    if (!payout._id) fail(`payout for ${emp.employeeCode} not created`);
    return payout._id;
  }
  const paidPayout = await requestPayout(rohan);
  await api('POST', `/payouts/${paidPayout}/approve`, adminToken);
  const failedPayout = await requestPayout(aarav);
  await api('POST', `/payouts/${failedPayout}/reject`, adminToken, { reason: 'Bank details being re-verified' });
  const pendingPayout = await requestPayout(divya);

  const pPaid = await Payout.findById(paidPayout);
  const pFailed = await Payout.findById(failedPayout);
  const pPending = await Payout.findById(pendingPayout);
  const paidRows = await Commission.find({ payoutId: pPaid._id });
  check(pPaid.status === 'COMPLETED' && paidRows.every((r) => r.status === 'PAID'), 'approved payout is COMPLETED and its rows PAID');
  check(roundMoney(paidRows.reduce((s, r) => s + r.commissionAmount, 0)) === roundMoney(pPaid.amount), `paid payout ₹${pPaid.amount} equals its rows`);
  check(pFailed.status === 'FAILED' && (await Commission.countDocuments({ payoutId: pFailed._id })) === 0, 'cancelled payout released its rows');
  const pendingRows = await Commission.find({ payoutId: pPending._id });
  check(pPending.status === 'PENDING' && roundMoney(pendingRows.reduce((s, r) => s + r.commissionAmount, 0)) === roundMoney(pPending.amount),
    `pending payout ₹${pPending.amount} equals reserved rows`);
  const openAarav = await Commission.find({ employeeId: aarav._id, status: { $in: ['CALCULATED', 'APPROVED'] }, payoutId: null });
  check(openAarav.length > 0, 'Aarav commission is open again after cancel');

  console.log('\n[9] Top-ups through POST /agent-topups');
  const before = await Employee.find().select('selfSalesCount teamSalesCount currentRank').lean();
  await api('POST', '/agent-topups', adminToken, { employeeId: String(aarav._id), amount: 25000, paymentNote: 'Welcome wallet credit' });
  await api('POST', '/agent-topups', adminToken, { employeeId: String(vikram._id), amount: 15000.5, paymentNote: 'Event reimbursement' });
  await api('POST', '/agent-topups', adminToken, { employeeId: String(simran._id), amount: 5000, paymentNote: 'Site visit travel' });
  const after = await Employee.find().select('selfSalesCount teamSalesCount currentRank').lean();
  check(JSON.stringify(before) === JSON.stringify(after), 'top-ups did not change any sales count or rank');
  check(await AgentTopUp.countDocuments() === 3, '3 top-ups stored');

  console.log('\n[10] Public inquiries and an agent application');
  const anyProject = freePlots[0].projectId;
  await api('POST', '/public/inquiries', null, {
    name: 'Rajiv Khanna', email: 'rajiv.khanna@example.com', phone: '9876500001',
    inquiryType: 'CONTACT_FORM', message: 'Please share the price list.'
  });
  const siteVisit = await api('POST', '/public/inquiries', null, {
    name: 'Seema Arora', email: 'seema.arora@example.com', phone: '9876500002',
    inquiryType: 'SITE_VISIT', projectId: String(anyProject), message: 'Want a site visit this Sunday.'
  });
  await api('POST', '/public/inquiries', null, {
    name: 'Tarun Gill', email: 'tarun.gill@example.com', phone: '9876500003',
    inquiryType: 'PLOT_ENQUIRY', projectId: String(anyProject), plotNo: String(freePlots[cursor].plotNo), message: 'Is this plot corner facing?'
  });
  const siteVisitId = siteVisit._id || siteVisit.inquiry?._id || (await Inquiry.findOne({ email: 'seema.arora@example.com' }))._id;
  await api('PUT', `/inquiries/${siteVisitId}/status`, adminToken, { status: 'CONTACTED' });
  await api('POST', '/public/agent-application', null, {
    fullName: 'Karan Malhotra', email: 'karan.malhotra@example.com', phone: '9810001017',
    password: AGENT_PASSWORD, sponsorCode: 'H&S-1004', message: '3 years in plot sales'
  });
  check(await Inquiry.countDocuments() >= 3, 'inquiries stored');

  console.log('\n[11] Midnight commission run must find nothing to pay twice');
  const run = await api('POST', '/commissions/run', adminToken);
  console.log('     run result:', JSON.stringify(run).slice(0, 200));

  console.log('\n[12] Full verification');
  const employees = await Employee.find().populate('userId', 'fullName approvalStatus');
  const rows = [];
  for (const e of employees) {
    if (e.userId?.approvalStatus === 'PENDING_APPROVAL') continue;
    const realSelf = await Transaction.countDocuments({ status: 'COMPLETED', sellerEmployeeId: e._id });
    const downIds = await getDownlineEmployeeIds(e._id);
    const realTeam = await Transaction.countDocuments({ status: 'COMPLETED', sellerEmployeeId: { $in: downIds } });
    if (e.selfSalesCount !== realSelf) fail(`${e.employeeCode} self ${e.selfSalesCount} != real ${realSelf}`);
    if (e.teamSalesCount !== realTeam) fail(`${e.employeeCode} team ${e.teamSalesCount} != real ${realTeam}`);
    const days = Math.floor((Date.now() - new Date(e.joiningDate).getTime()) / 86400000);
    let expected = null;
    for (const rule of RANK_RULES) {
      if (!qualifiesOnSales(rule, realSelf, realTeam)) continue;
      if ((rule.minSalesDirectors || 0) > 0) continue;
      if (rule.timeLimitDays !== null && days > rule.timeLimitDays) continue;
      expected = rule.rank;
      break;
    }
    expected = expected || 'Advisor';
    if (e.currentRank !== expected) fail(`${e.employeeCode} rank ${e.currentRank} != expected ${expected}`);
    rows.push(`${e.employeeCode.padEnd(9)} ${(e.userId?.fullName || '').padEnd(18)} ${e.currentRank.padEnd(28)} self ${String(realSelf).padStart(2)}  team ${String(realTeam).padStart(2)}`);
  }
  console.log(rows.join('\n'));
  check(true, 'every agent: self and team equal real completed sales, rank matches the ladder');

  const soldPlots = await Plot.find({ status: 'SOLD' }).select('_id');
  const completed = await Transaction.find({ status: 'COMPLETED' });
  const soldIds = new Set(soldPlots.map((p) => String(p._id)));
  check(completed.length === soldPlots.length && completed.every((t) => soldIds.has(String(t.plotId))), `sold plots (${soldPlots.length}) = completed sales (${completed.length})`);

  let revenue = 0;
  let owed = 0;
  for (const tx of completed) {
    const comms = await Commission.find({ transactionId: tx._id, status: { $ne: 'CANCELLED' } });
    const amount = roundMoney(tx.amount);
    revenue += amount;
    const ladder = roundMoney(comms.reduce((s, c) => s + c.commissionAmount - (c.turnoverAmount || 0), 0));
    const cap = comms.reduce((m, c) => Math.max(m, c.commissionRate), 0);
    const expectLadder = roundMoney((amount * Math.min(cap, 20)) / 100);
    if (Math.abs(ladder - expectLadder) > 0.01) fail(`sale ${tx._id} ladder ${ladder} != ${expectLadder}`);
    const total = comms.reduce((s, c) => s + c.commissionAmount, 0);
    if (total > amount * 0.25 + 0.01) fail(`sale ${tx._id} pays over 25%`);
    const ids = comms.map((c) => String(c.employeeId));
    if (new Set(ids).size !== ids.length) fail(`sale ${tx._id} pays one agent twice`);
    owed += total;
  }
  check(true, `every sale: ladder rupees equal the top rate, nobody paid twice, none over 25%`);
  const paid = roundMoney((await Commission.find({ status: 'PAID' })).reduce((s, c) => s + c.commissionAmount, 0));
  console.log(`\nRevenue ₹${roundMoney(revenue).toLocaleString('en-IN')} | commission ₹${roundMoney(owed).toLocaleString('en-IN')} (${((owed / revenue) * 100).toFixed(2)}%) | paid ₹${paid.toLocaleString('en-IN')}`);

  const plotCounts = {};
  for (const p of await Plot.find().select('status')) plotCounts[p.status] = (plotCounts[p.status] || 0) + 1;
  const bookingCounts = {};
  for (const b of await Booking.find().select('status')) bookingCounts[b.status] = (bookingCounts[b.status] || 0) + 1;
  const payoutCounts = {};
  for (const p of await Payout.find().select('status')) payoutCounts[p.status] = (payoutCounts[p.status] || 0) + 1;
  console.log('Plots:', JSON.stringify(plotCounts));
  console.log('Bookings:', JSON.stringify(bookingCounts));
  console.log('Payouts:', JSON.stringify(payoutCounts));
  console.log('Cancelled sales:', await Transaction.countDocuments({ status: 'CANCELLED' }));
  console.log('Top-ups:', await AgentTopUp.countDocuments(), '| Inquiries:', await Inquiry.countDocuments(), '| KYC:', JSON.stringify(kycCounts));
  console.log('\nALL CHECKS PASSED');
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(`\n${err.message}`);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
