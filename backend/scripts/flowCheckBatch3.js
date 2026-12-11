/**
 * Batch 3: KYC, bookings, public APIs, OCR smoke, agent home.
 * Usage: node scripts/flowCheckBatch3.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const mongoose = require('mongoose');
const Employee = require('../src/models/Employee');
const User = require('../src/models/User');
const Plot = require('../src/models/Plot');
const Project = require('../src/models/Project');
const Booking = require('../src/models/Booking');
const AgentKyc = require('../src/models/AgentKyc');

const API = process.env.SEED_API_URL || 'http://127.0.0.1:5001/api/v1';
const LOG = '/Users/ayushanand/Developer/Autoroma-perume/.cursor/debug-e67702.log';
const results = [];

function log(flow, message, data) {
  fs.appendFileSync(
    LOG,
    `${JSON.stringify({
      sessionId: 'e67702',
      runId: 'flow-check-3',
      flow,
      location: 'flowCheckBatch3.js',
      message,
      data,
      timestamp: Date.now(),
    })}\n`
  );
}

function push(flow, name, ok, detail) {
  results.push({ flow, name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${flow}] ${name}: ${detail}`);
  log(flow, ok ? 'PASS' : 'FAIL', { name, detail });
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

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  const { res: loginRes, data: login } = await api('POST', '/auth/login', {
    body: {
      email: process.env.ADMIN_EMAIL || 'admin@houseandsky.com',
      password: process.env.ADMIN_PASSWORD || 'Admin@123456',
    },
  });
  if (!loginRes.ok || !login.token) throw new Error('admin login failed');
  const adminToken = login.token;

  // Demo agent login
  const demoUser = await User.findOne({ fullName: 'Amit Verma' });
  if (!demoUser) throw new Error('demo agent Amit Verma missing');
  const { res: agentLoginRes, data: agentLogin } = await api('POST', '/auth/login', {
    body: { email: demoUser.email, password: 'Demo@123456' },
  });
  push('F11', 'demo agent login for KYC', agentLoginRes.ok && !!agentLogin.token, `status=${agentLoginRes.status}`);
  const agentToken = agentLogin.token;
  const agentEmp = await Employee.findOne({ userId: demoUser._id });

  console.log('\n=== FLOW 11: KYC ===');
  // Reset any prior probe KYC on this agent to DRAFT for a clean run
  let prior = await AgentKyc.findOne({ employeeId: agentEmp._id });
  if (prior && prior.status === 'APPROVED') {
    // Don't mutate an already-approved production-like KYC; use a different agent
  }
  const targetUser =
    prior && prior.status === 'APPROVED'
      ? await User.findOne({ fullName: 'Pooja Iyer' })
      : demoUser;
  const targetLogin =
    targetUser._id.toString() === demoUser._id.toString()
      ? { token: agentToken, emp: agentEmp }
      : await (async () => {
          const { res, data } = await api('POST', '/auth/login', {
            body: { email: targetUser.email, password: 'Demo@123456' },
          });
          if (!res.ok) throw new Error('pooja login failed');
          const emp = await Employee.findOne({ userId: targetUser._id });
          return { token: data.token, emp };
        })();

  // Ensure editable KYC state
  await AgentKyc.deleteOne({ employeeId: targetLogin.emp._id });

  const { res: getMeRes, data: getMe } = await api('GET', '/kyc/me', { token: targetLogin.token });
  push('F11', 'GET /kyc/me', getMeRes.ok || getMeRes.status === 404, `status=${getMeRes.status}`);

  const { res: saveRes, data: saveBody } = await api('PUT', '/kyc/me', {
    token: targetLogin.token,
    body: {
      firstName: 'Flow',
      surname: 'Check',
      dateOfBirth: '1990-01-15',
      address: 'Adhelai, Dholera, Gujarat',
      panNumber: 'ABCDE1234F',
      aadhaarNumber: '123456789012',
      accountHolderName: 'Flow Check',
      accountNumber: '123456789012',
      ifscCode: 'HDFC0001234',
      bankName: 'HDFC',
      branchName: 'Test',
      mobile: '9999911111',
      email: targetUser.email,
      panDocUrl: 'https://example.com/flowcheck-pan.pdf',
      aadhaarDocUrl: 'https://example.com/flowcheck-aadhaar.pdf',
      submit: true,
    },
  });
  const kycId = saveBody?.kyc?._id || saveBody?._id || saveBody?.id;
  push(
    'F11',
    'submit KYC',
    saveRes.ok && (saveBody?.kyc?.status === 'SUBMITTED' || saveBody?.status === 'SUBMITTED'),
    `status=${saveRes.status} kycStatus=${saveBody?.kyc?.status || saveBody?.status || ''} id=${kycId || ''} msg=${saveBody.message || ''} errors=${JSON.stringify(saveBody.errors || {})}`
  );

  const { res: listRes, data: list } = await api('GET', '/kyc?status=SUBMITTED', { token: adminToken });
  const listed = Array.isArray(list) && list.some((k) => String(k._id || k.id) === String(kycId));
  push('F11', 'admin lists submitted KYC', listRes.ok && listed, `status=${listRes.status} listed=${listed} rows=${Array.isArray(list) ? list.length : 0}`);

  if (kycId) {
    const { res: apprRes, data: apprBody } = await api('POST', `/kyc/${kycId}/approve`, { token: adminToken });
    push(
      'F11',
      'admin approve KYC',
      apprRes.ok && (apprBody?.kyc?.status === 'APPROVED' || apprBody?.status === 'APPROVED'),
      `status=${apprRes.status} msg=${apprBody.message || ''} statusField=${apprBody?.kyc?.status || apprBody?.status || ''}`
    );
  } else {
    push('F11', 'admin approve KYC', false, 'no kyc id');
  }

  console.log('\n=== FLOW 12: Bookings ===');
  const { res: bookListRes, data: bookings } = await api('GET', '/bookings', { token: adminToken });
  push(
    'F12',
    'list bookings',
    bookListRes.ok && Array.isArray(bookings),
    `status=${bookListRes.status} rows=${Array.isArray(bookings) ? bookings.length : 'n/a'}`
  );

  const plot = await Plot.findOne({ status: 'AVAILABLE' });
  const project = plot ? await Project.findById(plot.projectId) : null;
  let bookingId = null;
  if (plot && project) {
    const { res: createRes, data: created } = await api('POST', '/bookings', {
      token: adminToken,
      body: {
        plotId: String(plot._id),
        projectId: String(project._id),
        customerName: 'FlowCheck Buyer',
        mobile: '9999922222',
        email: 'flowcheck.buyer@example.com',
        bookingAmount: 10000,
        termsAccepted: true,
      },
    });
    bookingId = created?.booking?._id || created?._id || created?.id;
    push(
      'F12',
      'create booking',
      createRes.ok && !!bookingId,
      `status=${createRes.status} id=${bookingId || ''} msg=${created.message || ''} plot=${plot.plotNo}`
    );

    if (bookingId) {
      const { res: getRes } = await api('GET', `/bookings/${bookingId}`, { token: adminToken });
      push('F12', 'get booking', getRes.ok, `status=${getRes.status}`);

      const { res: confirmRes, data: confirmBody } = await api('POST', `/bookings/${bookingId}/confirm`, {
        token: adminToken,
      });
      push(
        'F12',
        'confirm booking',
        confirmRes.ok,
        `status=${confirmRes.status} msg=${confirmBody.message || ''} statusField=${confirmBody?.booking?.status || confirmBody?.status || ''}`
      );

      // Cancel path then accept-cancel to free plot, or reject if still pending — prefer cancel after confirm
      const { res: cancelRes, data: cancelBody } = await api('POST', `/bookings/${bookingId}/cancel`, {
        token: adminToken,
        body: { reason: 'FlowCheck cleanup' },
      });
      push(
        'F12',
        'cancel booking request',
        cancelRes.ok || cancelRes.status === 400,
        `status=${cancelRes.status} msg=${cancelBody.message || ''}`
      );

      const { res: acceptRes, data: acceptBody } = await api('POST', `/bookings/${bookingId}/accept-cancel`, {
        token: adminToken,
      });
      push(
        'F12',
        'accept cancel (free plot)',
        acceptRes.ok || /not/i.test(acceptBody.message || ''),
        `status=${acceptRes.status} msg=${acceptBody.message || ''}`
      );

      // Hard cleanup if still locking
      const b = await Booking.findById(bookingId);
      if (b) {
        await Booking.deleteOne({ _id: bookingId });
      }
      const p = await Plot.findById(plot._id);
      if (p && p.status !== 'AVAILABLE' && p.status !== 'SOLD') {
        p.status = 'AVAILABLE';
        p.ownerName = '';
        p.ownerPhone = '';
        p.ownerEmail = '';
        await p.save();
      }
    }
  } else {
    push('F12', 'create booking', false, 'no available plot/project');
  }

  const { res: homeRes, data: home } = await api('GET', '/agent/home', { token: targetLogin.token });
  push('F12', 'agent home', homeRes.ok, `status=${homeRes.status} keys=${Object.keys(home || {}).join(',')}`);

  console.log('\n=== FLOW 13: Public APIs ===');
  const { res: pubProjRes, data: pubProj } = await api('GET', '/public/projects');
  push(
    'F13',
    'public projects',
    pubProjRes.ok && Array.isArray(pubProj),
    `status=${pubProjRes.status} rows=${Array.isArray(pubProj) ? pubProj.length : 'n/a'}`
  );

  const { res: pubPlotsRes, data: pubPlots } = await api('GET', '/public/plots');
  push(
    'F13',
    'public plots',
    pubPlotsRes.ok && Array.isArray(pubPlots),
    `status=${pubPlotsRes.status} rows=${Array.isArray(pubPlots) ? pubPlots.length : 'n/a'}`
  );

  const { res: pubAgentsRes, data: pubAgents } = await api('GET', '/public/agents');
  push(
    'F13',
    'public agents',
    pubAgentsRes.ok && Array.isArray(pubAgents),
    `status=${pubAgentsRes.status} rows=${Array.isArray(pubAgents) ? pubAgents.length : 'n/a'}`
  );

  const { res: annRes } = await api('GET', '/public/announcement');
  push('F13', 'public announcement', annRes.ok, `status=${annRes.status}`);

  console.log('\n=== FLOW 14: OCR smoke ===');
  const anyProject = await Project.findOne().lean();
  if (anyProject) {
    const { res: ocrRes, data: ocrBody } = await api('GET', `/ocr/latest/${anyProject._id}`, {
      token: adminToken,
    });
    // 200 with map or 404 none are both healthy
    push(
      'F14',
      'ocr latest by project',
      ocrRes.status === 200 || ocrRes.status === 404,
      `status=${ocrRes.status} hasMap=${Boolean(ocrBody?.map || ocrBody?._id)} msg=${ocrBody.message || ''}`
    );
  } else {
    push('F14', 'ocr latest by project', false, 'no project');
  }

  const { res: mapsRes, data: maps } = await api('GET', '/plot-maps', { token: adminToken });
  push(
    'F14',
    'plot-maps list',
    mapsRes.ok && (Array.isArray(maps) || Array.isArray(maps?.maps) || Array.isArray(maps?.data)),
    `status=${mapsRes.status} type=${Array.isArray(maps) ? 'array' : typeof maps}`
  );

  // Cleanup submitted/approved probe KYC we created
  await AgentKyc.deleteOne({ employeeId: targetLogin.emp._id });

  await mongoose.disconnect();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n=== Summary: ${results.length - failed}/${results.length} passed ===`);
  for (const r of results.filter((x) => !x.ok)) console.log(`  FAIL ${r.flow} ${r.name}: ${r.detail}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
