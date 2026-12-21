export type ClassStatus = 'active' | 'cancelled' | 'completed' | 'hold';

export interface MasterClassDefinition {
  id: string;
  name: string;
  description?: string;
  capacity: number;
  imageUrl?: string;
  classType: 'Free' | 'Paid';
  price: number;
  category: string;
  status: 'Active' | 'On Hold';
  branch?: string;
  allowedTiers?: string[];
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
  createdByName?: string;
  academyScope?: 'sgf' | 'inzan';
  sgfProgramKey?: string;
}

export interface ClassSchedule {
  id: string;
  masterClassId?: string;
  name: string;
  description?: string;
  imageUrl?: string;
  classType?: 'Free' | 'Paid';
  instructorId: string;
  instructorName: string;
  coachName?: string;
  category: string;
  capacity: number;
  price: number; // 0 for free classes
  startTime: string; // ISO string
  endTime: string; // ISO string
  status: ClassStatus;
  createdAt: string;
  updatedAt: string;
  attendees?: string[];
  waitlist?: string[];
  checkedIn?: string[];
  noShows?: string[];
  noShowsProcessed?: boolean;
  branch?: string;
  branch_id?: string;
  room?: string;
  tier?: string;
  allowed_tiers?: string[];
  allowedTiers?: string[];
  date?: string;
  time?: string;
  cutoffMinutes?: number;
  allowWalkInsViaAdminOnly?: boolean;
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  instructorNoShow?: boolean;
  instructorNoShowMarkedAt?: string;
  instructorNoShowMarkedBy?: string;
  instructorNoShowReason?: string;
  academyScope?: 'sgf' | 'inzan';
  sgfProgramKey?: string;
}

export type BookingStatus = 'booked' | 'waitlisted' | 'waitlist' | 'cancelled' | 'no-show' | 'attended';

export interface ClassBooking {
  id: string;
  classId: string;
  scheduleId?: string;
  className?: string;
  classDate?: string;
  classTime?: string;
  classStartTime?: string;
  classEndTime?: string;
  branch?: string;
  coachName?: string;
  clientId?: string;
  memberId: string;
  memberName: string;
  memberPhone?: string;
  status: BookingStatus;
  bookedAt: string; // ISO string
  cancelledAt?: string;
  attendedAt?: string;
  checkedInAt?: string;
  promotedAt?: string;
  paymentStatus?: 'pending' | 'completed' | 'refunded';
  transactionId?: string;
  policyAcceptedAt?: string;
  policyVersion?: string;
  cancellationRefunded?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type CancellationRequestStatus = 'pending' | 'approved' | 'rejected';

export interface CancellationRequest {
  id: string;
  classId: string;
  instructorId: string;
  reason: string;
  status: CancellationRequestStatus;
  requestedAt: string; // ISO string
  reviewedAt?: string; // ISO string
  reviewedBy?: string; // Manager ID
}
