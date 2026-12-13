/**
 * Systematically seed differentiated demo activity through the live API
 * (plot status updates with real sellers → commission engine), not by
 * writing commission rows or inventing ranks in Mongo.
 *
 * Usage: node scripts/seedDifferentiatedDemo.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const API = process.env.SEED_API_URL || 'http://127.0.0.1:5001/api/v1';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@houseandsky.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@123456';

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`${method} ${path} → ${res.status}: ${data?.message || JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  const login = await api('POST', '/auth/login', {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }
  });
  const token = login.token;

  const employees = await api('GET', '/employees', { token });
  const byCode = Object.fromEntries(
    employees.map((e) => [e.employeeCode, e])
  );

  // Sellers at different ranks so the ledger shows gap differentials.
  const salePlan = [
    { code: 'H&S-1010', label: 'Amit Verma (Advisor 5%)', buyer: 'Buyer Alpha' },
    { code: 'H&S-1012', label: 'Sneha Reddy (Team Leader 8%)', buyer: 'Buyer Beta' },
    { code: 'H&S-1028', label: 'Divya Saxena (Advisor 5%)', buyer: 'Buyer Gamma' },
    { code: 'H&S-1007', label: 'Rohan Mehta (Sales Manager 15%)', buyer: 'Buyer Delta' },
    { code: 'H&S-1032', label: 'Ayush Anand (Advisor 5%)', buyer: 'Buyer Epsilon' }
  ];

  for (const step of salePlan) {
    if (!byCode[step.code]) {
      throw new Error(`Missing employee ${step.code} — run rank demo seed first`);
    }
  }

  const projects = await api('GET', '/projects', { token });
  if (!projects.length) throw new Error('No projects found');

  // Prefer plots from the first project with inventory; fall back to any list.
  let available = [];
  for (const project of projects) {
    const pid = project._id || project.id;
    const plots = await api('GET', `/plots?projectId=${pid}`, { token });
    available = plots.filter((p) => p.status === 'AVAILABLE');
    if (available.length >= salePlan.length + 4) break;
  }
  if (available.length < salePlan.length + 4) {
    const all = await api('GET', '/plots', { token });
    available = all.filter((p) => p.status === 'AVAILABLE');
  }
  if (available.length < salePlan.length + 4) {
    throw new Error(`Need at least ${salePlan.length + 4} AVAILABLE plots, found ${available.length}`);
  }

  console.log(`Using ${available.length} available plots from inventory`);

  const sold = [];
  for (let i = 0; i < salePlan.length; i += 1) {
    const plot = available[i];
    const step = salePlan[i];
    const seller = byCode[step.code];
    const sellerId = seller._id || seller.id;
    const plotId = plot._id || plot.id;

    const updated = await api('PUT', `/plots/${plotId}/status`, {
      token,
      body: {
        status: 'SOLD',
        sellerEmployeeId: sellerId,
        ownerName: step.buyer,
        ownerPhone: `98${String(70000000 + i).slice(-8)}`,
        ownerEmail: `buyer.${i + 1}.demo@houseandsky.local`,
        paymentMode: i % 2 === 0 ? 'UPI' : 'NET_BANKING',
        paidAmount: plot.totalCost || plot.price || 0
      }
    });

    sold.push({
      plotNo: updated.plotNo || plot.plotNo,
      seller: step.label,
      amount: updated.totalCost || updated.price || plot.totalCost || plot.price
    });
    console.log(`SOLD plot ${sold[sold.length - 1].plotNo} → ${step.label}`);
  }

  // Inventory variety (no commission): booked / pending / agreement.
  const booked = available[salePlan.length];
  await api('PUT', `/plots/${booked._id || booked.id}/status`, {
    token,
    body: {
      status: 'BOOKED',
      ownerName: 'Hold Customer One',
      ownerPhone: '9811111101',
      ownerEmail: 'hold1.demo@houseandsky.local',
      paidAmount: 50000
    }
  });
  console.log(`BOOKED plot ${booked.plotNo}`);

  const pending = available[salePlan.length + 1];
  await api('PUT', `/plots/${pending._id || pending.id}/status`, {
    token,
    body: {
      status: 'PENDING',
      ownerName: 'Pending Customer Two',
      ownerPhone: '9811111102',
      ownerEmail: 'pending2.demo@houseandsky.local'
    }
  });
  console.log(`PENDING plot ${pending.plotNo}`);

  const agreement = available[salePlan.length + 2];
  await api('PUT', `/plots/${agreement._id || agreement.id}/status`, {
    token,
    body: {
      status: 'AGREEMENT',
      ownerName: 'Agreement Customer Three',
      ownerPhone: '9811111103',
      ownerEmail: 'agreement3.demo@houseandsky.local',
      paidAmount: 100000
    }
  });
  console.log(`AGREEMENT plot ${agreement.plotNo}`);

  // One top-up (wallet only — must not create a sale/commission).
  const topUpAgent = byCode['H&S-1033'] || byCode['H&S-1032'];
  if (topUpAgent) {
    const top = await api('POST', '/agent-topups', {
      token,
      body: {
        employeeId: topUpAgent._id || topUpAgent.id,
        amount: 2500,
        paymentNote: 'Differentiated demo top-up (not a sale)'
      }
    });
    console.log(
      `TOP-UP ${topUpAgent.employeeCode} ₹2500 email=${top.topUp?.emailStatus || 'n/a'}`
    );
  }

  // Cron/manual path for any sold-with-seller still missing commissions.
  const run = await api('POST', '/commissions/run', { token });
  console.log('Commission run:', JSON.stringify(run));

  const commissions = await api('GET', '/commissions', { token });
  const list = Array.isArray(commissions) ? commissions : commissions.commissions || commissions.data || [];
  console.log(`\nCommission rows now: ${list.length}`);
  const byAgent = {};
  for (const c of list) {
    const name = c.employeeId?.userId?.fullName || c.employee?.fullName || c.employeeId || '?';
    const key = `${name}|${c.rankAtSale}|diff ${c.differentialRate}%`;
    byAgent[key] = (byAgent[key] || 0) + Number(c.commissionAmount || 0);
  }
  console.log('Grouped ledger:');
  Object.entries(byAgent)
    .sort((a, b) => b[1] - a[1])
    .forEach(([k, amt]) => console.log(`  ${k} → ₹${amt.toLocaleString('en-IN')}`));

  console.log('\nDone. Refresh Commissions Ledger + Dashboard proof modals.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
