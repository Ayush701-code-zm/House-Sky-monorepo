const Transaction = require('../models/Transaction');
const Employee = require('../models/Employee');
const User = require('../models/User');
const Project = require('../models/Project');
const Plot = require('../models/Plot');
const Commission = require('../models/Commission');
const Payout = require('../models/Payout');

exports.getDashboardStats = async (req, res, next) => {
  try {
    const totalEmployees = await Employee.countDocuments();
    const totalProjects = await Project.countDocuments();

    // Admin accounts also hold an Employee record (they sit at the tree root),
    // so the agent count must come from approved, active AGENT users only.
    const activeAgentUserIds = await User.find({
      role: 'AGENT',
      isActive: { $ne: false },
      approvalStatus: { $nin: ['PENDING_APPROVAL', 'REJECTED'] }
    }).distinct('_id');
    const activeAgents = await Employee.countDocuments({ userId: { $in: activeAgentUserIds } });

    // Plot counts by status
    const plotStatsArray = await Plot.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } }
    ]);

    const plotStats = {
      total: 0,
      AVAILABLE: 0,
      BOOKED: 0,
      PENDING: 0,
      AGREEMENT: 0,
      SOLD: 0
    };

    plotStatsArray.forEach(item => {
      if (item._id && plotStats[item._id] !== undefined) plotStats[item._id] = item.count;
      plotStats.total += item.count;
    });

    // Total Revenue from completed transactions
    const revenueAgg = await Transaction.aggregate([
      { $match: { status: 'COMPLETED' } },
      { $group: { _id: null, totalRevenue: { $sum: "$amount" } } }
    ]);
    const totalRevenue = revenueAgg.length > 0 ? revenueAgg[0].totalRevenue : 0;

    // Monthly Revenue (Current Month)
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const monthlyRevAgg = await Transaction.aggregate([
      // Use transactionDate (the sale date) — same field as the revenue trend chart.
      { $match: { status: 'COMPLETED', transactionDate: { $gte: startOfMonth } } },
      { $group: { _id: null, monthlyRevenue: { $sum: "$amount" } } }
    ]);
    const monthlyRevenue = monthlyRevAgg.length > 0 ? monthlyRevAgg[0].monthlyRevenue : 0;

    const startOfPrevMonth = new Date(startOfMonth.getFullYear(), startOfMonth.getMonth() - 1, 1);
    const prevMonthAgg = await Transaction.aggregate([
      { $match: { status: 'COMPLETED', transactionDate: { $gte: startOfPrevMonth, $lt: startOfMonth } } },
      { $group: { _id: null, revenue: { $sum: '$amount' } } }
    ]);
    const prevMonthRevenue = prevMonthAgg.length > 0 ? prevMonthAgg[0].revenue : 0;
    // null when last month had no sales: a percentage against zero is meaningless.
    const revenueMoMPercent = prevMonthRevenue > 0
      ? Math.round(((monthlyRevenue - prevMonthRevenue) / prevMonthRevenue) * 1000) / 10
      : null;

    // A plot can be marked SOLD (e.g. by CSV import) without a sale record;
    // such plots never produce commission, so report them separately.
    const completedSales = await Transaction.find({ status: 'COMPLETED' }).distinct('plotId');
    const soldWithSaleRecord = await Plot.countDocuments({ status: 'SOLD', _id: { $in: completedSales } });

    // Total Commissions
    const commAgg = await Commission.aggregate([
      { $match: { status: { $ne: 'CANCELLED' } } },
      { $group: { _id: null, totalCommissions: { $sum: "$commissionAmount" } } }
    ]);
    const totalCommissions = commAgg.length > 0 ? commAgg[0].totalCommissions : 0;

    // Total Payouts
    const payoutAgg = await Payout.aggregate([
      { $match: { status: 'COMPLETED' } },
      { $group: { _id: null, totalPayouts: { $sum: "$amount" } } }
    ]);
    const totalPayouts = payoutAgg.length > 0 ? payoutAgg[0].totalPayouts : 0;

    // Revenue Trend Chart — real aggregation of the last 6 months of sales.
    const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const now = new Date();
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const trendAgg = await Transaction.aggregate([
      { $match: { status: 'COMPLETED', transactionDate: { $gte: sixMonthsAgo } } },
      {
        $group: {
          _id: { y: { $year: '$transactionDate' }, m: { $month: '$transactionDate' } },
          revenue: { $sum: '$amount' },
          sales: { $sum: 1 }
        }
      }
    ]);

    const trendMap = {};
    trendAgg.forEach((t) => { trendMap[`${t._id.y}-${t._id.m}`] = t; });

    const revenueTrend = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
      const entry = trendMap[key];
      revenueTrend.push({
        month: monthLabels[d.getMonth()],
        revenue: entry ? entry.revenue : 0,
        sales: entry ? entry.sales : 0
      });
    }

    // Top Employees Leaderboard
    const topEmployees = await Employee.find({ userId: { $in: activeAgentUserIds } })
      .sort({ selfSalesCount: -1 })
      .limit(5)
      .populate('userId', 'fullName email avatar');

    // Project Revenue Breakdown — real revenue per project from completed sales.
    const projectRevenues = await Project.find().select('name code basePricePerSqft totalPlots');
    const projectRevAgg = await Transaction.aggregate([
      { $match: { status: 'COMPLETED' } },
      { $lookup: { from: 'plots', localField: 'plotId', foreignField: '_id', as: 'plot' } },
      { $unwind: '$plot' },
      { $group: { _id: '$plot.projectId', revenue: { $sum: '$amount' }, sales: { $sum: 1 } } }
    ]);
    // Live plot counts per project (stored totalPlots is not updated by CSV import / OCR).
    const plotsPerProjectAgg = await Plot.aggregate([
      { $group: { _id: '$projectId', count: { $sum: 1 } } }
    ]);
    const plotsPerProject = {};
    plotsPerProjectAgg.forEach((r) => { plotsPerProject[String(r._id)] = r.count; });
    const projectRevMap = {};
    projectRevAgg.forEach((r) => { projectRevMap[String(r._id)] = r; });

    res.json({
      kpi: {
        totalRevenue,
        monthlyRevenue,
        prevMonthRevenue,
        revenueMoMPercent,
        totalEmployees,
        activeAgents,
        soldWithSaleRecord,
        totalProjects,
        totalPlots: plotStats.total,
        availablePlots: plotStats.AVAILABLE,
        bookedPlots: plotStats.BOOKED,
        pendingPlots: plotStats.PENDING,
        agreementPlots: plotStats.AGREEMENT,
        soldPlots: plotStats.SOLD,
        soldWithoutSaleRecord: Math.max(0, plotStats.SOLD - soldWithSaleRecord),
        totalCommissions,
        totalPayouts
      },
      charts: {
        revenueTrend,
        plotStatusDistribution: [
          { name: 'Available', value: plotStats.AVAILABLE, color: '#22C55E' },
          { name: 'Booked', value: plotStats.BOOKED, color: '#3B82F6' },
          { name: 'Agreement', value: plotStats.AGREEMENT, color: '#7C3AED' },
          { name: 'Pending', value: plotStats.PENDING, color: '#FACC15' },
          { name: 'Sold', value: plotStats.SOLD, color: '#EF4444' }
        ],
        topEmployees: topEmployees.map(e => ({
          name: e.userId ? e.userId.fullName : e.employeeCode,
          rank: e.currentRank,
          sales: e.selfSalesCount,
          teamSales: e.teamSalesCount
        })),
        projectRevenue: projectRevenues.map(p => ({
          name: p.name,
          plots: Math.max(p.totalPlots || 0, plotsPerProject[String(p._id)] || 0),
          soldPlots: projectRevMap[String(p._id)] ? projectRevMap[String(p._id)].sales : 0,
          revenue: projectRevMap[String(p._id)] ? projectRevMap[String(p._id)].revenue : 0
        }))
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Proof list for Total Real Estate Plots KPI.
 * Query:
 *   status = ALL | AVAILABLE | BOOKED | PENDING | AGREEMENT | SOLD | SOLD_NO_SALE | SOLD_WITH_SALE
 */
exports.getPlotsProof = async (req, res, next) => {
  try {
    const raw = String(req.query.status || 'ALL').toUpperCase();
    const allowed = new Set([
      'ALL',
      'AVAILABLE',
      'BOOKED',
      'PENDING',
      'AGREEMENT',
      'SOLD',
      'SOLD_NO_SALE',
      'SOLD_WITH_SALE'
    ]);
    const statusFilter = allowed.has(raw) ? raw : 'ALL';

    const completedSalePlotIds = await Transaction.find({ status: 'COMPLETED' }).distinct('plotId');
    const saleIdSet = new Set(completedSalePlotIds.map((id) => String(id)));

    const match = {};
    if (statusFilter === 'SOLD_NO_SALE') {
      match.status = 'SOLD';
      match._id = { $nin: completedSalePlotIds };
    } else if (statusFilter === 'SOLD_WITH_SALE') {
      match.status = 'SOLD';
      match._id = { $in: completedSalePlotIds };
    } else if (statusFilter !== 'ALL') {
      match.status = statusFilter;
    }

    const plots = await Plot.find(match)
      .populate('projectId', 'name code')
      .sort({ status: 1, plotNo: 1 })
      .lean();

    const rows = plots.map((p) => {
      const hasSaleRecord = saleIdSet.has(String(p._id));
      return {
        id: p._id,
        plotNo: p.plotNo,
        block: p.block || '',
        status: p.status,
        price: p.price || 0,
        totalCost: p.totalCost || 0,
        sizeSqft: p.sizeSqft || 0,
        ownerName: p.ownerName || '',
        projectName: p.projectId ? p.projectId.name : '',
        projectCode: p.projectId ? p.projectId.code : '',
        hasSaleRecord
      };
    });

    const counts = {
      ALL: 0,
      AVAILABLE: 0,
      BOOKED: 0,
      PENDING: 0,
      AGREEMENT: 0,
      SOLD: 0,
      SOLD_WITH_SALE: 0,
      SOLD_NO_SALE: 0
    };
    // Counts should reflect full inventory, not only the filtered page.
    const allForCounts = await Plot.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
    allForCounts.forEach((r) => {
      if (r._id && counts[r._id] !== undefined) counts[r._id] = r.count;
      counts.ALL += r.count;
    });
    const soldWith = await Plot.countDocuments({ status: 'SOLD', _id: { $in: completedSalePlotIds } });
    counts.SOLD_WITH_SALE = soldWith;
    counts.SOLD_NO_SALE = Math.max(0, counts.SOLD - soldWith);

    res.json({
      statusFilter,
      count: rows.length,
      counts,
      plots: rows
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Proof list for dashboard revenue KPIs — every COMPLETED sale that makes up
 * totalRevenue / monthlyRevenue.
 * Query: scope=all (default) | month
 */
exports.getSalesProof = async (req, res, next) => {
  try {
    const scope = String(req.query.scope || 'all').toLowerCase() === 'month' ? 'month' : 'all';
    const match = { status: 'COMPLETED' };

    if (scope === 'month') {
      const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      match.transactionDate = { $gte: startOfMonth };
    }

    const txns = await Transaction.find(match)
      .populate({
        path: 'plotId',
        select: 'plotNo projectId',
        populate: { path: 'projectId', select: 'name code' }
      })
      .populate({ path: 'sellerEmployeeId', populate: { path: 'userId', select: 'fullName' } })
      .sort({ transactionDate: -1, createdAt: -1 });

    const sales = txns.map((t) => ({
      id: t._id,
      date: t.transactionDate || t.createdAt,
      amount: t.amount || 0,
      paymentMode: t.paymentMode || '',
      buyerName: t.buyerName || '',
      buyerPhone: t.buyerPhone || '',
      buyerEmail: t.buyerEmail || '',
      plotNo: t.plotId ? t.plotId.plotNo : '',
      projectName: t.plotId && t.plotId.projectId ? t.plotId.projectId.name : '',
      projectCode: t.plotId && t.plotId.projectId ? t.plotId.projectId.code : '',
      sellerName:
        t.sellerEmployeeId && t.sellerEmployeeId.userId
          ? t.sellerEmployeeId.userId.fullName
          : t.sellerEmployeeId
            ? t.sellerEmployeeId.employeeCode
            : '—',
      sellerCode: t.sellerEmployeeId ? t.sellerEmployeeId.employeeCode : ''
    }));

    const totalAmount = sales.reduce((sum, s) => sum + (s.amount || 0), 0);

    res.json({
      scope,
      count: sales.length,
      totalAmount,
      sales
    });
  } catch (error) {
    next(error);
  }
};
