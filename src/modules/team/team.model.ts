import { Schema, model, type Types } from 'mongoose';

/** Sections of the admin panel a team member can be given. */
export const PERMISSIONS = [
  'listings',
  'reviews',
  'claims',
  'verifications',
  'leads',
  'payments',
  'users',
  'companies',
  'blog',
  'settings',
  'analytics',
  'reports',
  'activity',
  'team',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Starting sets of permissions; each member can then be adjusted one by one. */
export const ROLES = {
  admin: PERMISSIONS.filter((p) => p !== 'team'),
  moderator: ['listings', 'reviews', 'claims', 'companies', 'activity'],
  finance: ['verifications', 'payments', 'reports', 'analytics', 'companies'],
  editor: ['blog', 'settings'],
  support: ['users', 'companies', 'leads', 'claims'],
  custom: [],
} as const satisfies Record<string, readonly Permission[]>;
export type Role = keyof typeof ROLES;
export const ROLE_NAMES = Object.keys(ROLES) as Role[];

export const MEMBER_STATUSES = ['active', 'disabled'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

const memberSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ROLE_NAMES, required: true },
    permissions: { type: [String], enum: PERMISSIONS, default: [] },
    status: { type: String, enum: MEMBER_STATUSES, default: 'active' },
    addedBy: { type: String, default: '' },
    lastActiveAt: { type: Date },
  },
  { timestamps: true },
);

export interface AdminMember {
  _id: Types.ObjectId;
  email: string;
  name: string;
  role: Role;
  permissions: Permission[];
  status: MemberStatus;
  addedBy: string;
  lastActiveAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const AdminMemberModel = model('AdminMember', memberSchema);

const auditSchema = new Schema(
  {
    actor: { type: String, required: true },
    method: { type: String, required: true },
    /** Route pattern, e.g. /v1/admin/reviews/:id */
    route: { type: String, required: true },
    targetId: { type: String, default: '' },
    /** Only safe, short fields from the request (status, note, title...). */
    detail: { type: Schema.Types.Mixed, default: {} },
    statusCode: { type: Number, required: true },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
auditSchema.index({ at: -1 });
auditSchema.index({ actor: 1, at: -1 });
auditSchema.index({ targetId: 1, at: -1 });
// Keep two years of history.
auditSchema.index({ at: 1 }, { expireAfterSeconds: 2 * 365 * 86_400, name: 'audit_ttl' });

export interface AuditEntry {
  _id: Types.ObjectId;
  actor: string;
  method: string;
  route: string;
  targetId: string;
  detail: Record<string, unknown>;
  statusCode: number;
  at: Date;
}

export const AuditModel = model('AuditEntry', auditSchema);
