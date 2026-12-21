import assert from 'node:assert/strict';
import type { Client, Payment } from '../types';
import {
  buildSalesPaymentSheetReport,
  computeAgeFromClient,
  computeRepSummaryRow,
  getInzanCommissionRate,
} from './salesPaymentSheet';

// 1. Exact December 2026 Excel formula verification
assert.equal(getInzanCommissionRate(0.6933), 0);
assert.equal(getInzanCommissionRate(0.8), 0.04);
assert.equal(getInzanCommissionRate(0.8532), 0.04);
assert.equal(getInzanCommissionRate(1.0), 0.05);
assert.equal(getInzanCommissionRate(1.2), 0.065);
assert.equal(getInzanCommissionRate(1.4086), 0.065);
assert.equal(getInzanCommissionRate(1.5), 0.07);
assert.equal(getInzanCommissionRate(2.0), 0.075);

// Verify Simary row from December 2026: Achieved 464,840, Target 330,000 => VAT 56,942.90, After VAT 407,897.10, Comm 6.5% => 26,513.31
const simary = computeRepSummaryRow({ name: 'Abdelrahman Simary', achieved: 464840, target: 330000, dealCount: 30 });
assert.equal(simary.vat, 56942.9);
assert.equal(simary.afterVat, 407897.1);
assert.equal(simary.commissionRate, 0.065);
assert.equal(simary.commission, 26513.31);
assert.equal(simary.isGreen, true);

// Verify Sherif row from December 2026: Achieved 230,370, Target 270,000 => 85.32% => 4% => 8,085.99
const sherif = computeRepSummaryRow({ name: 'Sherif Ramadan', achieved: 230370, target: 270000, dealCount: 15 });
assert.equal(sherif.isGreen, true);
assert.equal(sherif.commissionRate, 0.04);
assert.equal(sherif.commission, 8085.99);

// 2. Age extraction from National ID / DOB
assert.equal(computeAgeFromClient({ dateOfBirth: '2000-01-01' } as Client, new Date('2026-12-21')), 26);

// 3. Split tender + demographic breakdown
const clients = [
  { id: 'c1', name: 'Youssef Yasser', memberId: '5716', phone: '01155678271', source: 'Walk-in', gender: 'Male', dateOfBirth: '1998-05-01' },
  { id: 'c2', name: 'Nahla Elba', memberId: '5621', phone: '01101570767', source: 'Instagram', gender: 'Female', dateOfBirth: '1995-02-01' },
] as Client[];

const payments = [
  {
    id: 'redgits-fin-1-15722',
    clientId: 'c1',
    amount: 31500,
    amount_paid: 31500,
    date: '2026-12-02',
    method: 'Cash',
    secondaryMethod: 'Credit Card',
    primaryTenderAmount: 28000,
    secondaryTenderAmount: 3500,
    packageType: 'Premium Membership',
    salesName: 'Kristen',
  },
  {
    id: 'redgits-fin-2-15723',
    clientId: 'c2',
    amount: 6000,
    amount_paid: 6000,
    date: '2026-12-02',
    method: 'Instapay',
    packageType: '1 Month Membership',
    salesName: 'Simary',
  },
] as Payment[];

const report = buildSalesPaymentSheetReport({
  payments,
  clients,
  categoryFilter: 'Memberships',
  dateFilter: '2026-12',
});

assert.equal(report.rows.length, 2);
assert.equal(report.grandCash, 28000);
assert.equal(report.grandVisa, 3500);
assert.equal(report.grandInstapay, 6000);
assert.equal(report.grandTotal, 37500);
assert.equal(report.byGender.find((g) => g.label === 'Male')?.total, 31500);
assert.equal(report.byGender.find((g) => g.label === 'Female')?.total, 6000);
assert.equal(report.bySource.find((s) => s.label === 'Walk-in')?.total, 31500);

console.log('salesPaymentSheet.test.ts passed all assertions');
