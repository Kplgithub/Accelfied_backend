import { Types } from 'mongoose';
import { conflict, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import { AdminMemberModel, AuditModel, type AdminMember, type AuditEntry, type MemberStatus, type Permission, type Role } from './team.model.js';

export interface MemberInput {
  email: string;
  name: string;
  role: Role;
  permissions: Permission[];
}

const AUDIT_FIELDS = ['status', 'note', 'verified', 'role', 'permissions', 'title', 'kind', 'name', 'email'] as const;

/** Admin team members (sub admins) and the log of what every admin changed. */
export class TeamService {
  list(): Promise<AdminMember[]> {
    return AdminMemberModel.find().sort({ createdAt: 1 }).limit(500).lean<AdminMember[]>();
  }

  /** The admin panel asks this on every page, so it stays a single indexed read. */
  async active(email: string): Promise<AdminMember | null> {
    const member = await AdminMemberModel.findOneAndUpdate(
      { email: email.trim().toLowerCase(), status: 'active' },
      { $set: { lastActiveAt: new Date() } },
      { returnDocument: 'after' },
    ).lean<AdminMember>();
    return member;
  }

  async create(input: MemberInput, addedBy: string): Promise<AdminMember> {
    try {
      const created = await AdminMemberModel.create({ ...input, permissions: [...new Set(input.permissions)], addedBy });
      return created.toObject<AdminMember>();
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('This email is already on the team.');
      throw error;
    }
  }

  async update(id: string, changes: Partial<MemberInput> & { status?: MemberStatus }): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Team member not found');
    const set: Record<string, unknown> = { ...changes };
    if (changes.permissions) set.permissions = [...new Set(changes.permissions)];
    const result = await AdminMemberModel.updateOne({ _id: id }, { $set: set });
    if (!result.matchedCount) throw notFound('Team member not found');
  }

  async remove(id: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Team member not found');
    const result = await AdminMemberModel.deleteOne({ _id: id });
    if (!result.deletedCount) throw notFound('Team member not found');
  }

  /** Called after every change made through the admin API. Never fails the request. */
  async record(entry: { actor: string; method: string; route: string; targetId: string; body: unknown; statusCode: number }): Promise<void> {
    const detail: Record<string, unknown> = {};
    if (entry.body && typeof entry.body === 'object') {
      for (const key of AUDIT_FIELDS) {
        const value = (entry.body as Record<string, unknown>)[key];
        if (value === undefined) continue;
        detail[key] = typeof value === 'string' ? value.slice(0, 300) : value;
      }
    }
    await AuditModel.create({ ...entry, actor: entry.actor || 'unknown', detail }).catch(() => undefined);
  }

  async activity(filter: { actor?: string; targetId?: string }, page: number, limit: number): Promise<Page<AuditEntry>> {
    const query: Record<string, unknown> = {};
    if (filter.actor) query.actor = filter.actor.toLowerCase();
    if (filter.targetId) query.targetId = filter.targetId;
    const [rows, total] = await Promise.all([
      AuditModel.find(query).sort({ at: -1 }).skip((page - 1) * limit).limit(limit).lean<AuditEntry[]>(),
      filter.actor || filter.targetId ? AuditModel.countDocuments(query) : AuditModel.estimatedDocumentCount(),
    ]);
    return toPage(rows, total, page, limit);
  }
}
