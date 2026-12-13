/**
 * End-to-end money flows against an in-memory MongoDB replica set:
 * sale, release, resale, concurrent sale, payout reservation, deletes,
 * top-up precision, CSV/naksha overwrites.
 */
process.env.NODE_ENV = 'test';
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

jest.setTimeout(120000);
jest.mock('../services/emailService', () => ({ sendTopUpEmail: jest.fn().mockResolvedValue(true) }));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(true),
  notifyAdmins: jest.fn()
}));

const User = require('../models/User');
const Employee = require('../models/Employee');
const Project = require('../models/Project');
const Plot = require('../models/Plot');
const Transaction = require('../models/Transaction');
const Commission = require('../models/Commission');
const Payout = require('../models/Payout');
const AgentKyc = require('../models/AgentKyc');
const AgentTopUp = require('../models/AgentTopUp');
const Booking = require('../models/Booking');
const plotController = require('../controllers/plotController');
const payoutController = require('../controllers/payoutController');
const employeeController = require('../controllers/employeeController');
const bookingController = require('../controllers/bookingController');
const projectController = require('../controllers/projectController');
const topUpController = require('../controllers/agentTopUpController');
const { runCommissionCalculation } = require('../services/commissionCron');
const { resolveApproveStatus } = require('../utils/plotFromOcr');

let replSet;
let admin;
let project;
let root;
let seq = 0;

async function call(handler, req) {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  let error = null;
  await handler(req, res, (err) => { error = err; });
  if (error) throw error;
  return res;
}
const asAdmin = (extra) => ({ user: admin, ...extra });

async function agent(name, parentId, self = 0) {
  seq += 1;
  const user = await User.create({ email: `a${seq}@t.test`, password: 'x', fullName: name, phone: `80000${seq}`, role: 'AGENT' });
  return Employee.create({ userId: user._id, employeeCode: `M-${seq}`, parentId, currentRank: 'Advisor', selfSalesCount: self });
}
async function plot(price, projectId = project._id) {
  seq += 1;
  return Plot.create({ projectId, block: 'A', plotNo: String(seq), sizeSqft: 100, price, totalCost: price, status: 'AVAILABLE' });
}
const sell = (p, seller) => call(plotController.updatePlotStatus, asAdmin({
  params: { id: p._id },
  body: { status: 'SOLD', sellerEmployeeId: seller ? String(seller._id) : 'DIRECT', ownerName: 'Buyer' }
}));
const setStatus = (p, status) => call(plotController.updatePlotStatus, asAdmin({ params: { id: p._id }, body: { status } }));
const open = (filter) => Commission.countDocuments({ ...filter, status: { $in: ['CALCULATED', 'APPROVED'] } });
const selfOf = async (emp) => (await Employee.findById(emp._id)).selfSalesCount;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([Transaction, Commission, Payout, Booking, Plot, Employee, AgentKyc].map((m) => m.init()));
  admin = await User.create({ email: 'admin@t.test', password: 'x', fullName: 'Admin', phone: '9999999999', role: 'ADMIN' });
  project = await Project.create({ name: 'P', code: 'P1', location: 'L', totalAreaSqft: 1000, basePricePerSqft: 1 });
  root = await agent('Root', null, 1);
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

test('releasing a sold plot cancels the sale and its unpaid commission; resale pays the new seller', async () => {
  const first = await agent('First', root._id);
  const second = await agent('Second', root._id);
  const p = await plot(1000000);

  await sell(p, first);
  expect(await selfOf(first)).toBe(1);
  expect(await open({ plotId: p._id })).toBeGreaterThan(0);

  await setStatus(p, 'AVAILABLE');
  expect(await Transaction.countDocuments({ plotId: p._id, status: 'COMPLETED' })).toBe(0);
  expect(await open({ plotId: p._id })).toBe(0);
  expect(await selfOf(first)).toBe(0);

  await sell(p, second);
  const live = await Transaction.find({ plotId: p._id, status: 'COMPLETED' });
  expect(live).toHaveLength(1);
  expect(live[0].amount).toBe(1000000);
  expect(await open({ plotId: p._id, employeeId: second._id })).toBe(1);
  expect(await open({ plotId: p._id, employeeId: first._id })).toBe(0);
});

test('a plot cannot be sold at ₹0 and an unpriced booking never uses the token as sale value', async () => {
  const seller = await agent('Zero', root._id);
  const p = await plot(1);
  await Plot.updateOne({ _id: p._id }, { totalCost: 0, price: 0 });
  const res = await sell(p, seller);
  expect(res.statusCode).toBe(400);
  expect((await Plot.findById(p._id)).status).toBe('AVAILABLE');

  const booking = await Booking.create({ projectId: project._id, plotId: p._id, agentEmployeeId: seller._id, status: 'CONFIRMED', customerName: 'C', bookingAmount: 51000 });
  const marked = await call(bookingController.markSold, asAdmin({ params: { id: booking._id } }));
  expect(marked.statusCode).toBe(400);
  expect(await Transaction.countDocuments({ plotId: p._id })).toBe(0);
});

test('a sale is counted for the seller exactly once across repeated midnight runs', async () => {
  const seller = await agent('Once', root._id);
  const p = await plot(1);
  await Transaction.create({ plotId: p._id, buyerName: 'Old', sellerEmployeeId: seller._id, amount: 0, status: 'COMPLETED' });
  await runCommissionCalculation();
  await runCommissionCalculation();
  expect(await selfOf(seller)).toBe(1);
});

test('concurrent SOLD requests record one sale and pay commission once', async () => {
  const seller = await agent('Race', root._id);
  const p = await plot(500000);
  await Promise.all([1, 2, 3, 4].map(() => sell(p, seller)));
  expect(await Transaction.countDocuments({ plotId: p._id, status: 'COMPLETED' })).toBe(1);
  const rows = await Commission.find({ plotId: p._id });
  const total = rows.reduce((s, r) => s + r.commissionAmount, 0);
  expect(total).toBeLessThanOrEqual(500000 * 0.25);
  expect(await selfOf(seller)).toBe(1);
});

test('concurrent payout requests reserve each commission once; approval runs once; paid sale cannot be released', async () => {
  const payee = await agent('Payee', root._id);
  await AgentKyc.create({ employeeId: payee._id, status: 'APPROVED', accountNumber: '1', ifscCode: 'X', bankName: 'B', accountHolderName: 'P' });
  const p = await plot(200000);
  await sell(p, payee);
  const owed = (await Commission.find({ employeeId: payee._id })).reduce((s, c) => s + c.commissionAmount, 0);

  const reqFor = () => ({ user: { _id: payee.userId, role: 'AGENT' }, body: {} });
  const results = await Promise.all([1, 2, 3].map(() => call(payoutController.requestPayout, reqFor())));
  expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
  const payouts = await Payout.find({ employeeId: payee._id });
  expect(payouts).toHaveLength(1);
  expect(payouts[0].amount).toBe(owed);

  const reservedRelease = await setStatus(p, 'AVAILABLE');
  expect(reservedRelease.statusCode).toBe(409);

  const approvals = await Promise.all([1, 2].map(() => call(payoutController.approvePayout, asAdmin({ params: { id: payouts[0]._id } }))));
  expect(approvals.filter((r) => r.statusCode === 200)).toHaveLength(1);
  expect(await Commission.countDocuments({ employeeId: payee._id, status: 'PAID' })).toBe(1);

  const paidRelease = await setStatus(p, 'AVAILABLE');
  expect(paidRelease.statusCode).toBe(409);
  expect((await Plot.findById(p._id)).status).toBe('SOLD');
});

test('an agent or project holding money cannot be deleted', async () => {
  const leaver = await agent('Leaver', root._id);
  const p2 = await Project.create({ name: 'P2', code: `P2-${seq}`, location: 'L', totalAreaSqft: 1000, basePricePerSqft: 1 });
  const p = await plot(300000, p2._id);
  await sell(p, leaver);

  const delAgent = await call(employeeController.deleteEmployee, asAdmin({ params: { id: leaver._id } }));
  expect(delAgent.statusCode).toBe(409);
  expect(await Employee.exists({ _id: leaver._id })).toBeTruthy();

  const delProject = await call(projectController.deleteProject, asAdmin({ params: { id: p2._id } }));
  expect(delProject.statusCode).toBe(409);
  expect(await Plot.exists({ _id: p._id })).toBeTruthy();
});

test('top-up amounts must be whole paise', async () => {
  const member = await agent('TopUp', root._id);
  const bad = await call(topUpController.createTopUp, asAdmin({ body: { employeeCode: member.employeeCode, amount: 100.005 } }));
  expect(bad.statusCode).toBe(400);
  const good = await call(topUpController.createTopUp, asAdmin({ body: { employeeCode: member.employeeCode, amount: 2500.5 } }));
  expect(good.statusCode).toBe(201);
  expect((await AgentTopUp.findOne({ employeeId: member._id })).amount).toBe(2500.5);
  expect(await Transaction.countDocuments({ sellerEmployeeId: member._id })).toBe(0);
  expect(await selfOf(member)).toBe(0);
});

test('CSV import and naksha approval never overwrite a sold plot', async () => {
  const seller = await agent('Csv', root._id);
  const p = await plot(700000);
  await sell(p, seller);
  await call(plotController.importPlotsCSV, asAdmin({ body: { projectId: String(project._id), plotsData: [{ plotNo: p.plotNo, status: 'AVAILABLE', totalCost: 100 }] } }));
  const after = await Plot.findById(p._id);
  expect(after.status).toBe('SOLD');
  expect(after.totalCost).toBe(700000);

  expect(resolveApproveStatus({ status: 'SOLD', ownerName: '', paidAmount: 0 }, 'AVAILABLE')).toBe('SOLD');
  expect(resolveApproveStatus({ status: 'AGREEMENT' }, 'AVAILABLE')).toBe('AGREEMENT');
});

test('inventory correction and a CSV cannot mark a plot sold', async () => {
  const seller = await agent('Map', root._id);
  const p = await plot(450000);
  const blocked = await call(plotController.updatePlotStatus, asAdmin({
    params: { id: p._id },
    body: { status: 'SOLD', inventoryOnly: true }
  }));
  expect(blocked.statusCode).toBe(400);
  expect(await Transaction.countDocuments({ plotId: p._id })).toBe(0);
  expect((await Plot.findById(p._id)).status).toBe('AVAILABLE');

  await call(plotController.importPlotsCSV, asAdmin({
    body: { projectId: String(project._id), plotsData: [{ plotNo: p.plotNo, status: 'SOLD', totalCost: 450000 }] }
  }));
  expect((await Plot.findById(p._id)).status).toBe('AVAILABLE');

  await sell(p, seller);
  const released = await call(plotController.updatePlotStatus, asAdmin({
    params: { id: p._id },
    body: { status: 'AVAILABLE', inventoryOnly: true }
  }));
  expect(released.statusCode).toBe(200);
  expect(await Transaction.countDocuments({ plotId: p._id, status: 'COMPLETED' })).toBe(0);
  expect(await selfOf(seller)).toBe(0);
});

test('cancelling a payout releases the commission, and an unlinked payout cannot pay everything', async () => {
  const payee = await agent('CancelPay', root._id);
  await AgentKyc.create({ employeeId: payee._id, status: 'APPROVED', accountNumber: '9', ifscCode: 'Y', bankName: 'B', accountHolderName: 'C' });
  const p = await plot(180000);
  await sell(p, payee);
  const requested = await call(payoutController.requestPayout, { user: { _id: payee.userId, role: 'AGENT' }, body: {} });
  expect(requested.statusCode).toBe(201);

  const rejected = await call(payoutController.rejectPayout, asAdmin({ params: { id: requested.body._id } }));
  expect(rejected.statusCode).toBe(200);
  expect(await Commission.countDocuments({ employeeId: payee._id, status: 'CALCULATED', payoutId: null })).toBeGreaterThan(0);

  const again = await call(payoutController.requestPayout, { user: { _id: payee.userId, role: 'AGENT' }, body: {} });
  expect(again.statusCode).toBe(201);

  const loose = await Payout.create({
    employeeId: payee._id,
    amount: 999999,
    referenceNo: `LOOSE-${seq}`,
    commissionIds: [],
    status: 'PENDING'
  });
  const approved = await call(payoutController.approvePayout, asAdmin({ params: { id: loose._id } }));
  expect(approved.statusCode).toBe(400);
  expect(await Commission.countDocuments({ employeeId: payee._id, status: 'PAID' })).toBe(0);
  expect((await Payout.findById(loose._id)).status).toBe('PENDING');
});

test('moving an agent moves their sales between the old and new upline', async () => {
  const a = await agent('UpA', root._id, 1);
  const b = await agent('UpB', root._id, 1);
  const mover = await agent('Mover', a._id, 3);
  await require('../services/mlmEngine').refreshUplineRanks(mover._id);
  expect((await Employee.findById(a._id)).teamSalesCount).toBe(3);
  await call(employeeController.updateEmployee, asAdmin({ params: { id: mover._id }, body: { parentId: String(b._id) } }));
  expect((await Employee.findById(a._id)).teamSalesCount).toBe(0);
  expect((await Employee.findById(b._id)).teamSalesCount).toBe(3);
});
