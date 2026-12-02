/**
 * Deletes every AGENT login and the records tied to it, after writing a JSON
 * backup. Staff accounts, their employee rows, plots, bookings and sales stay.
 *
 * Usage: node scripts/resetAgents.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const agentUsers = await db.collection('users').find({ role: 'AGENT' }).toArray();
  const userIds = agentUsers.map((u) => u._id);
  const employees = await db.collection('employees').find({ userId: { $in: userIds } }).toArray();
  const employeeIds = employees.map((e) => e._id);

  const byEmployee = { employeeId: { $in: employeeIds } };
  const related = {
    agenttopups: await db.collection('agenttopups').find(byEmployee).toArray(),
    agentkycs: await db.collection('agentkycs').find(byEmployee).toArray(),
    payouts: await db.collection('payouts').find(byEmployee).toArray(),
    commissions: await db.collection('commissions').find(byEmployee).toArray(),
    notifications: await db.collection('notifications').find({ userId: { $in: userIds } }).toArray(),
  };

  const dir = path.join(__dirname, '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `agents-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ users: agentUsers, employees, ...related }, null, 2));
  console.log(`Backup written: ${file}`);

  const result = {
    users: (await db.collection('users').deleteMany({ _id: { $in: userIds } })).deletedCount,
    employees: (await db.collection('employees').deleteMany({ _id: { $in: employeeIds } })).deletedCount,
  };
  for (const name of ['agenttopups', 'agentkycs', 'payouts', 'commissions']) {
    result[name] = (await db.collection(name).deleteMany(byEmployee)).deletedCount;
  }
  result.notifications = (await db.collection('notifications').deleteMany({ userId: { $in: userIds } })).deletedCount;
  console.log('Deleted', JSON.stringify(result));

  const left = await db.collection('employees').find({}).project({ employeeCode: 1, currentRank: 1 }).toArray();
  console.log('Employees remaining', JSON.stringify(left));
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
