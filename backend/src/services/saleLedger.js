const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');
const Commission = require('../models/Commission');
const Employee = require('../models/Employee');
const Payout = require('../models/Payout');
const { processDifferentialCommission, roundMoney } = require('./commissionEngine');
const { refreshUplineMetrics } = require('./mlmEngine');

const OPEN_COMMISSION = ['CALCULATED', 'APPROVED'];
const OPEN_PAYOUT = ['PENDING', 'PROCESSING'];

class SaleLedgerError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

/** Sale value of a plot. Booking tokens are never a sale value. */
function saleAmountFor(plot) {
  return roundMoney(Number(plot.totalCost) || Number(plot.price) || 0);
}

/**
 * Check a sale can be recorded before the plot is saved as SOLD.
 * Returns the resolved seller id (or null for a direct company sale).
 */
async function assertCanRecordSale(plot, sellerEmployeeId) {
  if (!(saleAmountFor(plot) > 0)) {
    throw new SaleLedgerError(400, 'Set the plot price before marking it sold.');
  }
  if (!sellerEmployeeId) return null;
  if (!mongoose.Types.ObjectId.isValid(String(sellerEmployeeId))
    || !(await Employee.exists({ _id: sellerEmployeeId }))) {
    throw new SaleLedgerError(400, 'Selected selling agent does not exist.');
  }
  return sellerEmployeeId;
}

/**
 * Record the one live sale for a plot and split its commission.
 * The partial unique index on Transaction makes a second concurrent sale fail,
 * in which case the existing sale is returned untouched.
 */
async function recordSale({ plot, sellerEmployeeId, buyerName, buyerPhone, buyerEmail, paymentMode }) {
  const live = await Transaction.findOne({ plotId: plot._id, status: 'COMPLETED' });
  if (live) return { transaction: live, created: false };

  let transaction;
  try {
    transaction = await Transaction.create({
      plotId: plot._id,
      buyerName: buyerName || 'Customer',
      buyerPhone: buyerPhone || '',
      buyerEmail: buyerEmail || '',
      sellerEmployeeId: sellerEmployeeId || null,
      amount: saleAmountFor(plot),
      paymentMode: paymentMode || 'NET_BANKING',
      status: 'COMPLETED',
      transactionDate: new Date()
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return { transaction: await Transaction.findOne({ plotId: plot._id, status: 'COMPLETED' }), created: false };
    }
    throw error;
  }

  if (transaction.sellerEmployeeId) {
    await processDifferentialCommission(transaction._id);
  }
  return { transaction, created: true };
}

/** Commission rows of a live sale that block reversing it, if any. */
async function saleLock(transactionId) {
  const rows = await Commission.find({ transactionId, status: { $ne: 'CANCELLED' } }).select('status payoutId');
  if (rows.some((row) => row.status === 'PAID')) {
    return 'Commission for this sale is already paid out. It cannot be undone from here.';
  }
  const reserved = rows.filter((row) => row.payoutId).map((row) => row.payoutId);
  if (reserved.length && await Payout.exists({ _id: { $in: reserved }, status: { $in: OPEN_PAYOUT } })) {
    return 'Commission for this sale is in a pending payout request. Settle that payout first.';
  }
  const legacy = await Payout.exists({ status: { $in: OPEN_PAYOUT }, commissionIds: { $in: rows.map((row) => row._id) } });
  if (legacy) {
    return 'Commission for this sale is in a pending payout request. Settle that payout first.';
  }
  return null;
}

/**
 * Undo the live sale on a plot: the sale stops counting as revenue, unpaid
 * commission is cancelled and the seller's self-sale is taken back.
 * Ranks already earned stay (promotion-only); a member who no longer meets the
 * numbers is paid 0% by the engine until they do.
 */
async function reverseSale(plotId) {
  const transaction = await Transaction.findOne({ plotId, status: 'COMPLETED' });
  if (!transaction) return { reversed: false };

  const lock = await saleLock(transaction._id);
  if (lock) throw new SaleLedgerError(409, lock);

  const hadRows = await Commission.exists({ transactionId: transaction._id });
  const cancelled = await Transaction.findOneAndUpdate(
    { _id: transaction._id, status: 'COMPLETED' },
    { $set: { status: 'CANCELLED', cancelledAt: new Date() } },
    { new: true }
  );
  if (!cancelled) return { reversed: false };

  const commissionResult = await Commission.updateMany(
    { transactionId: transaction._id, status: { $in: OPEN_COMMISSION } },
    { $set: { status: 'CANCELLED' } }
  );

  const counted = Boolean(transaction.commissionProcessedAt || hadRows);
  if (counted && transaction.sellerEmployeeId) {
    await Employee.updateOne(
      { _id: transaction.sellerEmployeeId, selfSalesCount: { $gt: 0 } },
      { $inc: { selfSalesCount: -1 } }
    );
    await refreshUplineMetrics(transaction.sellerEmployeeId);
  }

  return {
    reversed: true,
    transactionId: transaction._id,
    cancelledCommissions: commissionResult.modifiedCount || 0
  };
}

/** Plot ids (of the given ones) that carry a live sale. */
async function plotIdsWithLiveSale(plotIds) {
  const ids = await Transaction.find({ plotId: { $in: plotIds }, status: 'COMPLETED' }).distinct('plotId');
  return new Set(ids.map(String));
}

module.exports = {
  SaleLedgerError,
  saleAmountFor,
  assertCanRecordSale,
  recordSale,
  reverseSale,
  plotIdsWithLiveSale
};
