const Employee = require('../models/Employee');
const AgentTopUp = require('../models/AgentTopUp');
const { sponsorCodeCandidates } = require('../utils/agentInvite');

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
