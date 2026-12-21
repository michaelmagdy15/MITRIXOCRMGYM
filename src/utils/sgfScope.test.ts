import assert from 'node:assert/strict';
import type { Client, Package, Payment } from '../types';
import {
  computeSgfOwnerMetrics,
  isSgfAcademyClient,
  isSgfAcademyPackageName,
  isSgfAcademyPayment,
  isSgfClassSchedule,
} from './sgfScope';

const now = new Date('2026-12-16T12:00:00Z');

// 1. Package name scoping — strict SGF combat/martial arts only
assert.equal(isSgfAcademyPackageName('SGF Academy Monthly'), true);
assert.equal(isSgfAcademyPackageName('MMA Kickboxing Adults'), true);
assert.equal(isSgfAcademyPackageName('Muay Thai Adults'), true);
assert.equal(isSgfAcademyPackageName('BJJ Gi Beginners'), true);
assert.equal(isSgfAcademyPackageName('Calisthenics 8 Sessions'), false);
assert.equal(isSgfAcademyPackageName('Pilates Reformer'), false);
assert.equal(isSgfAcademyPackageName('Ballet Kids'), false);
assert.equal(isSgfAcademyPackageName('Gymnastics'), false);
assert.equal(isSgfAcademyPackageName('Afro Dance'), false);
assert.equal(isSgfAcademyPackageName('Peachy Glutes'), false);
assert.equal(isSgfAcademyPackageName('Jump Rope'), false);
assert.equal(isSgfAcademyPackageName('12 Months Gold Gym Membership'), false);
assert.equal(isSgfAcademyPackageName('10 Sessions PT'), false);
assert.equal(isSgfAcademyPackageName('Cure Clinic Physiotherapy'), false);
assert.equal(isSgfAcademyPackageName('Nutrition Monthly Plan'), false);

// 1b. Class schedule scoping
assert.equal(isSgfClassSchedule({ name: 'MMA Advanced' } as any), true);
assert.equal(isSgfClassSchedule({ name: 'Pilates Reformer', academyScope: 'sgf' } as any), true);
assert.equal(isSgfClassSchedule({ name: 'MMA Advanced', academyScope: 'inzan' } as any), false);
assert.equal(isSgfClassSchedule({ name: 'Pilates Reformer' } as any), false);
assert.equal(isSgfClassSchedule({ name: 'Calisthenics Flow' } as any), false);
assert.equal(isSgfClassSchedule({ name: 'Ballet Kids' } as any), false);

const catalog: Package[] = [
  {
    id: 'pkg-sgf',
    name: '8 Sessions Academy',
    category: 'SGF Academy',
    price: 3050,
    sessions: 8,
    expiryDays: 30,
    branch: 'Garden 8',
    type: 'Group',
  },
  {
    id: 'pkg-gym',
    name: '12M Annual Membership',
    category: 'Membership',
    price: 24000,
    sessions: 365,
    expiryDays: 365,
    branch: 'Garden 8',
    type: 'Other',
  },
];

const clients: Client[] = [
  {
    id: 'c-sgf-q',
    name: 'Ziad Outsider',
    phone: '01001112223',
    status: 'Active',
    memberId: 'Q1940',
    memberCodePrefix: 'Q',
    packageType: 'SGF Academy Monthly',
  },
  {
    id: 'c-gym-sgf',
    name: 'Nour Gym Member',
    phone: '01112223334',
    status: 'Active',
    memberId: '5810',
    packageType: '12M Annual Membership',
    packages: [{ id: 'cp1', packageName: '8 Sessions Academy', status: 'Active' }],
  },
  {
    id: 'c-gym-only',
    name: 'Ali Gym Only',
    phone: '01223334445',
    status: 'Active',
    memberId: '5811',
    packageType: '12M Annual Membership',
  },
];

assert.equal(isSgfAcademyClient(clients[0]!, catalog), true);
assert.equal(isSgfAcademyClient(clients[1]!, catalog), true);
assert.equal(isSgfAcademyClient(clients[2]!, catalog), false);

const payments: Payment[] = [
  {
    id: 'pay-sgf-1',
    clientId: 'c-sgf-q',
    amount: 3050,
    amount_paid: 3050,
    date: '2026-12-16',
    method: 'Card',
    packageType: 'SGF Academy Monthly',
    status: 'paid',
  },
  {
    id: 'pay-sgf-2',
    clientId: 'c-gym-sgf',
    amount: 2750,
    amount_paid: 2750,
    date: '2026-12-10',
    method: 'InstaPay',
    packageType: '8 Sessions Academy',
    status: 'paid',
  },
  {
    id: 'pay-gym-excluded',
    clientId: 'c-gym-only',
    amount: 24000,
    amount_paid: 24000,
    date: '2026-12-16',
    method: 'Card',
    packageType: '12M Annual Membership',
    status: 'paid',
  },
  {
    id: 'pay-sgf-refunded',
    clientId: 'c-sgf-q',
    amount: 3050,
    amount_paid: 3050,
    date: '2026-12-16',
    method: 'Cash',
    packageType: 'SGF Academy Monthly',
    status: 'refunded',
  },
];

assert.equal(isSgfAcademyPayment(payments[0]!, catalog), true);
assert.equal(isSgfAcademyPayment(payments[1]!, catalog), true);
assert.equal(isSgfAcademyPayment(payments[2]!, catalog), false);
assert.equal(isSgfAcademyPayment(payments[3]!, catalog), false);

const metrics = computeSgfOwnerMetrics(payments, clients, catalog, 'month', now, [
  { id: 'sgf-1', name: 'Ezzat Heidar', isSgfInstructor: true, academyScope: 'sgf', status: 'working' } as any,
  { id: 'inzan-1', name: 'Regular INZAN Coach', role: 'coach', status: 'working' } as any,
]);
assert.equal(metrics.totalRevenue, 5800);
assert.equal(metrics.todayRevenue, 3050);
assert.equal(metrics.outsiderQRevenue, 3050);
assert.equal(metrics.memberRateRevenue, 2750);
assert.equal(metrics.transactionCount, 2);
assert.equal(metrics.activeSgfMembers, 2);
// Non-SGF INZAN coaches and sales reps must NEVER leak into SGF instructor metrics
assert.equal(metrics.byInstructor.some((b) => b.instructorName === 'Regular INZAN Coach'), false);
assert.equal(metrics.byInstructor.some((b) => b.instructorName === 'Ezzat Heidar'), true);
assert.equal(metrics.byInstructor.some((b) => b.instructorId === 'unassigned'), true);

console.log('sgfScope tests passed (6/6).');
