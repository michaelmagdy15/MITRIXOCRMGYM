import assert from 'node:assert';
import { test, describe } from 'node:test';
import {
  MEMBER_CATEGORIES,
  CANONICAL_TIERS,
  CANONICAL_TIER_LABELS,
  toCanonicalTier,
  normalizeMemberCategory,
  normalizeTierCategory,
  getSessionAllowedTiers,
  getMemberCategory,
  isPackageMatchingFilter,
  validateBookingRules,
  CanonicalTier,
  MemberCategory,
} from './memberCategories';
import { STRIKE_SCHEDULES, generateStrikeClassesForDateRange } from '../constants/strikeSchedules';

describe('Strike 4 Kids + 4 Juniors Program Tiers & Strict Booking Isolation', () => {
  test('exposes all 9 canonical tiers and 9 active member categories', () => {
    assert.strictEqual(CANONICAL_TIERS.length, 9);
    assert.strictEqual(MEMBER_CATEGORIES.length, 9);
    for (const tier of CANONICAL_TIERS) {
      assert.ok(CANONICAL_TIER_LABELS[tier], `Missing label for ${tier}`);
    }
  });

  test('maps Kids & Juniors program strings to their exact canonical tiers', () => {
    const cases: Array<[string, CanonicalTier]> = [
      ['Kids Welcome', 'KIDS_WELCOME'],
      ['Kids Only', 'KIDS'],
      ['Kids', 'KIDS'],
      ['Kids Pro', 'KIDS_PRO'],
      ['Kids Fighter', 'KIDS_FIGHTER'],
      ['Junior Welcome', 'JUNIORS_WELCOME'],
      ['Juniors Welcome', 'JUNIORS_WELCOME'],
      ['Junior Only', 'JUNIORS'],
      ['Juniors', 'JUNIORS'],
      ['Junior Pro', 'JUNIORS_PRO'],
      ['Juniors Pro', 'JUNIORS_PRO'],
      ['Junior Advanced', 'JUNIORS_PRO'],
      ['Junior Fighter', 'JUNIORS_FIGHTER'],
      ['Juniors Fighter', 'JUNIORS_FIGHTER'],
      ['Adults', 'ADULT'],
    ];

    for (const [input, expected] of cases) {
      assert.strictEqual(toCanonicalTier(input), expected, `toCanonicalTier(${input})`);
    }
  });

  test('strict 1-to-1 isolation matrix across all 4 Kids + 4 Juniors + Adults tiers', () => {
    const programs: Array<{ cat: MemberCategory; tier: CanonicalTier; className: string }> = [
      { cat: 'Kids Welcome', tier: 'KIDS_WELCOME', className: 'Kids Welcome Boxing' },
      { cat: 'Kids Only', tier: 'KIDS', className: 'Kids Boxing' },
      { cat: 'Kids Pro', tier: 'KIDS_PRO', className: 'Kids Pro Boxing' },
      { cat: 'Kids Fighter', tier: 'KIDS_FIGHTER', className: 'Kids Fighter Boxing' },
      { cat: 'Junior Welcome', tier: 'JUNIORS_WELCOME', className: 'Junior Welcome Boxing' },
      { cat: 'Junior Only', tier: 'JUNIORS', className: 'Juniors Boxing' },
      { cat: 'Junior Pro', tier: 'JUNIORS_PRO', className: 'Juniors Pro Boxing' },
      { cat: 'Junior Fighter', tier: 'JUNIORS_FIGHTER', className: 'Junior Fighter Boxing' },
      { cat: 'Adults', tier: 'ADULT', className: 'Adult Boxing & Conditioning' },
    ];

    for (const memberProg of programs) {
      for (const sessionProg of programs) {
        const res = validateBookingRules(
          { memberCategory: memberProg.cat, branch: 'Mivida Compound' },
          {
            name: sessionProg.className,
            tier: sessionProg.cat,
            allowed_tiers: [sessionProg.tier],
            branch: 'Mivida Compound',
          }
        );

        if (memberProg.tier === sessionProg.tier) {
          assert.strictEqual(
            res.allowed,
            true,
            `${memberProg.cat} should be allowed to book ${sessionProg.cat}, got: ${res.error}`
          );
        } else {
          assert.strictEqual(
            res.allowed,
            false,
            `${memberProg.cat} MUST NOT book ${sessionProg.cat}`
          );
          assert.strictEqual(res.status, 403);
        }
      }
    }
  });

  test('legacy Junior Advanced member maps cleanly to JUNIORS_PRO and books Junior Pro sessions', () => {
    assert.strictEqual(normalizeMemberCategory('Junior Advanced'), 'Junior Pro');
    assert.strictEqual(toCanonicalTier('Junior Advanced'), 'JUNIORS_PRO');

    const allowPro = validateBookingRules(
      { memberCategory: 'Junior Advanced', branch: 'Maxim Compound' },
      { name: 'Juniors Pro Boxing', tier: 'Junior Pro', allowed_tiers: ['JUNIORS_PRO'], branch: 'Maxim Compound' }
    );
    assert.strictEqual(allowPro.allowed, true);

    const blockFighter = validateBookingRules(
      { memberCategory: 'Junior Advanced', branch: 'Maxim Compound' },
      { name: 'Junior Fighter Boxing', tier: 'Junior Fighter', allowed_tiers: ['JUNIORS_FIGHTER'], branch: 'Maxim Compound' }
    );
    assert.strictEqual(blockFighter.allowed, false);
  });

  test('enforces home-branch isolation for youth while allowing Adults multi-branch', () => {
    const mividaKidsAtMaxim = validateBookingRules(
      { memberCategory: 'Kids Welcome', branch: 'Mivida Compound' },
      { name: 'Kids Welcome Boxing', tier: 'Kids Welcome', allowed_tiers: ['KIDS_WELCOME'], branch: 'Maxim Compound' }
    );
    assert.strictEqual(mividaKidsAtMaxim.allowed, false);

    const maximAdultAtImpact = validateBookingRules(
      { memberCategory: 'Adults', branch: 'Maxim Compound' },
      { name: 'Adult Boxing (Impact)', tier: 'Adults', allowed_tiers: ['ADULT'], branch: 'Impact by Strike' }
    );
    assert.strictEqual(maximAdultAtImpact.allowed, true);
  });

  test('matches Strike packages to the appropriate 4 Kids + 4 Juniors categories', () => {
    const welcomePkg = { name: 'Welcome Session (5S) - NEW', isActive: true, branch: 'ALL' };
    const kidsJun2mPkg = { name: 'Kids & Juniors 2 Month (20S) - NEW', isActive: true, branch: 'ALL' };
    const kidsJunProPkg = { name: 'Kids Pro & Juniors Pro 3 Month (30S) - NEW', isActive: true, branch: 'ALL' };
    const fighterPkg = { name: 'Fighter Team 3 Month - NEW', isActive: true, branch: 'ALL' };

    assert.strictEqual(isPackageMatchingFilter(welcomePkg, 'Kids Welcome', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(welcomePkg, 'Junior Welcome', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(welcomePkg, 'Kids Only', 'Maxim Compound'), false);

    assert.strictEqual(isPackageMatchingFilter(kidsJun2mPkg, 'Kids Only', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(kidsJun2mPkg, 'Junior Only', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(kidsJun2mPkg, 'Kids Pro', 'Maxim Compound'), false);

    assert.strictEqual(isPackageMatchingFilter(kidsJunProPkg, 'Kids Pro', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(kidsJunProPkg, 'Junior Pro', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(kidsJunProPkg, 'Kids Fighter', 'Maxim Compound'), false);

    assert.strictEqual(isPackageMatchingFilter(fighterPkg, 'Kids Fighter', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(fighterPkg, 'Junior Fighter', 'Maxim Compound'), true);
    assert.strictEqual(isPackageMatchingFilter(fighterPkg, 'Adults', 'Maxim Compound'), false);
  });

  test('Mivida schedule has Sat/Mon/Wed 5 PM Kids (4 programs), 6 PM Juniors (4 programs), and 8 PM Adults', () => {
    const mivida = STRIKE_SCHEDULES.mivida.slots;
    for (const day of [6, 1, 3] as const) {
      const kidsAt5 = mivida.filter(s => s.dayOfWeek === day && s.startTime === '17:00' && s.category === 'Kids');
      const juniorsAt6 = mivida.filter(s => s.dayOfWeek === day && s.startTime === '18:00' && s.category === 'Juniors');
      assert.strictEqual(kidsAt5.length, 4, `Expected 4 Kids programs at 5 PM on day ${day}`);
      assert.strictEqual(juniorsAt6.length, 4, `Expected 4 Juniors programs at 6 PM on day ${day}`);
      assert.deepStrictEqual(
        kidsAt5.map(s => toCanonicalTier(s.tier)),
        ['KIDS_WELCOME', 'KIDS', 'KIDS_PRO', 'KIDS_FIGHTER']
      );
      assert.deepStrictEqual(
        juniorsAt6.map(s => toCanonicalTier(s.tier)),
        ['JUNIORS_WELCOME', 'JUNIORS', 'JUNIORS_PRO', 'JUNIORS_FIGHTER']
      );
    }

    const adultDays = mivida.filter(s => s.category === 'Adults').map(s => s.dayOfWeek).sort();
    assert.deepStrictEqual(adultDays, [0, 1, 2, 3]);

    // Verify deterministic schedule generator includes cutoffMinutes=60 and preserves legacy JUNIORS_PRO doc ID suffix
    const monday = new Date('2026-12-21T10:00:00Z');
    const generated = generateStrikeClassesForDateRange(monday, 1, 'mivida');
    assert.strictEqual(generated.length, 9); // 4 Kids + 4 Juniors + 1 Adult
    assert.ok(generated.every(c => c.cutoffMinutes === 60));
    assert.ok(generated.some(c => c.id === 'strike_mivida_2026-12-21_1800_junioradvanced'));
    assert.ok(generated.some(c => c.id === 'strike_mivida_2026-12-21_1700_kidswelcome'));
    assert.ok(generated.some(c => c.id === 'strike_mivida_2026-12-21_1700_kidsfighter'));
    assert.ok(generated.some(c => c.id === 'strike_mivida_2026-12-21_1800_juniorwelcome'));
    assert.ok(generated.some(c => c.id === 'strike_mivida_2026-12-21_1800_juniorfighter'));
  });

  test('resolves client category reliably ignoring non-tier lead labels', () => {
    assert.strictEqual(getMemberCategory({ category: 'No answer', packageType: 'Welcome Session (5S) - NEW' }), 'Kids Welcome');
    assert.strictEqual(getMemberCategory({ memberCategory: 'Kids Fighter' }), 'Kids Fighter');
    assert.strictEqual(normalizeTierCategory('junior_fighter').tier, 'Junior Fighter');
    assert.deepStrictEqual(getSessionAllowedTiers({ name: 'Junior Welcome Boxing' }), ['JUNIORS_WELCOME']);
  });
});
