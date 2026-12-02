const mongoose = require('mongoose');

const agentTopUpSchema = new mongoose.Schema(
  {
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
      required: true,
      index: true,
    },
    employeeCode: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    paymentNote: {
      type: String,
      default: '',
      trim: true,
    },
    paymentProofUrl: {
      type: String,
      default: '',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    // Member notification delivery. SMS/WhatsApp will get their own fields.
    emailStatus: {
      type: String,
      enum: ['PENDING', 'SENT', 'FAILED', 'NO_EMAIL'],
      default: 'PENDING',
    },
    emailTo: { type: String, default: '' },
    emailSentAt: { type: Date, default: null },
    emailError: { type: String, default: '' },
    inAppNotifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AgentTopUp', agentTopUpSchema);
