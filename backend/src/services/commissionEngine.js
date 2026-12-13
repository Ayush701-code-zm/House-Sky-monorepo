const Employee = require('../models/Employee');
const ProjectSettings = require('../models/ProjectSettings');
const Commission = require('../models/Commission');
const Transaction = require('../models/Transaction');
const Plot = require('../models/Plot');
const {
  RANK_RULES,
  isRankQualified,
  evaluateAndUpgradeRank,
  countSeniorSalesDirectors,
  refreshUplineMetrics
} = require('./mlmEngine');

const CORE_RANK = 'Core Member';
const LADDER_CAP_RANK = 'Sales Director';

/** Round a rupee amount to whole paise (2 decimals) to avoid float drift. */
function roundMoney(amount) {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Table commission rate for a rank, honouring per-project overrides
 * (ProjectSettings.rankOverrides) which carry the project's business-plan table.
 */
async function getRankCommissionRate(rankName, projectId = null) {
  let baseRate = 0;
  const standardRule = RANK_RULES.find((r) => r.rank === rankName);
  if (standardRule) {
    baseRate = standardRule.commissionPercent;
  }

  if (projectId) {
    const projSettings = await ProjectSettings.findOne({ projectId });
    if (projSettings && projSettings.rankOverrides && projSettings.rankOverrides.length > 0) {
      const override = projSettings.rankOverrides.find((o) => o.rank === rankName);
      if (override && override.commissionPercent !== undefined && override.commissionPercent !== null) {
        return override.commissionPercent;
      }
    }
  }

  return baseRate;
}

/**
 * Effective rate an employee actually earns: the project rate for their rank,
 * but 0 if they do not currently meet that rank's qualification criteria (so an
 * under-qualified sponsor never swallows a differential slice).
 */
async function qualificationMetrics(employee) {
  const metrics = {
    selfSalesCount: employee.selfSalesCount || 0,
    teamSalesCount: employee.teamSalesCount || 0,
    activeLegsCount: employee.activeLegsCount || 0,
    salesDirectorCount: 0
  };
  if (employee.currentRank === CORE_RANK) {
    metrics.salesDirectorCount = await countSeniorSalesDirectors(employee._id);
  }
  return metrics;
}

/**
 * Differential ladder rate. A qualified Core Member sits at the Sales Director
 * cap (20%) so the unpaid gap still reaches them. Their poster 5% is turnover
 * and is added beside that cap, not instead of a higher ladder step.
 */
async function getEmployeeEffectiveRate(employee, projectId = null) {
  const metrics = await qualificationMetrics(employee);
  if (!isRankQualified(employee.currentRank, metrics)) return 0;
  if (employee.currentRank === CORE_RANK) {
    return getRankCommissionRate(LADDER_CAP_RANK, projectId);
  }
  return getRankCommissionRate(employee.currentRank, projectId);
}

async function getTurnoverRate(employee, projectId = null) {
  if (employee.currentRank !== CORE_RANK) return 0;
  const metrics = await qualificationMetrics(employee);
  if (!isRankQualified(employee.currentRank, metrics)) return 0;

  // An explicit 0% override must stay 0. `||` would turn that into the poster 5%.
  if (projectId) {
    const projSettings = await ProjectSettings.findOne({ projectId });
    const override = projSettings?.rankOverrides?.find((item) => item.rank === CORE_RANK);
    if (override && override.commissionPercent !== undefined && override.commissionPercent !== null) {
      return override.commissionPercent;
    }
  }

  const rule = RANK_RULES.find((item) => item.rank === CORE_RANK);
  return (rule && (rule.turnoverPercent ?? rule.commissionPercent)) || 0;
}

/**
 * Single money formula for one sale.
 * `chain` is seller-first. Each member has ladderRate (0 if unqualified) and
 * royaltyRate (0 unless a qualified Core Member).
 *
 * differentialRate is only the unpaid ladder gap. It is never the royalty.
 * Core royalty is added once, on the nearest Core Member, beside the 20% cap.
 * Ladder rupees are forced to equal round(sale × highest ladder rate), so
 * paise lost to per-slice rounding are not dropped and are not paid twice.
 */
function allocateCommission(saleAmount, chain) {
  const amount = roundMoney(Number(saleAmount) || 0);
  let previousMaxRate = 0;
  let royaltyPaid = false;
  const lines = [];

  chain.forEach((member, index) => {
    const ladderRate = Number(member.ladderRate) || 0;
    const gapRate = Math.max(0, roundMoney(ladderRate - previousMaxRate));
    const royaltyRate = !royaltyPaid && (Number(member.royaltyRate) || 0) > 0
      ? Number(member.royaltyRate)
      : 0;
    if (royaltyRate > 0) royaltyPaid = true;

    const gapAmount = gapRate > 0 ? roundMoney((amount * gapRate) / 100) : 0;
    const turnoverAmount = royaltyRate > 0 ? roundMoney((amount * royaltyRate) / 100) : 0;

    // Move the cap even when this slice rounds to ₹0, so the next rank
    // cannot be paid a gap that was already consumed.
    if (ladderRate > previousMaxRate) previousMaxRate = ladderRate;

    if (gapAmount > 0 || turnoverAmount > 0) {
      lines.push({
        index,
        ladderRate,
        gapRate,
        royaltyRate,
        gapAmount,
        turnoverAmount,
        commissionRate: ladderRate,
        differentialRate: gapRate,
        commissionAmount: roundMoney(gapAmount + turnoverAmount)
      });
    }
  });

  const expectedLadder = roundMoney((amount * previousMaxRate) / 100);
  const ladderPaid = roundMoney(lines.reduce((sum, line) => sum + line.gapAmount, 0));
  const drift = roundMoney(expectedLadder - ladderPaid);
  if (drift !== 0) {
    let target = [...lines].reverse().find((line) => line.gapRate > 0);
    if (!target) {
      let holder = -1;
      chain.forEach((member, index) => {
        if ((Number(member.ladderRate) || 0) > 0) holder = index;
      });
      if (holder >= 0) {
        target = {
          index: holder,
          ladderRate: previousMaxRate,
          gapRate: previousMaxRate,
          royaltyRate: 0,
          gapAmount: 0,
          turnoverAmount: 0,
          commissionRate: previousMaxRate,
          differentialRate: previousMaxRate,
          commissionAmount: 0
        };
        lines.push(target);
      }
    }
    if (target) {
      target.gapAmount = roundMoney(target.gapAmount + drift);
      target.commissionAmount = roundMoney(target.gapAmount + target.turnoverAmount);
    }
  }

  return {
    lines,
    ladderCap: previousMaxRate,
    royaltyPaid,
    expectedLadder,
    totalPaid: roundMoney(lines.reduce((sum, line) => sum + line.commissionAmount, 0))
  };
}

/**
 * Process differential commissions for a completed plot transaction.
 * Idempotent: a transaction already carrying commissions is never re-paid.
 */
async function processDifferentialCommission(transactionId) {
  const transaction = await Transaction.findById(transactionId);
  if (!transaction) throw new Error('Transaction not found');
  if (transaction.status !== 'COMPLETED' || !transaction.sellerEmployeeId) return [];

  // Sales split before commissionProcessedAt existed are recognised by their rows.
  const existing = await Commission.find({ transactionId: transaction._id });
  if (existing.length > 0) {
    if (!transaction.commissionProcessedAt) {
      await Transaction.updateOne(
        { _id: transaction._id, commissionProcessedAt: null },
        { $set: { commissionProcessedAt: new Date() } }
      );
    }
    return existing;
  }

  const plot = await Plot.findById(transaction.plotId);
  if (!plot) throw new Error('Plot not found');
  const sellerEmployee = await Employee.findById(transaction.sellerEmployeeId);
  if (!sellerEmployee) throw new Error('Selling employee not found');

  // Atomic claim: only one caller (sale request, cron, retry) may count and split a sale.
  const claimed = await Transaction.findOneAndUpdate(
    { _id: transaction._id, status: 'COMPLETED', commissionProcessedAt: null },
    { $set: { commissionProcessedAt: new Date() } },
    { new: true }
  );
  if (!claimed) return Commission.find({ transactionId: transaction._id });

  let counted = false;
  try {
    await Employee.updateOne({ _id: sellerEmployee._id }, { $inc: { selfSalesCount: 1 } });
    counted = true;

    const chain = [];
    let currentEmp = await Employee.findById(sellerEmployee._id);
    let depth = 0;
    const visited = new Set();

    while (currentEmp && !visited.has(currentEmp._id.toString())) {
      visited.add(currentEmp._id.toString());
      await evaluateAndUpgradeRank(currentEmp._id);
      currentEmp = await Employee.findById(currentEmp._id);

      chain.push({
        employee: currentEmp,
        depth,
        ladderRate: await getEmployeeEffectiveRate(currentEmp, plot.projectId),
        royaltyRate: await getTurnoverRate(currentEmp, plot.projectId)
      });

      if (!currentEmp.parentId) break;
      currentEmp = await Employee.findById(currentEmp.parentId);
      depth++;
    }

    const allocation = allocateCommission(claimed.amount, chain);
    const createdCommissions = allocation.lines.length
      ? await Commission.insertMany(allocation.lines.map((line) => {
        const member = chain[line.index];
        return {
          transactionId: claimed._id,
          plotId: plot._id,
          employeeId: member.employee._id,
          rankAtSale: member.employee.currentRank,
          saleAmount: claimed.amount,
          commissionRate: line.commissionRate,
          differentialRate: line.differentialRate,
          turnoverAmount: line.turnoverAmount,
          commissionAmount: line.commissionAmount,
          levelDepth: member.depth,
          status: 'CALCULATED',
          calculatedAt: new Date()
        };
      }))
      : [];

    return createdCommissions;
  } catch (error) {
    // Undo everything so the sale can be retried cleanly by the next run.
    await Commission.deleteMany({ transactionId: claimed._id });
    if (counted) {
      await Employee.updateOne({ _id: sellerEmployee._id }, { $inc: { selfSalesCount: -1 } });
      await refreshUplineMetrics(sellerEmployee._id);
    }
    await Transaction.updateOne({ _id: claimed._id }, { $set: { commissionProcessedAt: null } });
    throw error;
  }
}

/**
 * Rows saved before the formula kept the royalty in differentialRate when the
 * ladder gap was 0. Rewrite those fields to the formula. Amounts stay as stored
 * when they already equal the royalty (or gap + royalty).
 */
function canonicalStoredFields(row, ladderCapRate = 20) {
  const royalty = roundMoney(row.turnoverAmount || 0);
  const earned = roundMoney(row.commissionAmount || 0);
  const royaltyOnly = royalty > 0 && Math.abs(earned - royalty) < 0.01;
  if (!royaltyOnly) {
    return {
      commissionRate: row.commissionRate,
      differentialRate: row.differentialRate,
      turnoverAmount: royalty,
      commissionAmount: earned,
      changed: false
    };
  }
  const commissionRate = row.rankAtSale === CORE_RANK ? ladderCapRate : row.commissionRate;
  const changed = row.differentialRate !== 0 || row.commissionRate !== commissionRate;
  return {
    commissionRate,
    differentialRate: 0,
    turnoverAmount: royalty,
    commissionAmount: earned,
    changed
  };
}

async function canonicalizeStoredCommissions() {
  const ladderCapRate = await getRankCommissionRate(LADDER_CAP_RANK);
  const rows = await Commission.find({ turnoverAmount: { $gt: 0 } });
  let updated = 0;
  for (const row of rows) {
    const next = canonicalStoredFields(row, ladderCapRate);
    if (!next.changed) continue;
    row.commissionRate = next.commissionRate;
    row.differentialRate = next.differentialRate;
    await row.save();
    updated += 1;
  }
  return { scanned: rows.length, updated, ladderCapRate };
}

module.exports = {
  roundMoney,
  allocateCommission,
  canonicalStoredFields,
  canonicalizeStoredCommissions,
  getRankCommissionRate,
  getEmployeeEffectiveRate,
  getTurnoverRate,
  processDifferentialCommission
};
