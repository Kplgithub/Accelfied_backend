import { Schema, model, type Types } from 'mongoose';

export const REMINDER_STATUSES = ['active', 'paid', 'done', 'stopped', 'unsubscribed'] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

/**
 * A company that opened the Verified plan checkout but did not pay. One row per company:
 * it is emailed every 3 to 4 days until it pays, asks us to stop, or the reminders run out.
 */
const checkoutReminderSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: REMINDER_STATUSES, default: 'active' },
    startedAt: { type: Date, required: true },
    sendCount: { type: Number, default: 0 },
    /** When the next email is due; unset once reminders stop. Also leased while a worker sends it. */
    nextSendAt: { type: Date },
    lastSentAt: { type: Date },
    /** The "stop these emails" link. */
    token: { type: String, required: true, unique: true },
  },
  { timestamps: true },
);
// The sender reads only rows that are due.
checkoutReminderSchema.index({ nextSendAt: 1 }, { partialFilterExpression: { status: 'active' } });

export interface CheckoutReminder {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  userId: Types.ObjectId;
  status: ReminderStatus;
  startedAt: Date;
  sendCount: number;
  nextSendAt?: Date | null;
  lastSentAt?: Date | null;
  token: string;
}
export const CheckoutReminderModel = model('CheckoutReminder', checkoutReminderSchema);
