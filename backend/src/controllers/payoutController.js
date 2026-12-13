const mongoose = require('mongoose');
const Payout = require('../models/Payout');
const Commission = require('../models/Commission');
const AgentKyc = require('../models/AgentKyc');
const { sendNotification } = require('../services/notificationService');
const Employee = require('../models/Employee');
const { getDownlineEmployeeIds } = require('../services/mlmEngine');
const { roundMoney } = require('../services/commissionEngine');

const KYC_APPROVED = 'APPROVED';
const OPEN_COMMISSION = ['CALCULATED', 'APPROVED'];
const KYC_REQUIRED_MESSAGE = 'KYC must be approved by a manager or admin before requesting a payout. Complete KYC first.';

exports.getPayouts = async (req, res, next) => {
  try {
    let filter = {};

    if (req.user && !['ADMIN', 'DIRECTOR'].includes(req.user.role)) {
      const loggedInEmp = await Employee.findOne({ userId: req.user._id });
      if (!loggedInEmp) {
        return res.json([]);
      }
      const downlines = await getDownlineEmployeeIds(loggedInEmp._id);
      const allowedIds = [loggedInEmp._id, ...downlines];
      filter = { employeeId: { $in: allowedIds } };
    }

    const payouts = await Payout.find(filter)
      .populate({
        path: 'employeeId',
        populate: { path: 'userId', select: 'fullName email phone' }
      })
      .sort({ createdAt: -1 });

    res.json(payouts);
  } catch (error) {
    next(error);
  }
};

exports.requestPayout = async (req, res, next) => {
  try {
    const { employeeId: bodyEmployeeId } = req.body;

    const isAdmin = req.user && ['ADMIN', 'DIRECTOR'].includes(req.user.role);

    // SECURITY: agents can only request a payout for THEMSELVES. Admins may
    // request on behalf of any employee.
    let employeeId = bodyEmployeeId;
    if (!isAdmin) {
      const loggedInEmp = await Employee.findOne({ userId: req.user._id });
      if (!loggedInEmp) {
        return res.status(403).json({ message: 'No employee profile found for your account' });
      }
      employeeId = loggedInEmp._id;
    }
    if (!employeeId) {
      return res.status(400).json({ message: 'employeeId is required' });
    }

    const approvedKyc = await AgentKyc.findOne({ employeeId, status: KYC_APPROVED });
    if (!approvedKyc) {
      return res.status(400).json({ message: KYC_REQUIRED_MESSAGE });
    }

    const bankDetails = {
      accountNumber: approvedKyc.accountNumber,
      ifscCode: approvedKyc.ifscCode,
      bankName: approvedKyc.bankName,
      branchName: approvedKyc.branchName,
      accountHolderName: approvedKyc.accountHolderName
    };

    // Commissions already reserved by an open (not yet completed) payout must
    // not be requested again, otherwise the same commission is paid twice.
    const openPayouts = await Payout.find({
      employeeId,
      status: { $in: ['PENDING', 'PROCESSING'] }
    }).select('commissionIds');
    if (openPayouts.some((p) => !p.commissionIds || p.commissionIds.length === 0)) {
      // Legacy open payout settles ALL outstanding commissions on approval.
      return res.status(400).json({ message: 'A payout request is already pending for this agent' });
    }
    const reservedIds = openPayouts.flatMap((p) => p.commissionIds);

    // Reserve the employee's unpaid commissions for this payout. Each row is
    // claimed atomically, so concurrent requests can never reserve the same row.
    // The amount comes from the claimed rows, never from the request body.
    const payoutId = new mongoose.Types.ObjectId();
    await Commission.updateMany(
      {
        employeeId,
        status: { $in: OPEN_COMMISSION },
        payoutId: null,
        _id: { $nin: reservedIds }
      },
      { $set: { payoutId } }
    );
    const claimed = await Commission.find({ payoutId }).select('_id commissionAmount');

    if (claimed.length === 0) {
      return res.status(400).json({ message: 'No outstanding commissions available for payout' });
    }

    const amount = roundMoney(claimed.reduce((sum, c) => sum + (c.commissionAmount || 0), 0));
    const commissionIds = claimed.map((c) => c._id);

    // Collision-resistant reference (countDocuments could race concurrent requests).
    const referenceNo = `PAY-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

    let payout;
    try {
      payout = await Payout.create({
        _id: payoutId,
        employeeId,
        amount,
        referenceNo,
        bankDetails,
        commissionIds,
        status: 'PENDING'
      });
    } catch (error) {
      await Commission.updateMany({ payoutId }, { $set: { payoutId: null } });
      throw error;
    }

    res.status(201).json(payout);
  } catch (error) {
    next(error);
  }
};

exports.approvePayout = async (req, res, next) => {
  try {
    const { id } = req.params;
    const payout = await Payout.findById(id).populate('employeeId');

    if (!payout) return res.status(404).json({ message: 'Payout not found' });

    if (payout.status === 'COMPLETED') {
      return res.status(400).json({ message: 'Payout already completed' });
    }

    // SECURITY: no one may approve their own payout (segregation of duties).
    const approverEmp = req.user ? await Employee.findOne({ userId: req.user._id }) : null;
    if (approverEmp && payout.employeeId && approverEmp._id.toString() === payout.employeeId._id.toString()) {
      return res.status(403).json({ message: 'You cannot approve your own payout' });
    }

    // A payout with no linked rows used to mark every open commission paid.
    if (!payout.commissionIds || payout.commissionIds.length === 0) {
      return res.status(400).json({
        message: 'This payout is not linked to commission rows and cannot be approved.'
      });
    }

    // Atomic status move: a second (concurrent) approval finds nothing to move.
    const moved = await Payout.findOneAndUpdate(
      { _id: payout._id, status: { $in: ['PENDING', 'PROCESSING'] } },
      { $set: { status: 'COMPLETED', approvedBy: req.user ? req.user._id : null } },
      { new: true }
    );
    if (!moved) {
      return res.status(400).json({ message: 'Payout already completed' });
    }
    payout.status = moved.status;
    payout.approvedBy = moved.approvedBy;

    // Mark ONLY the commissions this payout was created to settle as PAID, so
    // payout totals stay reconciled with commission records. Falls back to the
    // legacy behaviour for older payouts that predate commission linking.
    await Commission.updateMany(
      {
        $or: [{ payoutId: payout._id }, { _id: { $in: payout.commissionIds } }],
        status: { $in: OPEN_COMMISSION }
      },
      { status: 'PAID', payoutId: payout._id }
    );

    // Send multi-channel notification (Email + WhatsApp + In-App)
    if (payout.employeeId && payout.employeeId.userId) {
      const msg = `Congratulations! Your payout of ₹${payout.amount.toLocaleString()} (Ref: ${payout.referenceNo}) has been approved and processed.`;
      try {
        await sendNotification({
          userId: payout.employeeId.userId,
          title: 'Payout Disbursement Successful',
          message: msg,
          channel: 'WHATSAPP'
        });
        await sendNotification({
          userId: payout.employeeId.userId,
          title: 'Payout Disbursement Successful',
          message: msg,
          channel: 'IN_APP'
        });
      } catch (notifyErr) {
        // Payout is already completed — a notification failure must not 500.
        console.error('[Payout] notification failed:', notifyErr.message);
      }
    }

    res.json({ message: 'Payout approved and completed', payout });
  } catch (error) {
    next(error);
  }
};

exports.rejectPayout = async (req, res, next) => {
  try {
    const payout = await Payout.findById(req.params.id);
    if (!payout) return res.status(404).json({ message: 'Payout not found' });

    const moved = await Payout.findOneAndUpdate(
      { _id: payout._id, status: { $in: ['PENDING', 'PROCESSING'] } },
      { $set: { status: 'FAILED' } },
      { new: true }
    );
    if (!moved) {
      return res.status(400).json({ message: 'This payout is already completed and cannot be cancelled.' });
    }

    await Commission.updateMany(
      {
        $or: [
          { payoutId: payout._id },
          { _id: { $in: payout.commissionIds || [] } }
        ],
        status: { $in: OPEN_COMMISSION }
      },
      { $set: { payoutId: null } }
    );

    res.json({ message: 'Payout request cancelled. The commission is available again.', payout: moved });
  } catch (error) {
    next(error);
  }
};
