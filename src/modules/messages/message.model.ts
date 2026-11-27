import { Schema, model, type Types } from 'mongoose';

export const SENDER_ROLES = ['client', 'company'] as const;
export type SenderRole = (typeof SENDER_ROLES)[number];

/**
 * One conversation per client and company. The company side is the listing,
 * not a person, so it follows the listing when ownership moves after a claim.
 */
const conversationSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    /** The brief that started it, when it began as a quote request. */
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead' },
    subject: { type: String, default: '' },
    lastMessageAt: { type: Date, required: true },
    lastPreview: { type: String, default: '' },
    lastSenderRole: { type: String, enum: SENDER_ROLES, required: true },
    /** Messages each side has not opened yet. */
    unread: {
      client: { type: Number, default: 0 },
      company: { type: Number, default: 0 },
    },
  },
  { timestamps: true },
);
conversationSchema.index({ clientId: 1, companyId: 1 }, { unique: true });
// Inboxes, newest first.
conversationSchema.index({ clientId: 1, lastMessageAt: -1, _id: -1 });
conversationSchema.index({ companyId: 1, lastMessageAt: -1, _id: -1 });

export interface Conversation {
  _id: Types.ObjectId;
  clientId: Types.ObjectId;
  companyId: Types.ObjectId;
  leadId?: Types.ObjectId | null;
  subject: string;
  lastMessageAt: Date;
  lastPreview: string;
  lastSenderRole: SenderRole;
  unread: { client: number; company: number };
  createdAt: Date;
  updatedAt: Date;
}
export const ConversationModel = model('Conversation', conversationSchema);

const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: { type: String, enum: SENDER_ROLES, required: true },
    body: { type: String, required: true },
    /** The brief this message carries, so a locked brief can be hidden from a free company. */
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
// A thread reads newest first and pages back by _id.
messageSchema.index({ conversationId: 1, _id: -1 });

export interface Message {
  _id: Types.ObjectId;
  conversationId: Types.ObjectId;
  senderId: Types.ObjectId;
  senderRole: SenderRole;
  body: string;
  leadId?: Types.ObjectId | null;
  createdAt: Date;
}
export const MessageModel = model('Message', messageSchema);
