const { roundMoney, allocateCommission, canonicalStoredFields } = require('../services/commissionEngine');
const { isRankQualified } = require('../services/mlmEngine');
const { tableToRankOverrides, COMMISSION_TABLES } = require('../config/commissionPlans');

describe('roundMoney — integer-paise money safety', () => {
  test('rounds float-artifact commissions to 2 decimals', () => {
    // 1367510 * 8 / 100 = 109400.80000000001 in raw JS float
    expect(roundMoney((1367510 * 8) / 100)).toBe(109400.8);
    expect(roundMoney((1518928 * 7) / 100)).toBe(106324.96);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });
});

describe('isRankQualified — under-qualified members earn nothing', () => {
  test('a 0-sale Advisor is not qualified', () => {
    expect(isRankQualified('Advisor', {
      selfSalesCount: 0, teamSalesCount: 0, activeLegsCount: 0
    })).toBe(false);
  });

  test('Advisor qualifies at 1 self sale', () => {
    expect(isRankQualified('Advisor', {
      selfSalesCount: 1, teamSalesCount: 0, activeLegsCount: 0
    })).toBe(true);
  });

  test('the same plot count qualifies from self sales or from team sales', () => {
    expect(isRankQualified('Team Leader', {
      selfSalesCount: 1, teamSalesCount: 2, activeLegsCount: 0
    })).toBe(true);
    expect(isRankQualified('Team Leader', {
      selfSalesCount: 2, teamSalesCount: 0, activeLegsCount: 0
    })).toBe(true);
    expect(isRankQualified('Team Leader', {
      selfSalesCount: 0, teamSalesCount: 2, activeLegsCount: 0
    })).toBe(true);
    expect(isRankQualified('Team Leader', {
      selfSalesCount: 1, teamSalesCount: 1, activeLegsCount: 0
    })).toBe(false);
    expect(isRankQualified('Sales Manager', {
      selfSalesCount: 25, teamSalesCount: 0, activeLegsCount: 0
    })).toBe(true);
    expect(isRankQualified('Sales Manager', {
      selfSalesCount: 19, teamSalesCount: 0, activeLegsCount: 0
    })).toBe(false);
    expect(isRankQualified('Senior Sales Manager', {
      selfSalesCount: 31, teamSalesCount: 0, activeLegsCount: 0
    })).toBe(false);
  });

  test('Sales Director is not paid with zero sales', () => {
    expect(isRankQualified('Sales Director', {
      selfSalesCount: 0, teamSalesCount: 0, activeLegsCount: 0
    })).toBe(false);
  });

  test('Core Member needs 2 Sales Directors in the team', () => {
    expect(isRankQualified('Core Member', {
      selfSalesCount: 1, teamSalesCount: 500, activeLegsCount: 0, salesDirectorCount: 1
    })).toBe(false);
    expect(isRankQualified('Core Member', {
      selfSalesCount: 1, teamSalesCount: 500, activeLegsCount: 0, salesDirectorCount: 2
    })).toBe(true);
  });
});

describe('House & Sky commission table', () => {
  test('one table carries the poster rates', () => {
    expect(Object.keys(COMMISSION_TABLES)).toEqual(['HOUSE_AND_SKY']);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY.Advisor).toBe(5);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY['Team Leader']).toBe(8);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY['Senior Team Leader']).toBe(10);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY['Business Development Manager']).toBe(12);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY['Sales Manager']).toBe(15);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY['Senior Sales Manager']).toBe(18);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY['Sales Director']).toBe(20);
    expect(COMMISSION_TABLES.HOUSE_AND_SKY['Core Member']).toBe(5);
  });

  test('tableToRankOverrides produces the eight poster ranks', () => {
    const overrides = tableToRankOverrides('HOUSE_AND_SKY');
    expect(overrides).toHaveLength(8);
    const leader = overrides.find((row) => row.rank === 'Team Leader');
    expect(leader.commissionPercent).toBe(8);
  });
});

const step = (ladderRate, royaltyRate = 0) => ({ ladderRate, royaltyRate });

describe('allocateCommission — one formula for every sale', () => {
  test('seller 5%, sponsor 10%, top 20% on a 1,000,000 sale stays inside 20%', () => {
    const { lines, totalPaid, expectedLadder } = allocateCommission(1000000, [
      step(5), step(10), step(20)
    ]);
    expect(lines.map((line) => line.gapAmount)).toEqual([50000, 50000, 100000]);
    expect(lines.map((line) => line.differentialRate)).toEqual([5, 5, 10]);
    expect(totalPaid).toBe(200000);
    expect(expectedLadder).toBe(200000);
  });

  test('an under-qualified sponsor (rate 0) absorbs no slice', () => {
    const { lines } = allocateCommission(1000000, [step(5), step(0), step(10)]);
    expect(lines.map((line) => line.gapAmount)).toEqual([50000, 50000]);
    expect(lines.map((line) => line.differentialRate)).toEqual([5, 5]);
    expect(lines.reduce((sum, line) => sum + line.commissionAmount, 0)).toBe(100000);
  });

  test('the selling Core Member gets the 20% cap plus 5% royalty once', () => {
    const { lines, totalPaid } = allocateCommission(799200, [step(20, 5)]);
    expect(lines).toHaveLength(1);
    expect(lines[0].differentialRate).toBe(20);
    expect(lines[0].commissionRate).toBe(20);
    expect(lines[0].turnoverAmount).toBe(39960);
    expect(lines[0].commissionAmount).toBe(199800);
    expect(totalPaid).toBe(roundMoney(799200 * 0.25));
  });

  test('a second Core Member gets nothing after the cap and the royalty are taken', () => {
    const { lines, totalPaid } = allocateCommission(799200, [step(20, 5), step(20, 5)]);
    expect(lines).toHaveLength(1);
    expect(lines[0].turnoverAmount).toBe(39960);
    expect(totalPaid).toBe(199800);
  });

  test('a Core Member above a full 20% ladder is royalty only, with a 0 gap', () => {
    const { lines, totalPaid } = allocateCommission(799200, [step(5), step(20), step(20, 5)]);
    expect(lines).toHaveLength(3);
    expect(lines[2].differentialRate).toBe(0);
    expect(lines[2].commissionRate).toBe(20);
    expect(lines[2].turnoverAmount).toBe(39960);
    expect(lines[2].commissionAmount).toBe(39960);
    expect(lines.filter((line) => line.turnoverAmount > 0)).toHaveLength(1);
    expect(totalPaid).toBe(roundMoney(799200 * 0.25));
  });

  test('royalty-only storage uses a 0 gap, not the 5% royalty as the differential', () => {
    const next = canonicalStoredFields({
      rankAtSale: 'Core Member',
      commissionRate: 5,
      differentialRate: 5,
      turnoverAmount: 39960,
      commissionAmount: 39960
    }, 20);
    expect(next.changed).toBe(true);
    expect(next.differentialRate).toBe(0);
    expect(next.commissionRate).toBe(20);
    expect(next.commissionAmount).toBe(39960);
  });

  test('ladder paise plus one royalty match the sale on awkward amounts', () => {
    const chain = [
      step(5), step(8), step(10), step(12), step(15), step(18), step(20, 5), step(20, 5)
    ];
    for (const amount of [1, 3, 10.01, 99.99, 799200, 835200, 1367510.17]) {
      const { lines, expectedLadder, totalPaid } = allocateCommission(amount, chain);
      const ladder = roundMoney(lines.reduce((sum, line) => sum + line.gapAmount, 0));
      const royalty = roundMoney(lines.reduce((sum, line) => sum + line.turnoverAmount, 0));
      expect(ladder).toBe(expectedLadder);
      expect(royalty).toBe(roundMoney((amount * 5) / 100));
      expect(totalPaid).toBe(roundMoney(ladder + royalty));
      expect(lines.filter((line) => line.turnoverAmount > 0)).toHaveLength(1);
      lines.forEach((line) => {
        expect(line.commissionAmount).toBe(roundMoney(line.gapAmount + line.turnoverAmount));
        if (line.turnoverAmount > 0 && line.gapAmount === 0) {
          expect(line.differentialRate).toBe(0);
        }
      });
    }
  });
});
