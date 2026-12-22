import { describe, expect, it } from 'vitest';
import type { Client } from '../types';
import {
  buildMonthGrid,
  buildTimeAxis,
  buildWeekDays,
  detectSlotConflict,
  filterClientsForCoachSidebar,
  formatCompactTime12h,
  formatTime12h,
  isSlotWithinWorkingHours,
  normalizeRawSessionToCalendarSlot,
  normalizeTimeHHmm,
  parseCoachDayShift,
  parseTimeToMinutes,
  pickNextAvailableTimeForDay,
  sessionBelongsToCoach,
  type CoachCalendarSlotSession,
  type CoachIdentityLike,
} from './coachScheduleCalendar';

describe('coachScheduleCalendar pure engine', () => {
  describe('12h and 24h time & workingHours parsing', () => {
    it('parses both 24h and 12h AM/PM time formats accurately', () => {
      expect(parseTimeToMinutes('09:00')).toBe(9 * 60);
      expect(parseTimeToMinutes('21:00')).toBe(21 * 60);
      expect(parseTimeToMinutes('09:00 AM')).toBe(9 * 60);
      expect(parseTimeToMinutes('09:00 PM')).toBe(21 * 60);
      expect(parseTimeToMinutes('9:30 pm')).toBe(21 * 60 + 30);
      expect(parseTimeToMinutes('12:00 AM')).toBe(0);
      expect(parseTimeToMinutes('12:00 PM')).toBe(12 * 60);
      expect(parseTimeToMinutes('2026-12-23T15:45:00')).toBe(15 * 60 + 45);

      expect(normalizeTimeHHmm('9:00 AM')).toBe('09:00');
      expect(normalizeTimeHHmm('09:00 PM')).toBe('21:00');
      expect(formatTime12h('15:00')).toBe('3:00 PM');
      expect(formatCompactTime12h('10:00')).toBe('10a');
      expect(formatCompactTime12h('15:30')).toBe('3:30p');
    });

    it('supports both Coach workingHours (Monday..Sunday, from/to 12h) and coachSchedules.days (monday..sunday, startTime/endTime 24h)', () => {
      const twelveHourMap = {
        Monday: { enabled: true, from: '09:00 AM', to: '09:00 PM' },
        Tuesday: { enabled: true, start: '10:30 AM', end: '06:00 PM' },
        Friday: { enabled: false, from: '09:00 AM', to: '05:00 PM' },
      };

      const monShift = parseCoachDayShift(twelveHourMap, 'Monday');
      expect(monShift.enabled).toBe(true);
      expect(monShift.startHour).toBe(9);
      expect(monShift.endHour).toBe(21);
      expect(monShift.startTime).toBe('09:00');
      expect(monShift.endTime).toBe('21:00');
      expect(monShift.label).toBe('9AM–9PM');

      const tueShift = parseCoachDayShift(twelveHourMap, 'Tuesday');
      expect(tueShift.enabled).toBe(true);
      expect(tueShift.startTime).toBe('10:30');
      expect(tueShift.endTime).toBe('18:00');
      expect(tueShift.label).toBe('10:30AM–6PM');

      const friShift = parseCoachDayShift(twelveHourMap, 'Friday');
      expect(friShift.enabled).toBe(false);
      expect(friShift.label).toBe('Day Off');

      const scheduleDocFormat = {
        days: {
          wednesday: { enabled: true, startTime: '08:00', endTime: '16:00' },
          sunday: { enabled: false, startTime: '09:00', endTime: '21:00' },
        },
      };
      const wedShift = parseCoachDayShift(scheduleDocFormat, 'Wednesday');
      expect(wedShift.enabled).toBe(true);
      expect(wedShift.startHour).toBe(8);
      expect(wedShift.endHour).toBe(16);
      expect(wedShift.label).toBe('8AM–4PM');
    });
  });

  describe('buildTimeAxis, buildWeekDays, and buildMonthGrid', () => {
    it('builds hourly time axis from 06:00 (6:00 AM) to 22:00 (10:00 PM)', () => {
      const axis = buildTimeAxis(6, 22);
      expect(axis).toHaveLength(17);
      expect(axis[0]).toMatchObject({ hour: 6, time: '06:00', label: '6:00 AM' });
      expect(axis[6]).toMatchObject({ hour: 12, time: '12:00', label: '12:00 PM' });
      expect(axis[16]).toMatchObject({ hour: 22, time: '22:00', label: '10:00 PM' });
    });

    it('builds 7 ordered week days starting Monday (or Sunday) with parsed shifts', () => {
      const workingHours = {
        Monday: { enabled: true, start: '09:00 AM', end: '09:00 PM' },
        Sunday: { enabled: false, start: '09:00', end: '21:00' },
      };
      // Wednesday 2026-12-23
      const weekMon = buildWeekDays(new Date(2026, 11, 23), 1, workingHours);
      expect(weekMon).toHaveLength(7);
      expect(weekMon[0].dayName).toBe('Monday');
      expect(weekMon[0].dateIso).toBe('2026-12-21');
      expect(weekMon[0].shift.label).toBe('9AM–9PM');
      expect(weekMon[6].dayName).toBe('Sunday');
      expect(weekMon[6].dateIso).toBe('2026-12-27');
      expect(weekMon[6].shift.enabled).toBe(false);

      // Overload: buildWeekDays(anchorDate, workingHours)
      const weekOverload = buildWeekDays('2026-12-23', workingHours);
      expect(weekOverload[0].dateIso).toBe('2026-12-21');

      // Sunday start
      const weekSun = buildWeekDays('2026-12-23', 0, workingHours);
      expect(weekSun[0].dayName).toBe('Sunday');
      expect(weekSun[0].dateIso).toBe('2026-12-20');
    });

    it('builds 35 or 42 month grid cells with sorted sessions and free working hours', () => {
      const workingHours = {
        monday: { enabled: true, startTime: '09:00', endTime: '12:00' },
        sunday: { enabled: false, startTime: '09:00', endTime: '12:00' },
      };
      const sessions: CoachCalendarSlotSession[] = [
        {
          id: 's2',
          coachId: 'c1',
          coachName: 'Ahmed Tarek',
          clientId: 'cl2',
          clientName: 'Omar',
          memberId: 'Q102',
          date: '2026-12-21', // Monday
          time: '11:00',
          endTime: '12:00',
          durationMinutes: 60,
          status: 'Scheduled',
        },
        {
          id: 's1',
          coachId: 'c1',
          coachName: 'Ahmed Tarek',
          clientId: 'cl1',
          clientName: 'Youssef',
          memberId: 'Q101',
          date: '2026-12-21',
          time: '09:00',
          endTime: '10:00',
          durationMinutes: 60,
          status: 'Scheduled',
        },
        {
          id: 's-cancelled',
          coachId: 'c1',
          coachName: 'Ahmed Tarek',
          clientId: 'cl3',
          clientName: 'Cancelled Slot',
          memberId: 'Q103',
          date: '2026-12-21',
          time: '10:00',
          endTime: '11:00',
          durationMinutes: 60,
          status: 'Cancelled',
        },
      ];

      const grid = buildMonthGrid('2026-12-15', workingHours, sessions, 1);
      expect([35, 42]).toContain(grid.length);

      const dec21 = grid.find((c) => c.dateIso === '2026-12-21');
      expect(dec21).toBeDefined();
      expect(dec21!.inCurrentMonth).toBe(true);
      expect(dec21!.isWorkingDay).toBe(true);
      // Sorted chronologically: 09:00, 10:00 (cancelled), 11:00
      expect(dec21!.sessions.map((s) => s.id)).toEqual(['s1', 's-cancelled', 's2']);
      // 09:00 and 11:00 are booked; 10:00 is Cancelled so 10:00 is free!
      expect(dec21!.freeHours).toEqual(['10:00']);

      const dec27 = grid.find((c) => c.dateIso === '2026-12-27'); // Sunday
      expect(dec27!.isWorkingDay).toBe(false);
      expect(dec27!.freeHours).toEqual([]);
    });
  });

  describe('working hours validation, conflict detection, and smart free-slot picking', () => {
    const workingHours = {
      days: {
        monday: {
          enabled: true,
          startTime: '09:00 AM',
          endTime: '05:00 PM',
          breakBlocks: [{ enabled: true, startTime: '13:00', endTime: '14:00', label: 'Lunch' }],
        },
        sunday: { enabled: false, startTime: '09:00', endTime: '17:00' },
      },
    };

    it('validates working hours, duration spillover, day-off, and break blocks', () => {
      // 2026-12-21 is Monday
      expect(isSlotWithinWorkingHours(workingHours, '2026-12-21', '09:00', 60)).toBe(true);
      expect(isSlotWithinWorkingHours(workingHours, '2026-12-21', '16:00', 60)).toBe(true);
      // 16:30 + 60m spills past 17:00
      expect(isSlotWithinWorkingHours(workingHours, '2026-12-21', '16:30', 60)).toBe(false);
      // 08:00 is before 09:00 shift start
      expect(isSlotWithinWorkingHours(workingHours, '2026-12-21', '08:00', 60)).toBe(false);
      // 13:00 overlaps Lunch break block
      expect(isSlotWithinWorkingHours(workingHours, '2026-12-21', '13:00', 60)).toBe(false);
      // Sunday is off
      expect(isSlotWithinWorkingHours(workingHours, '2026-12-27', '10:00', 60)).toBe(false);
    });

    it('detects exact & partial overlaps while ignoring adjacent slots, cancelled sessions, and ignoreSessionId', () => {
      const sessions: CoachCalendarSlotSession[] = [
        {
          id: 'sess-10',
          coachId: 'COACH-009',
          coachName: 'Ahmed Tarek',
          clientId: 'c1',
          clientName: 'Youssef H.',
          memberId: 'Q1496',
          date: '2026-12-21',
          time: '10:00',
          endTime: '11:00',
          durationMinutes: 60,
          status: 'Scheduled',
        },
        {
          id: 'sess-cancelled',
          coachId: 'COACH-009',
          coachName: 'Ahmed Tarek',
          clientId: 'c2',
          clientName: 'Mona',
          memberId: 'Q1500',
          date: '2026-12-21',
          time: '14:00',
          endTime: '15:00',
          durationMinutes: 60,
          status: 'Cancelled',
        },
      ];

      // Exact overlap at 10:00
      const exact = detectSlotConflict(sessions, '2026-12-21', '10:00', 60);
      expect(exact.hasConflict).toBe(true);
      expect(exact.conflictingSessions.map((s) => s.id)).toEqual(['sess-10']);

      // Partial overlap (09:30 for 60m -> 09:30..10:30 overlaps 10:00..11:00)
      expect(detectSlotConflict(sessions, '2026-12-21', '09:30', 60).hasConflict).toBe(true);

      // Adjacent boundary (09:00..10:00 and 11:00..12:00) -> NO conflict
      expect(detectSlotConflict(sessions, '2026-12-21', '09:00', 60).hasConflict).toBe(false);
      expect(detectSlotConflict(sessions, '2026-12-21', '11:00', 60).hasConflict).toBe(false);

      // Ignoring self when dragging sess-10
      expect(
        detectSlotConflict(sessions, '2026-12-21', '10:00', 60, 'sess-10').hasConflict
      ).toBe(false);

      // Cancelled session at 14:00 does NOT block
      expect(detectSlotConflict(sessions, '2026-12-21', '14:00', 60).hasConflict).toBe(false);
    });

    it('picks smart next free working hour for Month-view drops', () => {
      const sessions: CoachCalendarSlotSession[] = [
        {
          id: 's9',
          coachId: 'COACH-009',
          coachName: 'Ahmed Tarek',
          clientId: 'c1',
          clientName: 'Client A',
          memberId: 'Q1',
          date: '2026-12-21',
          time: '09:00',
          endTime: '10:00',
          durationMinutes: 60,
          status: 'Scheduled',
        },
        {
          id: 's10',
          coachId: 'COACH-009',
          coachName: 'Ahmed Tarek',
          clientId: 'c2',
          clientName: 'Client B',
          memberId: 'Q2',
          date: '2026-12-21',
          time: '10:00',
          endTime: '11:00',
          durationMinutes: 60,
          status: 'Attended',
        },
      ];

      // 09:00 and 10:00 are taken -> picks 11:00
      expect(pickNextAvailableTimeForDay(workingHours, sessions, '2026-12-21')).toBe('11:00');

      // Preferred 13:00 is Lunch break -> advances to 14:00
      expect(pickNextAvailableTimeForDay(workingHours, sessions, '2026-12-21', '13:00')).toBe(
        '14:00'
      );

      // Preferred 15:00 is open -> keeps 15:00
      expect(pickNextAvailableTimeForDay(workingHours, sessions, '2026-12-21', '3:00 PM')).toBe(
        '15:00'
      );
    });
  });

  describe('COACH-009 (Ahmed Tarek) unified client & session matching', () => {
    const ahmedCoach: CoachIdentityLike = {
      id: 'coach-doc-ahmed',
      coachDocId: 'coach-doc-ahmed',
      userId: 'uid-ahmed-tarek',
      coachId: 'COACH-009',
      customId: 'ahmed-010',
      name: 'Ahmed Tarek',
    };

    const mockClients: Client[] = [
      {
        id: 'client-1',
        name: 'Youssef Hassan',
        phone: '+20 115 171 4366',
        status: 'Active',
        memberId: '27137',
        redgitsId: '27137',
        barcode: 'Q1496',
        assignedCoachId: 'COACH-009',
        ptSessionsRemaining: 8,
      } as Client,
      {
        id: 'client-2',
        name: 'Mariam Adel',
        phone: '01001234567',
        status: 'Active',
        memberId: 'P20',
        trainerName: 'Coach Ahmed Tarek',
        packages: [
          {
            id: 'pkg-1',
            packageName: '12 Sessions PT',
            status: 'Active',
            type: 'Private',
            sessionsRemaining: 5,
          },
        ],
      } as Client,
      {
        id: 'client-3',
        name: 'Karim Nabil',
        phone: '01229876543',
        status: 'Active',
        memberId: '1088',
        assignedCoachId: 'COACH-002',
        assignedCoachName: 'Other Coach',
        ptSessionsRemaining: 3,
      } as Client,
      {
        id: 'lead-1',
        name: 'Walk-in Lead',
        phone: '01550000000',
        status: 'Lead',
        assignedCoachId: 'COACH-009',
      } as Client,
    ];

    const rangeSessions: CoachCalendarSlotSession[] = [
      {
        id: 'rs-1',
        coachId: 'uid-ahmed-tarek',
        coachName: 'Ahmed Tarek',
        clientId: 'client-1',
        clientName: 'Youssef Hassan',
        memberId: 'Q1496',
        date: '2026-12-22',
        time: '10:00',
        endTime: '11:00',
        durationMinutes: 60,
        status: 'Scheduled',
      },
      {
        id: 'rs-2',
        coachId: 'COACH-009',
        coachName: 'Ahmed Tarek',
        clientId: 'client-1',
        clientName: 'Youssef Hassan',
        memberId: 'Q1496',
        date: '2026-12-24',
        time: '10:00',
        endTime: '11:00',
        durationMinutes: 60,
        status: 'Scheduled',
      },
    ];

    it('matches assigned clients via COACH-009, userId, customId, and normalized trainerName while excluding leads', () => {
      const assigned = filterClientsForCoachSidebar(
        mockClients,
        ahmedCoach,
        '',
        'assigned',
        rangeSessions
      );
      expect(assigned.map((item) => item.id)).toEqual(['client-2', 'client-1']);

      const youssef = assigned.find((i) => i.id === 'client-1')!;
      expect(youssef.memberId).toBe('Q1496');
      expect(youssef.ptSessionsRemaining).toBe(8);
      expect(youssef.ptBadgeLabel).toBe('8 PT left');
      expect(youssef.scheduledCountInRange).toBe(2);

      const mariam = assigned.find((i) => i.id === 'client-2')!;
      expect(mariam.ptSessionsRemaining).toBe(5);
      expect(mariam.activePackageName).toBe('12 Sessions PT');
    });

    it('filters cleanly by #memberId, core phone digits, and name in both assigned and all scopes', () => {
      const byCode = filterClientsForCoachSidebar(mockClients, ahmedCoach, '#Q1496', 'assigned');
      expect(byCode).toHaveLength(1);
      expect(byCode[0].id).toBe('client-1');

      const byPhone = filterClientsForCoachSidebar(
        mockClients,
        ahmedCoach,
        '01151714366',
        'assigned'
      );
      expect(byPhone).toHaveLength(1);
      expect(byPhone[0].id).toBe('client-1');

      const allMembers = filterClientsForCoachSidebar(mockClients, ahmedCoach, '', 'all');
      expect(allMembers).toHaveLength(3); // Excludes Lead
      // Assigned clients float above unassigned/other-coach clients
      expect(allMembers[0].isAssignedToCoach).toBe(true);
      expect(allMembers[1].isAssignedToCoach).toBe(true);
      expect(allMembers[2].id).toBe('client-3');
      expect(allMembers[2].isAssignedToCoach).toBe(false);
    });

    it('matches raw sessions stored under uid, COACH-009, coachDocId, or legacy coachName and normalizes No Show -> No-Show', () => {
      expect(sessionBelongsToCoach({ coachId: 'COACH-009' }, ahmedCoach)).toBe(true);
      expect(sessionBelongsToCoach({ trainerId: 'uid-ahmed-tarek' }, ahmedCoach)).toBe(true);
      expect(sessionBelongsToCoach({ coachDocId: 'coach-doc-ahmed' }, ahmedCoach)).toBe(true);
      expect(sessionBelongsToCoach({ coachId: 'ahmed-010' }, ahmedCoach)).toBe(true);
      expect(sessionBelongsToCoach({ coachName: 'C/ Ahmed Tarek' }, ahmedCoach)).toBe(true);
      expect(sessionBelongsToCoach({ coachId: 'COACH-002', coachName: 'Other' }, ahmedCoach)).toBe(
        false
      );

      const normalized = normalizeRawSessionToCalendarSlot(
        'doc-1',
        {
          coachId: 'COACH-009',
          coachName: 'Ahmed Tarek',
          clientId: 'client-1',
          clientName: 'Youssef Hassan',
          date: '2026-12-23',
          startTime: '14:00',
          duration: 45,
          status: 'No Show',
        },
        ahmedCoach
      );
      expect(normalized.time).toBe('14:00');
      expect(normalized.endTime).toBe('14:45');
      expect(normalized.durationMinutes).toBe(45);
      expect(normalized.status).toBe('No-Show');
    });
  });
});
