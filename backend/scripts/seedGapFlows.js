/**
 * Second pass of demo data: covers the flows seedRealFlowDemo.js does not touch
 * (gallery, cities, bulk deals, bulk buy, properties, agent application approve/reject,
 * agent request approve/reject, booking accept-cancel and documents, KYC resubmit,
 * project/employee/plot CRUD, reports, notifications, uploads).
 *
 * Every step goes through the real API. Each step is reported on its own, so one
 * failing flow does not hide the others. Create/update/delete flows run on throwaway
 * records that are deleted at the end of the step; records that should stay visible
 * on admin screens are kept.
 *
 * Requires the API running locally: API_URL (default http://127.0.0.1:5001/api/v1).
 * Run seedRealFlowDemo.js first (it creates the agents, sales, bookings and payouts this script uses).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const User = require('../src/models/User');
const Employee = require('../src/models/Employee');
const Plot = require('../src/models/Plot');
const Booking = require('../src/models/Booking');
const Inquiry = require('../src/models/Inquiry');
const Project = require('../src/models/Project');
const Property = require('../src/models/Property');
const AgentKyc = require('../src/models/AgentKyc');
const AgentTopUp = require('../src/models/AgentTopUp');

const API = process.env.API_URL || 'http://127.0.0.1:5001/api/v1';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@houseandsky.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const AGENT_PASSWORD = process.env.DEMO_AGENT_PASSWORD;
if (!ADMIN_PASSWORD || !AGENT_PASSWORD) {
  throw new Error('Set ADMIN_PASSWORD and DEMO_AGENT_PASSWORD in the environment; passwords are not stored in this script.');
}
const OWNER_PASSWORD = process.env.DEMO_OWNER_PASSWORD;
if (!OWNER_PASSWORD) throw new Error('Set DEMO_OWNER_PASSWORD in the environment.');
const IMAGE_URL = 'https://admin.houseandsky.com/logo.png';
const TEST_IMAGE = path.join(__dirname, '..', '..', '.tmp-pdf', 'page-01.png');

const results = [];
let token = null;

// ONLY="part of step name|another" re-runs just those steps (used to repair failed steps without repeating the rest)
const ONLY = (process.env.ONLY || '').split('|').map((s) => s.trim()).filter(Boolean);

async function step(name, fn) {
  if (ONLY.length && !ONLY.some((s) => name.includes(s))) return;
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail || '' });
    console.log(`  ok    ${name}${detail ? ` - ${detail}` : ''}`);
  } catch (err) {
    results.push({ name, ok: false, detail: err.message });
    console.log(`  FAIL  ${name} - ${err.message}`);
  }
}

async function call(method, route, authToken, body) {
  const headers = { ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) };
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API}${route}`, { method, headers, body: payload });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch (_) { data = { raw: text }; }
  return { status: res.status, data };
}

async function must(method, route, authToken, body, okStatus = [200, 201]) {
  const r = await call(method, route, authToken, body);
  const ok = Array.isArray(okStatus) ? okStatus.includes(r.status) : r.status === okStatus;
  if (!ok) throw new Error(`${method} ${route} -> ${r.status} ${r.data.message || r.data.raw || ''}`.slice(0, 300));
  return r.data;
}

async function login(email, password) {
  const data = await must('POST', '/auth/login', null, { email, password });
  if (!data.token) throw new Error(`login ${email} returned no token`);
  return data.token;
}

async function employeeByEmail(email) {
  const user = await User.findOne({ email });
  if (!user) throw new Error(`user ${email} not found`);
  const emp = await Employee.findOne({ userId: user._id });
  if (!emp) throw new Error(`no employee record for ${email}`);
  return emp;
}

async function employeeByCode(code) {
  const emp = await Employee.findOne({ employeeCode: code });
  if (!emp) throw new Error(`employee ${code} not found`);
  return emp;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`API ${API}\n`);

  token = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const superAdmin = await Employee.findOne({ userId: (await User.findOne({ email: ADMIN_EMAIL }))._id });
  const aarav = await employeeByCode('H&S-1004');
  const priya = await employeeByCode('H&S-1005');
  const rohan = await employeeByCode('H&S-1006');
  const neha = await employeeByCode('H&S-1007');
  const divya = await employeeByCode('H&S-1008');

  // ---------------------------------------------------------------- Admin content
  console.log('\n[A] Announcement, cities, gallery, bulk deals, bulk buy');

  await step('Announcement: admin save round-trip (re-saves the live text unchanged)', async () => {
    // Re-save the live announcement as it is, so the public ticker is not changed by this check.
    const pub = await must('GET', '/public/announcement', null);
    const current = pub.announcement ?? '';
    const isActive = pub.isActive !== false;
    await must('PUT', '/admin/announcement', token, { value: current, isActive });
    const again = await must('GET', '/public/announcement', null);
    if (again.announcement !== current) throw new Error('announcement text changed unexpectedly');
    return `live ticker unchanged (active=${isActive})`;
  });

  await step('Cities: create, update, delete', async () => {
    for (const [name, state, order] of [['Noida', 'Uttar Pradesh', 1], ['Dholera', 'Gujarat', 2]]) {
      const r = await call('POST', '/admin/cities', token, { name, state, order, isActive: true });
      if (![201, 409].includes(r.status)) throw new Error(`create ${name} -> ${r.status} ${r.data.message}`);
    }
    const list = await must('GET', '/admin/cities', token);
    const dholera = (Array.isArray(list) ? list : list.cities || []).find((c) => c.name === 'Dholera');
    if (!dholera) throw new Error('Dholera missing after create');
    await must('PUT', `/admin/cities/${dholera._id}`, token, { order: 2, isActive: true });
    const temp = await must('POST', '/admin/cities', token, { name: 'Delete Check City', state: 'Gujarat', order: 99 });
    const tempId = temp._id || temp.city?._id;
    await must('DELETE', `/admin/cities/${tempId}`, token, undefined, [200, 204]);
    return 'created Noida and Dholera, updated Dholera, deleted a temp city';
  });

  await step('Gallery: create (published and unpublished), update, delete', async () => {
    await must('POST', '/admin/gallery', token, { title: 'Dholera project site', category: 'PROJECT_SHOWCASE', imageUrl: IMAGE_URL, caption: 'Demo: main gate', order: 1, isPublished: false });
    await must('POST', '/admin/gallery', token, { title: 'Site visit day', category: 'SITE_VISITS', imageUrl: IMAGE_URL, caption: 'Demo: Sunday visit', order: 2, isPublished: false });
    const draft = await must('POST', '/admin/gallery', token, { title: 'Draft event photo', category: 'EVENTS_CONFERENCES', imageUrl: IMAGE_URL, isPublished: false });
    const draftId = draft._id || draft.item?._id;
    await must('PUT', `/admin/gallery/${draftId}`, token, { caption: 'Demo: not published yet' });
    const temp = await must('POST', '/admin/gallery', token, { title: 'Delete check photo', category: 'GENERAL', imageUrl: IMAGE_URL });
    await must('DELETE', `/admin/gallery/${temp._id || temp.item?._id}`, token, undefined, [200, 204]);
    const gallery = await must('GET', '/admin/gallery', token);
    const count = (Array.isArray(gallery) ? gallery : gallery.items || []).length;
    return `${count} items in admin gallery`;
  });

  let dealId = null;
  await step('Bulk deals: create, update, delete, and a package deal kept', async () => {
    const kept = await must('POST', '/admin/bulk-deals', token, {
      title: 'Dholera 10-plot package', dealType: 'PACKAGE', city: 'Dholera', state: 'Gujarat',
      location: 'Dholera SIR', ratePerUnit: 1800000, originalPriceDisplay: '₹2,00,00,000',
      bulkPriceDisplay: '₹1,80,00,000', discountPercentage: 10, minQuantity: 5, totalPackageUnits: 10,
      perks: ['Corner plot priority', 'Registry support'], isAvailable: false, isFeatured: false, description: 'Demo package deal'
    });
    dealId = kept._id || kept.deal?._id;
    const temp = await must('POST', '/admin/bulk-deals', token, { title: 'Delete check deal', dealType: 'PROJECT', ratePerUnit: 100 });
    await must('PUT', `/admin/bulk-deals/${temp._id || temp.deal?._id}`, token, { isAvailable: false });
    await must('DELETE', `/admin/bulk-deals/${temp._id || temp.deal?._id}`, token, undefined, [200, 204]);
    return 'created, updated and deleted a temp deal';
  });

  await step('Bulk deal request from the public site, then status moves', async () => {
    const req = await must('POST', '/public/bulk-deals/request', null, {
      name: 'Harish Menon', phone: '9700030001', email: 'harish.menon@example.com', bulkDealId: dealId,
      unitCount: 5, budgetRange: '₹1-2 Cr', city: 'Noida', message: 'Need 5 plots for a family trust'
    });
    const id = req.inquiryId;
    const list = await must('GET', '/bulk-buy-inquiries', token);
    const rows = Array.isArray(list) ? list : list.inquiries || list.data || [];
    if (!rows.some((r) => String(r._id) === String(id))) throw new Error('request not in admin list');
    await must('PUT', `/bulk-buy-inquiries/${id}/status`, token, { status: 'IN_PROGRESS' });
    await must('PUT', `/bulk-buy-inquiries/${id}/status`, token, { status: 'CONTACTED' });
    return 'request listed, IN_PROGRESS then CONTACTED';
  });

  await step('Bulk buy from the properties page: NEW, CONVERTED, REJECTED', async () => {
    const ids = [];
    for (const [name, phone, units] of [['Ravi Teja', '9700030002', 6], ['Neelam Sethi', '9700030003', 8], ['Arvind Kulkarni', '9700030004', 7]]) {
      const r = await must('POST', '/public/bulk-buy', null, { name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.com`, unitCount: units, budgetRange: '₹1-3 Cr', propertyType: 'PLOT', city: 'Dholera', state: 'Gujarat', message: 'Bulk enquiry' });
      ids.push(r.inquiryId);
    }
    await must('PUT', `/bulk-buy-inquiries/${ids[1]}/status`, token, { status: 'CONVERTED' });
    await must('PUT', `/bulk-buy-inquiries/${ids[2]}/status`, token, { status: 'REJECTED' });
    return '3 bulk buy requests, one CONVERTED, one REJECTED';
  });

  // ---------------------------------------------------------------- Properties
  console.log('\n[B] Properties: owner submit, admin approve/reject, admin CRUD, buyer inquiry');

  const OWNER_EMAIL = 'owner.demo@example.com';
  let ownerToken = null;
  await step('Property owner registers, is verified, and logs in', async () => {
    const r = await call('POST', '/auth/register-property-owner', null, {
      fullName: 'Demo Property Owner', email: OWNER_EMAIL, phone: '9810002001', password: OWNER_PASSWORD
    });
    if (![200, 201, 400, 409].includes(r.status)) throw new Error(`register -> ${r.status} ${r.data.message}`);
    await User.updateOne({ email: OWNER_EMAIL }, { isVerified: true });
    ownerToken = await login(OWNER_EMAIL, OWNER_PASSWORD);
    return r.status < 300 ? 'registered' : 'already registered';
  });

  const submitted = {};
  await step('Owner submits a property with KYC (goes to PENDING)', async () => {
    const payload = (title, price) => ({
      title, tagline: 'Demo listing', description: 'Owner-submitted plot for review',
      propertyType: 'RESIDENTIAL_PLOT', listingType: 'SALE', location: 'Sector 9', city: 'Noida', state: 'Uttar Pradesh',
      area: 'Sector 9', price, areaSqft: 1800, dimensions: '30x60', contactPhone: '9810002001', contactEmail: OWNER_EMAIL,
      kycInfo: { fullName: 'Demo Property Owner', idType: 'PAN', idNumber: 'ABCDE1234F', ownershipType: 'OWNER', declarationSigned: true }
    });
    submitted.approve = (await must('POST', '/properties/submit', ownerToken, payload('Noida Sector 9 corner plot', 4500000))).data.propertyId;
    submitted.reject = (await must('POST', '/properties/submit', ownerToken, payload('Noida plot with unclear papers', 3900000))).data.propertyId;
    const mine = await must('GET', '/properties/my', ownerToken);
    const rows = Array.isArray(mine) ? mine : mine.properties || mine.data || [];
    if (rows.length < 2) throw new Error(`owner sees ${rows.length} properties, expected 2`);
    return '2 submitted, both visible to the owner';
  });

  await step('Owner edits a pending property', async () => {
    await must('PUT', `/properties/my/${submitted.approve}`, ownerToken, { price: 4600000 });
    return 'price updated to 46,00,000';
  });

  await step('Admin approves one owner property and rejects the other', async () => {
    await must('POST', `/properties/${submitted.approve}/approve`, token);
    await must('POST', `/properties/${submitted.reject}/reject`, token, { reason: 'Ownership papers are not legible' });
    const approved = await Property.findById(submitted.approve);
    if (!approved || approved.approvalStatus !== 'APPROVED') throw new Error('approval not stored');
    return 'approved and rejected with reason';
  });

  await step('Admin lists a property directly, edits it, moves status, and deletes a temp one', async () => {
    const kept = await must('POST', '/properties', token, {
      title: 'Dholera showroom on main road', propertyType: 'SHOWROOM', listingType: 'RENT', status: 'AVAILABLE',
      price: 85000, city: 'Dholera', state: 'Gujarat', location: 'Dholera SIR', areaSqft: 900, bedrooms: 0,
      contactPhone: '9310000000', description: 'Demo rental showroom'
    });
    const keptId = kept._id || kept.property?._id;
    await must('PUT', `/properties/${keptId}`, token, { price: 90000 });
    await must('PATCH', `/properties/${keptId}/status`, token, { status: 'UPCOMING' });
    await must('PATCH', `/properties/${keptId}/status`, token, { status: 'AVAILABLE' });
    const temp = await must('POST', '/properties', token, { title: 'Delete check property', propertyType: 'LAND', listingType: 'SALE', status: 'AVAILABLE', price: 1 });
    await must('DELETE', `/properties/${temp._id || temp.property?._id}`, token, undefined, [200, 204]);
    submitted.kept = keptId;
    return 'created, edited, status UPCOMING -> AVAILABLE, temp deleted';
  });

  await step('Buyer inquiry on an approved property', async () => {
    await must('POST', `/public/properties/${submitted.approve}/buy-inquiry`, null, {
      name: 'Sanjay Kohli', phone: '9700030010', email: 'sanjay.kohli@example.com',
      message: 'Is the price negotiable?', budget: '₹40-50 lakh', inquiryIntent: 'BUY'
    });
    return 'buy inquiry stored';
  });

  // ---------------------------------------------------------------- Agents
  console.log('\n[C] Agents: application approve/reject, profile, yearly target, rank, requests, KYC');

  await step('Public agent application is approved by admin under Aarav', async () => {
    const user = await User.findOne({ email: 'karan.malhotra@example.com' });
    if (!user) throw new Error('karan.malhotra application not found; run seedRealFlowDemo first');
    const emp = await Employee.findOne({ userId: user._id });
    if (!emp) throw new Error('no employee record for Karan application');
    await must('POST', `/employees/${emp._id}/approve`, token, { parentId: String(aarav._id) });
    const after = await User.findById(user._id);
    if (after.approvalStatus !== 'APPROVED') throw new Error(`approvalStatus ${after.approvalStatus}`);
    return `Karan approved under ${aarav.employeeCode}`;
  });

  await step('Public agent application is rejected by admin', async () => {
    const r = await must('POST', '/public/agent-application', null, {
      fullName: 'Meena Joshi', email: 'meena.joshi@example.com', phone: '9810001030', password: AGENT_PASSWORD,
      sponsorCode: priya.employeeCode, message: 'Interested in plot sales'
    });
    const user = await User.findOne({ email: 'meena.joshi@example.com' });
    const emp = await Employee.findOne({ userId: user._id });
    if (!emp) throw new Error('no employee record for Meena application');
    await must('POST', `/employees/${emp._id}/reject`, token);
    const after = await User.findById(user._id);
    if (after.approvalStatus !== 'REJECTED' || after.isActive) throw new Error('rejection not stored');
    return 'Meena rejected, account inactive';
  });

  await step('Admin creates, edits, and deletes a temp agent', async () => {
    const created = await must('POST', '/employees', token, {
      fullName: 'Temp Agent Check', email: 'temp.check@example.com', phone: '9810001040', password: AGENT_PASSWORD, parentId: String(superAdmin._id)
    });
    const id = created.employee._id;
    await must('PUT', `/employees/${id}`, token, { fullName: 'Temp Agent Renamed' });
    const got = await must('GET', `/employees/${id}`, token);
    if (!String(JSON.stringify(got)).includes('Temp Agent Renamed')) throw new Error('rename not visible');
    await must('DELETE', `/employees/${id}`, token, undefined, [200, 204]);
    const gone = await call('GET', `/employees/${id}`, token);
    if (gone.status !== 404) throw new Error(`still visible after delete (${gone.status})`);
    return 'created, renamed, deleted';
  });

  await step('Agent updates own profile and bank details', async () => {
    const pt = await login('priya.patel@example.com', AGENT_PASSWORD);
    await must('PUT', '/agent/profile', pt, { phone: '9810001099' });
    await must('PUT', '/agent/bank', pt, {
      bankName: 'HDFC Bank', bankAccountName: 'Priya Patel', bankAccountNumber: '50100333444555', bankIfsc: 'HDFC0001234'
    });
    const home = await must('GET', '/agent/home', pt);
    if (!home) throw new Error('agent home empty');
    await must('GET', '/agent/yearly-plan', pt);
    await must('GET', '/agent/team-sales', pt);
    return 'profile and bank saved; home, yearly plan, team sales open';
  });

  await step('Admin sets a yearly target for an agent', async () => {
    await must('PUT', '/agent/yearly-target', token, { employeeId: String(aarav._id), yearlyTargetPlots: 12, yearlyTargetAmount: 3000000 });
    return `Aarav target 12 plots, ₹30,00,000`;
  });

  await step('Admin re-evaluates rank for two agents and reads the tree and summary', async () => {
    await must('POST', `/employees/${divya._id}/evaluate-rank`, token);
    await must('POST', `/mlm/evaluate-rank/${rohan._id}`, token);
    await must('GET', '/mlm/rank-rules', token);
    await must('GET', '/mlm/summary', token);
    await must('GET', '/mlm/tree', token);
    return 'rank re-evaluated, tree and summary load';
  });

  await step('Agent request: admin approves one pending plot request', async () => {
    const pending = await Plot.findOne({ status: 'PENDING', approvalStatus: 'PENDING_APPROVAL' });
    if (!pending) throw new Error('no pending agent request; run seedRealFlowDemo first');
    await must('PUT', `/plots/${pending._id}/status`, token, { status: 'BOOKED', ownerName: 'Prakash Joshi', ownerPhone: '9830099999', ownerEmail: 'prakash.joshi@example.com' });
    const after = await Plot.findById(pending._id);
    if (after.status !== 'BOOKED' || after.approvalStatus !== 'APPROVED') throw new Error(`plot ${after.status}/${after.approvalStatus}`);
    return `plot ${after.plotNo} approved as BOOKED`;
  });

  await step('Agent request: admin rejects another (plot goes back to AVAILABLE)', async () => {
    const free = await Plot.findOne({ status: 'AVAILABLE', $or: [{ totalCost: { $gt: 0 } }, { price: { $gt: 0 } }] }).sort({ projectId: 1, plotNo: 1 });
    const nehaToken = await login('neha.gupta@example.com', AGENT_PASSWORD);
    await must('PUT', `/plots/${free._id}/status`, nehaToken, { status: 'BOOKED', ownerName: 'Test Buyer', ownerPhone: '9830099998' });
    const requested = await Plot.findById(free._id);
    if (requested.status !== 'PENDING') throw new Error(`agent request left plot ${requested.status}`);
    await must('PUT', `/plots/${free._id}/status`, token, { status: 'AVAILABLE', inventoryOnly: true });
    const after = await Plot.findById(free._id);
    if (after.status !== 'AVAILABLE') throw new Error(`plot still ${after.status}`);
    return `plot ${after.plotNo} request rejected and released`;
  });

  await step('Booking: admin accepts a cancellation request', async () => {
    const b = await Booking.findOne({ status: 'CANCEL_REQUESTED' });
    if (!b) throw new Error('no CANCEL_REQUESTED booking; run seedRealFlowDemo first');
    await must('POST', `/bookings/${b._id}/accept-cancel`, token);
    const after = await Booking.findById(b._id);
    if (after.status !== 'CANCELLED') throw new Error(`booking ${after.status}`);
    return `${b.customerName} booking cancelled after request`;
  });

  await step('Booking: agent attaches a document', async () => {
    const b = await Booking.findOne({ status: 'CONFIRMED', agentEmployeeId: neha._id });
    if (!b) throw new Error('no CONFIRMED booking to attach to');
    const nt = await login('neha.gupta@example.com', AGENT_PASSWORD);
    await must('POST', `/bookings/${b._id}/documents`, nt, { url: IMAGE_URL, name: 'Booking form', type: 'BOOKING_FORM' });
    await must('GET', `/bookings/${b._id}`, nt);
    return `document added to ${b.customerName}`;
  });

  await step('Bookings list and reports load for admin', async () => {
    await must('GET', '/bookings', token);
    await must('GET', '/bookings/reports', token);
    return 'list and reports load';
  });

  await step('KYC: agent resubmits after rejection, admin approves', async () => {
    const nt = await login('neha.gupta@example.com', AGENT_PASSWORD);
    const r = await must('PUT', '/kyc/me', nt, {
      submit: true, firstName: 'Neha', surname: 'Gupta', dateOfBirth: '1990-05-15', address: '105, Sector 18, Noida, Uttar Pradesh',
      mobile: '9810002015', panNumber: 'PQRSX4005K', aadhaarNumber: '400010000015', accountHolderName: 'Neha Gupta',
      accountNumber: '501002000005', ifscCode: 'HDFC0001234', bankName: 'HDFC Bank', branchName: 'Noida Sector 18',
      panDocUrl: IMAGE_URL, aadhaarDocUrl: IMAGE_URL
    });
    const kyc = r.kyc || {};
    const id = kyc._id || kyc.id;
    if (!id || kyc.status !== 'SUBMITTED') throw new Error(`resubmit status ${kyc.status}`);
    await must('POST', `/kyc/${id}/approve`, token);
    const after = await AgentKyc.findById(id);
    if (after.status !== 'APPROVED') throw new Error(`kyc ${after.status}`);
    return 'Neha resubmitted and approved';
  });

  await step('KYC lists load for admin (all, by employee, by id)', async () => {
    const list = await must('GET', '/kyc', token);
    const rows = Array.isArray(list) ? list : list.kyc || list.items || list.data || [];
    if (rows.length) {
      await must('GET', `/kyc/${rows[0]._id}`, token);
    }
    await must('GET', `/kyc/employee/${divya._id}`, token);
    return `${rows.length} KYC records listed`;
  });

  // ---------------------------------------------------------------- Plots, projects, top-ups, reports
  console.log('\n[D] Projects, plots, uploads, top-ups, inquiries, notifications, reports');

  await step('Project: create, edit, read, delete (throwaway)', async () => {
    const created = await must('POST', '/projects', token, {
      name: 'QA Check Project', code: 'QA-CHECK-01', location: 'Test location', totalAreaSqft: 1000, basePricePerSqft: 1000
    });
    const id = created._id || created.project?._id;
    await must('PUT', `/projects/${id}`, token, { name: 'QA Check Project Renamed' });
    await must('GET', `/projects/${id}`, token);
    await must('DELETE', `/projects/${id}`, token, undefined, [200, 204]);
    if (await Project.exists({ _id: id })) throw new Error('project still exists after delete');
    return 'create, rename, read, delete';
  });

  await step('Plot: marker, document, CSV import, CSV export, plot maps', async () => {
    const plot = await Plot.findOne({ status: 'AVAILABLE' }).sort({ projectId: 1, plotNo: 1 });
    await must('PUT', `/plots/${plot._id}/marker`, token, { xPercent: 42.5, yPercent: 33.1 });
    await must('POST', `/plots/${plot._id}/documents`, token, { documentType: 'MAP_LAYOUT', title: 'Demo site plan', fileUrl: IMAGE_URL });
    await must('POST', '/plots/import-csv', token, {
      projectId: String(plot.projectId), plotsData: [{ 'Plot No': plot.plotNo, Dimensions: plot.dimensions || '30x60' }]
    });
    const csv = await call('GET', '/plots/export-csv', token);
    if (csv.status !== 200) throw new Error(`export-csv -> ${csv.status}`);
    await must('GET', '/plot-maps', token);
    return `marker, document, import of plot ${plot.plotNo}, CSV export`;
  });

  await step('Upload: a file goes to storage and returns a URL', async () => {
    if (!fs.existsSync(TEST_IMAGE)) throw new Error('test image missing');
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(TEST_IMAGE)], { type: 'image/png' }), 'demo-upload.png');
    const r = await call('POST', '/upload', token, form);
    if (![200, 201].includes(r.status)) throw new Error(`upload -> ${r.status} ${r.data.message || ''}`);
    return 'uploaded a test image';
  });

  await step('Agent top-up: resend notification', async () => {
    const row = await AgentTopUp.findOne();
    if (!row) throw new Error('no top-ups; run seedRealFlowDemo first');
    const r = await call('POST', `/agent-topups/${row._id}/notify`, token);
    if (![200, 201].includes(r.status)) throw new Error(`notify -> ${r.status} ${r.data.message || ''}`);
    return 'notification sent';
  });

  await step('Public inquiry: admin marks a plot enquiry as CONTACTED', async () => {
    const inq = await Inquiry.findOne({ email: 'tarun.gill@example.com' });
    if (!inq) throw new Error('no plot enquiry from tarun.gill; run seedRealFlowDemo first');
    await must('PUT', `/inquiries/${inq._id}/status`, token, { status: 'CONTACTED' });
    await must('GET', '/inquiries', token);
    return 'status moved';
  });

  await step('Notifications load and mark as read', async () => {
    await must('GET', '/notifications', token);
    await must('GET', '/notifications/unread-count', token);
    await must('PUT', '/notifications/mark-all-read', token);
    return 'read all';
  });

  await step('Dashboards, commission and payout screens load', async () => {
    for (const r of ['/dashboard/stats', '/dashboard/sales', '/dashboard/plots', '/commissions', '/commissions/summary', '/payouts']) {
      await must('GET', r, token);
    }
    return '6 screens load';
  });

  await step('Reports load (commission audit, revenue, MLM, payouts, plot ledger)', async () => {
    for (const r of ['/reports/commission-audit', '/reports/revenue', '/reports/mlm-performance', '/reports/payout-summary', '/reports/plot-ledger']) {
      await must('GET', r, token);
    }
    return '5 reports load';
  });

  await step('Auth: forgot-password sends a reset (no login change)', async () => {
    const r = await call('POST', '/auth/forgot-password', null, { email: OWNER_EMAIL });
    if (![200, 201].includes(r.status)) throw new Error(`forgot-password -> ${r.status}`);
    return 'request accepted';
  });

  // ---------------------------------------------------------------- Summary
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} flows passed`);
  if (failed.length) {
    console.log('Failed flows:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
  }
  await mongoose.disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
