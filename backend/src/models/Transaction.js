const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema({
  plotId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Plot',
    required: true
  },
  buyerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  buyerName: {
    type: String,
    required: true
  },
  buyerPhone: {
    type: String,
    default: ''
  },
  buyerEmail: {
    type: String,
    default: ''
  },
  sellerEmployeeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Employee',
    required: false,
    default: null
  },
  amount: {
    type: Number,
    required: true
  },
  paymentMode: {
    type: String,
    enum: ['CHEQUE', 'NET_BANKING', 'UPI', 'CASH', 'DEMAND_DRAFT'],
    default: 'NET_BANKING'
  },
  transactionDate: {
    type: Date,
    default: Date.now
  },
  status: {
    type: String,
    enum: ['PENDING', 'COMPLETED', 'FAILED', 'CANCELLED'],
    default: 'COMPLETED'
  },
  // Set once when the sale is counted for the seller and commission is split.
  // The claim on this field is what makes commission run exactly once per sale.
  commissionProcessedAt: {
    type: Date,
    default: null
  },
  cancelledAt: {
    type: Date,
    default: null
  },
  receiptUrl: {
    type: String,
    default: ''
  }
}, { timestamps: true });

// A plot can carry only one live sale.
transactionSchema.index(
  { plotId: 1 },
  { unique: true, partialFilterExpression: { status: 'COMPLETED' } }
);

module.exports = mongoose.model('Transaction', transactionSchema);
