import { Types } from 'mongoose';
import { forbidden, HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { UserDto } from '../auth/auth.dto.js';
import { UserModel } from '../auth/user.model.js';
import { CompanyModel } from '../companies/company.model.js';
import type { CompanyService } from '../companies/company.service.js';
import type { NotificationService } from '../notifications/notification.service.js';
import type { BriefAccessService } from '../brief-access/brief-access.service.js';
import { ConversationModel, MessageModel, type Conversation, type Message, type SenderRole } from './message.model.js';

const PREVIEW_LENGTH = 160;
const THREAD_PAGE = 50;

export interface ConversationDto {
  id: string;
  /** Which side of the conversation the viewer is on. */
  role: SenderRole;
  company: { slug: string; name: string; logoUrl: string };
  client: { name: string };
  subject: string;
  lastMessageAt: string;
  lastPreview: string;
  lastSenderRole: SenderRole;
  unread: number;
  fromBrief: boolean;
  /** Company side only: the brief behind this conversation waits for the Verified plan, so replies are closed. */
  locked: boolean;
}

export interface MessageDto {
  id: string;
  senderRole: SenderRole;
  mine: boolean;
  body: string;
  /** A brief the company can read only on the Verified plan; `body` then holds a short note instead. */
  locked: boolean;
  createdAt: string;
}

export interface ThreadDto {
  conversation: ConversationDto;
  messages: MessageDto[];
  /** Pass as `before` to load older messages; null when there are none. */
  olderCursor: string | null;
}

/**
 * Messages between a client and a company. A client starts a conversation
 * from a company profile or by sending a brief; the company's owner replies
 * from the company dashboard.
 */
export class MessageService {
  constructor(
    private readonly companies: CompanyService,
    private readonly notify?: NotificationService,
    private readonly briefAccess?: BriefAccessService,
  ) {}

  /** Client writes to a company. Reuses their existing conversation with it. */
  async start(client: UserDto, companySlug: string, body: string): Promise<{ id: string }> {
    const company = await CompanyModel.findOne({ slug: companySlug, status: 'published' }, { _id: 1, ownerId: 1 }).lean<{
      _id: Types.ObjectId;
      ownerId?: Types.ObjectId;
    }>();
    if (!company) throw notFound('Company not found');
    if (company.ownerId?.toString() === client.id) throw new HttpError(400, 'VALIDATION_ERROR', 'You cannot message your own company');
    const conversation = await this.openConversation(new Types.ObjectId(client.id), company._id, {});
    await this.append(conversation, client, 'client', body);
    return { id: conversation._id.toString() };
  }

  /** A brief sent to one company opens (or continues) a conversation with it. */
  async startFromLead(
    clientId: Types.ObjectId,
    companyId: Types.ObjectId,
    leadId: Types.ObjectId,
    subject: string,
    text: string,
    locked = false,
  ): Promise<string> {
    const conversation = await this.openConversation(clientId, companyId, { leadId, subject });
    // The brief sends its own email to the company, so this message does not.
    await this.insert(conversation, clientId, 'client', text, false, leadId, locked ? lockedPreview(subject) : undefined);
    return conversation._id.toString();
  }

  async reply(user: UserDto, conversationId: string, body: string): Promise<MessageDto> {
    const { conversation, role } = await this.access(user, conversationId);
    if (role === 'company' && (await this.replyLocked(conversation))) {
      throw new HttpError(402, 'UPGRADE_REQUIRED', 'You have used your free project briefs. Join the Verified plan to read this brief and reply.');
    }
    return this.append(conversation, user, role, body);
  }

  async inbox(user: UserDto, as: SenderRole, page: number, limit: number): Promise<Page<ConversationDto>> {
    const filter = await this.inboxFilter(user, as);
    if (!filter) return toPage([], 0, page, limit);
    const [rows, total] = await Promise.all([
      ConversationModel.find(filter)
        .sort({ lastMessageAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Conversation[]>(),
      ConversationModel.countDocuments(filter),
    ]);
    return toPage(await this.toDtos(rows, as), total, page, limit);
  }

  /** Opens a conversation: returns its newest messages and marks them read for the viewer. */
  async thread(user: UserDto, conversationId: string, before?: string): Promise<ThreadDto> {
    const { conversation, role } = await this.access(user, conversationId);
    const filter: Record<string, unknown> = { conversationId: conversation._id };
    if (before && Types.ObjectId.isValid(before)) filter._id = { $lt: new Types.ObjectId(before) };
    const rows = await MessageModel.find(filter).sort({ _id: -1 }).limit(THREAD_PAGE + 1).lean<Message[]>();
    const hasOlder = rows.length > THREAD_PAGE;
    const page = rows.slice(0, THREAD_PAGE).reverse();

    if (!before && conversation.unread[role] > 0) {
      await ConversationModel.updateOne({ _id: conversation._id }, { $set: { [`unread.${role}`]: 0 } });
      conversation.unread[role] = 0;
    }
    const [dto] = await this.toDtos([conversation], role);
    const hidden =
      role === 'company' && this.briefAccess
        ? await this.briefAccess.lockedAmong(conversation.companyId, page.flatMap((message) => (message.leadId ? [message.leadId] : [])))
        : new Set<string>();
    return {
      conversation: dto!,
      messages: page.map((message) => {
        const locked = Boolean(message.leadId && hidden.has(message.leadId.toString()));
        return {
          id: message._id.toString(),
          senderRole: message.senderRole,
          mine: message.senderRole === role,
          body: locked ? LOCKED_BODY : message.body,
          locked,
          createdAt: message.createdAt.toISOString(),
        };
      }),
      olderCursor: hasOlder ? page[0]!._id.toString() : null,
    };
  }

  /** Unread message counts for the dashboard menu, per side. */
  async unread(user: UserDto): Promise<{ client: number; company: number }> {
    const companyId = await this.companies.getOwnedId(user.id);
    const [client, company] = await Promise.all([
      this.sumUnread({ clientId: new Types.ObjectId(user.id), 'unread.client': { $gt: 0 } }, 'client'),
      companyId ? this.sumUnread({ companyId, 'unread.company': { $gt: 0 } }, 'company') : Promise.resolve(0),
    ]);
    return { client, company };
  }

  private async sumUnread(match: Record<string, unknown>, role: SenderRole): Promise<number> {
    const [row] = await ConversationModel.aggregate<{ total: number }>([
      { $match: match },
      { $limit: 1000 },
      { $group: { _id: null, total: { $sum: `$unread.${role}` } } },
    ]);
    return row?.total ?? 0;
  }

  private async inboxFilter(user: UserDto, as: SenderRole): Promise<Record<string, unknown> | null> {
    if (as === 'client') return { clientId: new Types.ObjectId(user.id) };
    const companyId = await this.companies.getOwnedId(user.id);
    return companyId ? { companyId } : null;
  }

  private async access(user: UserDto, conversationId: string): Promise<{ conversation: Conversation; role: SenderRole }> {
    if (!Types.ObjectId.isValid(conversationId)) throw notFound('Conversation not found');
    const conversation = await ConversationModel.findById(conversationId).lean<Conversation>();
    if (!conversation) throw notFound('Conversation not found');
    if (conversation.clientId.toString() === user.id) return { conversation, role: 'client' };
    const owned = await this.companies.getOwnedId(user.id);
    if (owned && owned.equals(conversation.companyId)) return { conversation, role: 'company' };
    throw forbidden('This conversation is not yours');
  }

  private async openConversation(
    clientId: Types.ObjectId,
    companyId: Types.ObjectId,
    extra: { leadId?: Types.ObjectId; subject?: string },
  ): Promise<Conversation> {
    const set: Record<string, unknown> = {};
    if (extra.leadId) set.leadId = extra.leadId;
    if (extra.subject) set.subject = extra.subject;
    const update = {
      $setOnInsert: { clientId, companyId, lastMessageAt: new Date(), lastSenderRole: 'client' },
      ...(Object.keys(set).length ? { $set: set } : {}),
    };
    try {
      return await ConversationModel.findOneAndUpdate({ clientId, companyId }, update, { upsert: true, returnDocument: 'after' }).lean<Conversation>().orFail();
    } catch (error) {
      // Two first messages racing: the other created it, so use that one.
      if (!isDuplicateKey(error)) throw error;
      return ConversationModel.findOne({ clientId, companyId }).lean<Conversation>().orFail();
    }
  }

  /** A free company cannot answer a locked brief until it joins the Verified plan. */
  private async replyLocked(conversation: Conversation): Promise<boolean> {
    if (!this.briefAccess || !conversation.leadId) return false;
    return (await this.briefAccess.lockedAmong(conversation.companyId, [conversation.leadId])).size > 0;
  }

  private async append(conversation: Conversation, sender: UserDto, role: SenderRole, body: string): Promise<MessageDto> {
    const message = await this.insert(conversation, new Types.ObjectId(sender.id), role, body);
    return { id: message._id.toString(), senderRole: role, mine: true, body: message.body, locked: false, createdAt: message.createdAt.toISOString() };
  }

  private async insert(
    conversation: Conversation,
    senderId: Types.ObjectId,
    role: SenderRole,
    body: string,
    email = true,
    leadId?: Types.ObjectId,
    /** Inbox preview to store instead of the text, for a locked brief. */
    previewText?: string,
  ): Promise<Message> {
    const text = body.trim();
    const message = (await MessageModel.create({ conversationId: conversation._id, senderId, senderRole: role, body: text, ...(leadId ? { leadId } : {}) })).toObject<Message>();
    const other: SenderRole = role === 'client' ? 'company' : 'client';
    // Returns the conversation as it was, to see whether the other side already had unread messages.
    const before = await ConversationModel.findOneAndUpdate(
      { _id: conversation._id },
      {
        $set: { lastMessageAt: message.createdAt, lastPreview: previewText ?? preview(text), lastSenderRole: role, [`unread.${role}`]: 0 },
        $inc: { [`unread.${other}`]: 1 },
      },
      { projection: { unread: 1 } },
    ).lean<Pick<Conversation, 'unread'>>();
    // One email per quiet period, not one per message.
    if (email && (before?.unread[other] ?? 0) === 0) await this.emailRecipient(conversation, role, text).catch(() => undefined);
    return message;
  }

  private async emailRecipient(conversation: Conversation, senderRole: SenderRole, text: string): Promise<void> {
    if (!this.notify) return;
    const company = await CompanyModel.findById(conversation.companyId, { name: 1, ownerId: 1, contact: 1 }).lean<{
      name: string;
      ownerId?: Types.ObjectId;
      contact?: { email: string };
    }>();
    if (!company) return;
    const conversationId = conversation._id.toString();
    if (senderRole === 'client') {
      const [owner, client] = await Promise.all([
        this.companies.ownerContact(company),
        UserModel.findById(conversation.clientId, { firstName: 1, lastName: 1 }).lean<{ firstName: string; lastName: string }>(),
      ]);
      if (owner) this.notify.newMessage(owner, client ? `${client.firstName} ${client.lastName}` : 'A client', text, conversationId);
    } else {
      const client = await UserModel.findById(conversation.clientId, { email: 1, firstName: 1 }).lean<{ email: string; firstName: string }>();
      if (client) this.notify.newMessage(client, company.name, text, conversationId);
    }
  }

  private async toDtos(rows: Conversation[], role: SenderRole): Promise<ConversationDto[]> {
    if (!rows.length) return [];
    const [companies, clients] = await Promise.all([
      CompanyModel.find({ _id: { $in: [...new Set(rows.map((r) => r.companyId.toString()))] } }, { slug: 1, name: 1, logoUrl: 1 }).lean<
        Array<{ _id: Types.ObjectId; slug: string; name: string; logoUrl: string }>
      >(),
      UserModel.find({ _id: { $in: [...new Set(rows.map((r) => r.clientId.toString()))] } }, { firstName: 1, lastName: 1 }).lean<
        Array<{ _id: Types.ObjectId; firstName: string; lastName: string }>
      >(),
    ]);
    const companyById = new Map(companies.map((c) => [c._id.toString(), c]));
    const clientById = new Map(clients.map((c) => [c._id.toString(), c]));
    const locked = await this.lockedLeads(rows, role);
    return rows.map((row) => {
      const company = companyById.get(row.companyId.toString());
      const client = clientById.get(row.clientId.toString());
      return {
        id: row._id.toString(),
        role,
        company: { slug: company?.slug ?? '', name: company?.name ?? 'Company removed', logoUrl: company?.logoUrl ?? '' },
        client: { name: client ? `${client.firstName} ${client.lastName}` : 'Former client' },
        subject: row.subject,
        lastMessageAt: row.lastMessageAt.toISOString(),
        lastPreview: row.lastPreview,
        lastSenderRole: row.lastSenderRole,
        unread: row.unread?.[role] ?? 0,
        fromBrief: Boolean(row.leadId),
        locked: Boolean(row.leadId && locked.has(row.leadId.toString())),
      };
    });
  }

  /** Company side: which of these conversations rest on a brief the company cannot read yet. */
  private async lockedLeads(rows: Conversation[], role: SenderRole): Promise<Set<string>> {
    if (role !== 'company' || !this.briefAccess) return new Set();
    const byCompany = new Map<string, Types.ObjectId[]>();
    for (const row of rows) {
      if (!row.leadId) continue;
      const key = row.companyId.toString();
      byCompany.set(key, [...(byCompany.get(key) ?? []), row.leadId]);
    }
    const sets = await Promise.all([...byCompany].map(([companyId, ids]) => this.briefAccess!.lockedAmong(new Types.ObjectId(companyId), ids)));
    return new Set(sets.flatMap((set) => [...set]));
  }
}

/** Shown to a free company in place of a brief it has not unlocked. */
export const LOCKED_BODY =
  'You have used your free briefs, so this project brief is saved for you and locked. Join the Verified plan to read it, see the client’s contact details and reply.';

/** Inbox preview of a locked brief: only its subject, for both sides. */
function lockedPreview(subject: string): string {
  return preview(subject);
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
}

export function isSenderRole(value: string): value is SenderRole {
  return value === 'client' || value === 'company';
}
