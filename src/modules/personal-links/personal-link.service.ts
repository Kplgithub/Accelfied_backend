import { isDuplicateKey } from '../../lib/errors.js';
import { escapeRegex, slugify, toPage, type Page } from '../../lib/request.js';
import { PersonalLinkModel, type PersonalLink } from './personal-link.model.js';

/** What a `ref` may look like: the slug of a company name, maybe with -2, -3 on the end. */
export const PERSONAL_LINK_REF = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_REF = 60;

export interface PersonalLinkDto {
  id: string;
  ref: string;
  companyName: string;
  note: string;
  createdBy: string;
  clickCount: number;
  firstClickedAt: string | null;
  lastClickedAt: string | null;
  createdAt: string;
}

/**
 * Makes a link for one company. Its `ref` is the company name as a slug
 * ("Brightcode Labs" -> brightcode-labs); a second link for the same name gets -2, -3 and so on.
 */
export async function createPersonalLink(input: { companyName: string; note: string; actor: string }): Promise<PersonalLinkDto> {
  const base = slugify(input.companyName).slice(0, MAX_REF).replace(/-+$/, '') || 'company';
  const taken = new Set(
    (await PersonalLinkModel.find({ ref: new RegExp(`^${escapeRegex(base)}(?:-\\d+)?$`) }, { ref: 1 }).lean<Array<{ ref: string }>>()).map((row) => row.ref),
  );
  let n = 1;
  for (let attempt = 0; ; attempt += 1) {
    while (taken.has(n === 1 ? base : `${base}-${n}`)) n += 1;
    const ref = n === 1 ? base : `${base}-${n}`;
    try {
      const doc = await PersonalLinkModel.create({ ref, companyName: input.companyName, note: input.note, createdBy: input.actor });
      return toDto(doc.toObject() as PersonalLink);
    } catch (error) {
      // Another admin took the same name a moment ago: use the next number.
      if (!isDuplicateKey(error) || attempt >= 4) throw error;
      taken.add(ref);
    }
  }
}

export async function listPersonalLinks(
  filter: { q?: string; clicked?: boolean },
  page: number,
  limit: number,
): Promise<Page<PersonalLinkDto> & { all: number; clicked: number }> {
  const query: Record<string, unknown> = {};
  if (filter.clicked !== undefined) query.firstClickedAt = filter.clicked ? { $type: 'date' } : { $not: { $type: 'date' } };
  if (filter.q) {
    const pattern = new RegExp(escapeRegex(filter.q), 'i');
    query.$or = [{ companyName: pattern }, { note: pattern }, { ref: pattern }];
  }
  const [rows, total, all, clicked] = await Promise.all([
    PersonalLinkModel.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean<PersonalLink[]>(),
    Object.keys(query).length ? PersonalLinkModel.countDocuments(query) : PersonalLinkModel.estimatedDocumentCount(),
    PersonalLinkModel.estimatedDocumentCount(),
    PersonalLinkModel.countDocuments({ firstClickedAt: { $type: 'date' } }),
  ]);
  return { ...toPage(rows.map(toDto), total, page, limit), all, clicked };
}

export async function deletePersonalLink(id: string): Promise<boolean> {
  const result = await PersonalLinkModel.deleteOne({ _id: id });
  return result.deletedCount > 0;
}

/** Someone opened www.accelfied.com/join?ref=<ref> in a browser. Unknown refs are ignored. */
export async function recordPersonalLinkClick(ref: string, now = new Date()): Promise<void> {
  if (!PERSONAL_LINK_REF.test(ref)) return;
  await PersonalLinkModel.updateOne({ ref }, { $inc: { clickCount: 1 }, $min: { firstClickedAt: now }, $max: { lastClickedAt: now } });
}

function toDto(link: PersonalLink): PersonalLinkDto {
  return {
    id: link._id.toString(),
    ref: link.ref,
    companyName: link.companyName,
    note: link.note,
    createdBy: link.createdBy,
    clickCount: link.clickCount ?? 0,
    firstClickedAt: link.firstClickedAt?.toISOString() ?? null,
    lastClickedAt: link.lastClickedAt?.toISOString() ?? null,
    createdAt: link.createdAt.toISOString(),
  };
}
