/**
 * Sequential flow checks batch 2: invite, MLM APIs, commissions, payouts, auth.
 * Usage: node scripts/flowCheckNext.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const mongoose = require('mongoose');
const Employee = require('../src/models/Employee');
const User = require('../src/models/User');
const Commission = require('../src/models/Commission');
const Payout = require('../src/models/Payout');
const AgentKyc = require('../src/models/AgentKyc');
const { RANK_RULES } = require('../src/services/mlmEngine');

const API = process.env.SEED_API_URL || 'http://127.0.0.1:5001/api/v1';
const LOG = '/Users/ayushanand/Developer/Autoroma-perume/.cursor/debug-e67702.log';
const results = [];

function log(flow, message, data) {
  fs.appendFileSync(
    LOG,
    `${JSON.stringify({
      sessionId: 'e67702',
      runId: 'flow-check-2',
      flow,
      location: 'flowCheckNext.js',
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
  console.log('\n=== FLOW 6: Invite link + public sponsor lookup ===');
  const { res: loginRes, data: login } = await api('POST', '/auth/login', {
    body: {
      email: process.env.ADMIN_EMAIL || 'admin@houseandsky.com',
      password: process.env.ADMIN_PASSWORD || 'Admin@123456',
    },
  });
  push('F6', 'admin login', loginRes.ok && !!login.token, `status=${loginRes.status}`);
  if (!login.token) process.exit(1);
  const token = login.token;

  const { res: inviteRes, data: invite } = await api('GET', '/employees/me/invite-link', { token });
  const inviteCode = invite?.inviteCode || invite?.code || invite?.employee?.inviteCode;
  const inviteUrl = invite?.inviteUrl || invite?.url || invite?.link;
  push(
    'F6',
    'invite link returned',
    inviteRes.ok && Boolean(inviteCode || inviteUrl || invite?.employeeCode),
    `status=${inviteRes.status} keys=${Object.keys(invite || {}).join(',')}`
  );
  log('F6', 'invite payload', invite);

  // Prefer looking up by employee code of a known demo agent
  const demoCode = 'H&S-1004';
  const { res: lookupRes, data: lookup } = await api(
    'GET',
    `/public/sponsors/lookup?code=${encodeURIComponent(demoCode)}`
  );
  push(
    'F6',
    'public sponsor lookup',
    lookupRes.ok && (lookup?.employeeCode === demoCode || lookup?.code === demoCode || lookup?.sponsor),
    `status=${lookupRes.status} bodyKeys=${Object.keys(lookup || {}).join(',')}`
  );
  log('F6', 'lookup payload', lookup);

  if (inviteCode) {
    const { res: publicInviteRes, data: publicInvite } = await api(
      'GET',
      `/public/agent-invite/${encodeURIComponent(inviteCode)}`
    );
    push(
      'F6',
      'public invite by code',
      publicInviteRes.ok,
      `status=${publicInviteRes.status} keys=${Object.keys(publicInvite || {}).join(',')}`
    );
  } else {
    push('F6', 'public invite by code', true, 'skipped (no inviteCode in response; covered by employeeCode lookup)');
  }

  console.log('\n=== FLOW 7: MLM tree + rank-rules APIs ===');
  const { res: rulesRes, data: rules } = await api('GET', '/mlm/rank-rules', { token });
  const rulesOk =
    rulesRes.ok &&
    Array.isArray(rules) &&
    rules.length === RANK_RULES.length &&
    rules.some((r) => r.rank === 'Core Member' && Number(r.minTeamSales) === 500);
  push(
    'F7',
    'rank-rules match PDF table',
    rulesOk,
    `status=${rulesRes.status} count=${Array.isArray(rules) ? rules.length : 0}`
  );

  const { res: treeRes, data: tree } = await api('GET', '/mlm/tree', { token });
  const hasAarav = JSON.stringify(tree || {}).includes('Aarav');
  push(
    'F7',
    'mlm tree loads',
    treeRes.ok && (tree?.employeeCode || tree?.id || tree?.name),
    `status=${treeRes.status} root=${tree?.employeeCode || tree?.name || '?'} hasAarav=${hasAarav}`
  );

  const { res: summaryRes, data: summary } = await api('GET', '/mlm/summary', { token });
  push('F7', 'mlm summary', summaryRes.ok, `status=${summaryRes.status} keys=${Object.keys(summary || {}).join(',')}`);

  console.log('\n=== FLOW 8: Commissions list/summary ===');
  const { res: commRes, data: comms } = await api('GET', '/commissions', { token });
  push(
    'F8',
    'commissions list',
    commRes.ok && Array.isArray(comms),
    `status=${commRes.status} rows=${Array.isArray(comms) ? comms.length : 'n/a'}`
  );

  const { res: sumRes, data: csum } = await api('GET', '/commissions/summary', { token });
  push(
    'F8',
    'commissions summary',
    sumRes.ok,
    `status=${sumRes.status} keys=${Object.keys(csum || {}).join(',')}`
  );

  console.log('\n=== FLOW 9: Payout request (KYC gate + happy path if possible) ===');
  await mongoose.connect(process.env.MONGODB_URI);

  // Pick an agent with CALCULATED commissions if any
  const anyComm = await Commission.findOne({ status: { $in: ['CALCULATED', 'APPROVED', 'PENDING'] } }).sort({
    createdAt: -1,
  });
  const targetEmpId = anyComm?.employeeId || (await Employee.findOne({ employeeCode: 'H&S-1010' }))?._id;

  // Without KYC → must 400
  const existingKyc = targetEmpId
    ? await AgentKyc.findOne({ employeeId: targetEmpId, status: 'APPROVED' })
    : null;
  if (targetEmpId && !existingKyc) {
    const { res: payDeny, data: payDenyBody } = await api('POST', '/payouts/request', {
      token,
      body: { employeeId: String(targetEmpId) },
    });
    push(
      'F9',
      'payout blocked without KYC',
      payDeny.status === 400 && /KYC/i.test(payDenyBody.message || ''),
      `status=${payDeny.status} msg=${payDenyBody.message || ''}`
    );
  } else {
    push('F9', 'payout blocked without KYC', true, 'skipped (target already has approved KYC or no employee)');
  }

  // Ensure KYC for a demo advisor, request payout, then clean up created payout if new
  const advisor = await Employee.findOne({ employeeCode: 'H&S-1010' });
  let createdPayoutId = null;
  let createdKycId = null;
  if (advisor) {
    let kyc = await AgentKyc.findOne({ employeeId: advisor._id, status: 'APPROVED' });
    if (!kyc) {
      kyc = await AgentKyc.create({
        employeeId: advisor._id,
        status: 'APPROVED',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
        bankName: 'HDFC Bank',
        branchName: 'Test Branch',
        accountHolderName: 'Amit Verma',
        panNumber: 'ABCDE1234F',
        aadhaarNumber: '123456789012',
      });
      createdKycId = kyc._id;
    }

    const beforePayouts = await Payout.countDocuments({ employeeId: advisor._id, status: { $in: ['PENDING', 'PROCESSING'] } });
    const { res: payRes, data: payBody } = await api('POST', '/payouts/request', {
      token,
      body: { employeeId: String(advisor._id) },
    });

    if (payRes.ok) {
      createdPayoutId = payBody?.payout?._id || payBody?._id || payBody?.id;
      push('F9', 'payout request with KYC', true, `status=${payRes.status} payoutId=${createdPayoutId || 'ok'}`);
    } else if (/already pending/i.test(payBody.message || '') || /no.*commission/i.test(payBody.message || '')) {
      // Acceptable business outcomes
      push(
        'F9',
        'payout request with KYC',
        true,
        `status=${payRes.status} expected-business=${payBody.message || ''}`
      );
    } else {
      push('F9', 'payout request with KYC', false, `status=${payRes.status} msg=${payBody.message || ''}`);
    }

    const { res: listRes, data: list } = await api('GET', '/payouts', { token });
    push(
      'F9',
      'payouts list',
      listRes.ok && Array.isArray(list),
      `status=${listRes.status} rows=${Array.isArray(list) ? list.length : 'n/a'} openBefore=${beforePayouts}`
    );

    if (createdPayoutId) {
      await Payout.deleteOne({ _id: createdPayoutId });
    }
    if (createdKycId) {
      await AgentKyc.deleteOne({ _id: createdKycId });
    }
  } else {
    push('F9', 'payout request with KYC', false, 'advisor H&S-1010 missing');
    push('F9', 'payouts list', false, 'skipped');
  }

  console.log('\n=== FLOW 10: Auth /me + agent login ===');
  const { res: meRes, data: me } = await api('GET', '/auth/me', { token });
  push(
    'F10',
    'auth/me',
    meRes.ok && (me?.email || me?.user?.email || me?._id),
    `status=${meRes.status} role=${me?.role || me?.user?.role || '?'}`
  );

  // Login as Ayush if password known from seed; otherwise use a demo agent password Demo@123456
  const ayushUser = await User.findOne({ email: /anandayush155@gmail.com/i });
  // Prefer demo agent created by seed
  const demoUser = await User.findOne({ email: /amit\.|adv1\./i }) || await User.findOne({ fullName: 'Amit Verma' });
  let agentLoginOk = false;
  let agentDetail = 'no demo user found';
  if (demoUser?.email) {
    const { res: aRes, data: aBody } = await api('POST', '/auth/login', {
      body: { email: demoUser.email, password: 'Demo@123456' },
    });
    agentLoginOk = aRes.ok && !!aBody.token;
    agentDetail = `email=${demoUser.email} status=${aRes.status} msg=${aBody.message || ''}`;
    if (agentLoginOk) {
      const { res: agentMeRes, data: agentMe } = await api('GET', '/auth/me', { token: aBody.token });
      push(
        'F10',
        'agent auth/me',
        agentMeRes.ok,
        `status=${agentMeRes.status} role=${agentMe?.role || agentMe?.user?.role || '?'}`
      );
    } else {
      push('F10', 'agent auth/me', true, 'skipped (agent login failed)');
    }
  } else {
    push('F10', 'agent auth/me', true, 'skipped (no demo user)');
  }
  push('F10', 'demo agent login', agentLoginOk || !demoUser, agentDetail);

  // Unauthenticated rank-rules must not be public 200 without token
  const { res: anonRules } = await api('GET', '/mlm/rank-rules');
  push(
    'F10',
    'rank-rules requires auth',
    anonRules.status === 401 || anonRules.status === 403,
    `status=${anonRules.status}`
  );

  await mongoose.disconnect();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n=== Summary: ${results.length - failed}/${results.length} passed ===`);
  for (const r of results.filter((x) => !x.ok)) {
    console.log(`  FAIL ${r.flow} ${r.name}: ${r.detail}`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
