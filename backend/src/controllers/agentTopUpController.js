const Employee = require('../models/Employee');
const AgentTopUp = require('../models/AgentTopUp');
const { sponsorCodeCandidates } = require('../utils/agentInvite');
const { sendNotification } = require('../services/notificationService');
const { sendTopUpEmail } = require('../services/emailService');

const topUpReference = (row) => `TU-${String(row._id).slice(-8).toUpperCase()}`;

const formatAmount = (amount) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(amount);

const formatWhen = (date) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(date);

/**
 * Tell the member (in-app + email) that their ID was topped up. Never throws:
 * a failed email must not undo a recorded top-up. Delivery is saved on the row.
 */
async function notifyMember(row, employee, { inApp = true } = {}) {
  const user = employee.userId || {};
  const amountText = formatAmount(row.amount);
  const reference = topUpReference(row);
  const dateText = formatWhen(row.createdAt || new Date());

  if (inApp && user._id && !row.inAppNotifiedAt) {
    try {
      await sendNotification({
        userId: user._id,
        title: 'Top-up received',
        message: `Your ID ${row.employeeCode} has been topped up with ${amountText}. Ref ${reference}.`,
        category: 'TOPUP',
        meta: { topUpId: row._id, employeeCode: row.employeeCode, amount: row.amount, reference },
      });
      row.inAppNotifiedAt = new Date();
    } catch (err) {
      console.error('[TopUp] in-app notification failed:', err.message);
    }
  }

  if (!user.email) {
    row.emailStatus = 'NO_EMAIL';
    row.emailTo = '';
    row.emailError = '';
  } else {
    row.emailTo = user.email;
    try {
      await sendTopUpEmail({
        toEmail: user.email,
        fullName: user.fullName,
        employeeCode: row.employeeCode,
        amountText,
        reference,
        dateText,
      });
      row.emailStatus = 'SENT';
      row.emailSentAt = new Date();
      row.emailError = '';
    } catch (err) {
      row.emailStatus = 'FAILED';
      row.emailError = String(err.message || 'Email failed').slice(0, 300);
      console.error('[TopUp] email failed:', row.emailError);
    }
  }

  await row.save();
  return row;
}

async function findEmployeeByCode(rawCode) {
  const candidates = sponsorCodeCandidates(rawCode);
  if (!candidates.length) return null;
  // Admin top-up: find by code even if not yet approved as a public sponsor.
  return Employee.findOne({ employeeCode: { $in: candidates } }).populate(
    'userId',
    'fullName email phone role'
  );
}

exports.lookupByCode = async (req, res, next) => {
  try {
    const code = String(req.query.code || req.params.code || '').trim();
    if (!code) return res.status(400).json({ message: 'Enter a member ID.' });
    const employee = await findEmployeeByCode(code);
    if (!employee) return res.status(404).json({ message: 'No member found for that ID.' });
    res.json({
      id: employee._id,
      employeeCode: employee.employeeCode,
      currentRank: employee.currentRank || '',
      fullName: employee.userId?.fullName || employee.employeeCode,
      role: employee.userId?.role || 'AGENT',
    });
  } catch (error) {
    next(error);
  }
};

exports.createTopUp = async (req, res, next) => {
  try {
    const body = req.body || {};
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: 'Enter a valid top-up amount.' });
    }
    if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) {
      return res.status(400).json({ message: 'Top-up amount can have at most 2 decimal places (paise).' });
    }

    let employee = null;
    if (body.employeeId) {
      employee = await Employee.findById(body.employeeId).populate('userId', 'fullName email phone role');
    } else if (body.employeeCode) {
      employee = await findEmployeeByCode(body.employeeCode);
    }
    if (!employee) return res.status(404).json({ message: 'No member found for that ID.' });

    const row = await AgentTopUp.create({
      employeeId: employee._id,
      employeeCode: employee.employeeCode,
      amount,
      paymentNote: String(body.paymentNote || '').trim(),
      paymentProofUrl: String(body.paymentProofUrl || '').trim(),
      createdBy: req.user._id,
    });

    await notifyMember(row, employee);

    res.status(201).json({
      topUp: row,
      member: {
        id: employee._id,
        employeeCode: employee.employeeCode,
        currentRank: employee.currentRank || '',
        fullName: employee.userId?.fullName || employee.employeeCode,
      },
    });
  } catch (error) {
    next(error);
  }
};

exports.resendNotification = async (req, res, next) => {
  try {
    if (!/^[a-fA-F0-9]{24}$/.test(String(req.params.id))) {
      return res.status(404).json({ message: 'Top-up not found.' });
    }
    const row = await AgentTopUp.findById(req.params.id);
    if (!row) return res.status(404).json({ message: 'Top-up not found.' });
    const employee = await Employee.findById(row.employeeId).populate('userId', 'fullName email phone role');
    if (!employee) return res.status(404).json({ message: 'Member for this top-up no longer exists.' });

    await notifyMember(row, employee);
    res.json(row);
  } catch (error) {
    next(error);
  }
};

exports.listTopUps = async (req, res, next) => {
  try {
    const rows = await AgentTopUp.find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('employeeId', 'employeeCode currentRank')
      .populate('createdBy', 'fullName email');
    res.json(rows);
  } catch (error) {
    next(error);
  }
};
