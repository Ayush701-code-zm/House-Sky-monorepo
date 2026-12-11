/**
 * Batch 4: reports, gallery/cities/bulk deals, properties, dashboard/settings.
 * Usage: node scripts/flowCheckBatch4.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');

const API = process.env.SEED_API_URL || 'http://127.0.0.1:5001/api/v1';
const LOG = '/Users/ayushanand/Developer/Autoroma-perume/.cursor/debug-e67702.log';
const results = [];

function log(flow, message, data) {
  fs.appendFileSync(
    LOG,
    `${JSON.stringify({
      sessionId: 'e67702',
      runId: 'flow-check-4',
      flow,
      location: 'flowCheckBatch4.js',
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

function okArrayOrObject(res, data) {
  return res.ok && (Array.isArray(data) || (data && typeof data === 'object'));
}

async function main() {
  const { res: loginRes, data: login } = await api('POST', '/auth/login', {
    body: {
      email: process.env.ADMIN_EMAIL || 'admin@houseandsky.com',
      password: process.env.ADMIN_PASSWORD || 'Admin@123456',
    },
  });
  push('F15', 'admin login', loginRes.ok && !!login.token, `status=${loginRes.status}`);
  if (!login.token) process.exit(1);
  const token = login.token;

  console.log('\n=== FLOW 15: Reports ===');
  const reportPaths = [
    '/reports/commission-audit',
    '/reports/revenue',
    '/reports/mlm-performance',
    '/reports/payout-summary',
    '/reports/plot-ledger',
    '/bookings/reports',
  ];
  for (const path of reportPaths) {
    const { res, data } = await api('GET', path, { token });
    push(
      'F15',
      path,
      okArrayOrObject(res, data),
      `status=${res.status} keys=${Array.isArray(data) ? `array:${data.length}` : Object.keys(data || {}).join(',')}`
    );
  }

  console.log('\n=== FLOW 16: Gallery / cities / bulk deals ===');
  const publicReads = [
    ['/public/gallery', 'public gallery'],
    ['/public/cities', 'public cities'],
    ['/public/bulk-deals', 'public bulk deals'],
    ['/public/bulk-deals/locations', 'public bulk deal locations'],
    ['/public/frontend-stats', 'frontend stats'],
  ];
  for (const [path, name] of publicReads) {
    const { res, data } = await api('GET', path);
    push('F16', name, okArrayOrObject(res, data), `status=${res.status}`);
  }

  const adminReads = [
    ['/admin/gallery', 'admin gallery'],
    ['/admin/cities', 'admin cities'],
    ['/admin/bulk-deals', 'admin bulk deals'],
  ];
  for (const [path, name] of adminReads) {
    const { res, data } = await api('GET', path, { token });
    push('F16', name, okArrayOrObject(res, data), `status=${res.status}`);
  }

  console.log('\n=== FLOW 17: Properties ===');
  const { res: propsRes, data: props } = await api('GET', '/properties', { token });
  push(
    'F17',
    'admin properties list',
    propsRes.ok && (Array.isArray(props) || Array.isArray(props?.properties)),
    `status=${propsRes.status} rows=${Array.isArray(props) ? props.length : Array.isArray(props?.properties) ? props.properties.length : 'n/a'}`
  );

  const { res: pubPropsRes, data: pubProps } = await api('GET', '/public/properties');
  push(
    'F17',
    'public properties',
    pubPropsRes.ok && (Array.isArray(pubProps) || Array.isArray(pubProps?.properties)),
    `status=${pubPropsRes.status}`
  );

  const { res: locRes } = await api('GET', '/public/properties/locations');
  push('F17', 'public property locations', locRes.ok, `status=${locRes.status}`);

  const { res: myPropsRes } = await api('GET', '/properties/my', { token });
  push('F17', 'my properties', myPropsRes.ok, `status=${myPropsRes.status}`);

  const { res: projectsRes, data: projects } = await api('GET', '/projects', { token });
  push(
    'F17',
    'projects list',
    projectsRes.ok && Array.isArray(projects),
    `status=${projectsRes.status} rows=${Array.isArray(projects) ? projects.length : 'n/a'}`
  );

  const { res: plotsRes, data: plots } = await api('GET', '/plots', { token });
  push(
    'F17',
    'plots list',
    plotsRes.ok && (Array.isArray(plots) || Array.isArray(plots?.plots)),
    `status=${plotsRes.status}`
  );

  console.log('\n=== FLOW 18: Dashboard + settings ===');
  const { res: dashRes, data: dash } = await api('GET', '/dashboard/stats', { token });
  push(
    'F18',
    'dashboard stats',
    dashRes.ok && dash && typeof dash === 'object',
    `status=${dashRes.status} keys=${Object.keys(dash || {}).join(',')}`
  );

  const { res: settingsRes, data: settings } = await api('GET', '/admin/settings', { token });
  push(
    'F18',
    'admin settings',
    settingsRes.ok && settings && typeof settings === 'object',
    `status=${settingsRes.status} keys=${Object.keys(settings || {}).join(',')}`
  );

  const { res: annRes } = await api('GET', '/public/announcement');
  push('F18', 'announcement', annRes.ok, `status=${annRes.status}`);

  // Notifications list if present
  for (const path of ['/notifications', '/notifications/me', '/admin/notifications']) {
    const { res } = await api('GET', path, { token });
    if (res.status !== 404) {
      push('F18', `notifications ${path}`, res.ok || res.status === 401, `status=${res.status}`);
      break;
    }
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n=== Summary: ${results.length - failed}/${results.length} passed ===`);
  for (const r of results.filter((x) => !x.ok)) console.log(`  FAIL ${r.flow} ${r.name}: ${r.detail}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
