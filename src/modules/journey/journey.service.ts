import { JOURNEY_FLOWS, JOURNEY_SOURCES, JourneyEventModel, type JourneyFlow, type JourneySource } from './journey.model.js';

const IST_OFFSET = 330 * 60_000;
const IST_ZONE = '+05:30';

export interface JourneyRecordInput {
  visitorId: string;
  source: JourneySource;
  flow: JourneyFlow;
  step: string;
  stepOrder: number;
  stepLabel: string;
  completed?: boolean;
  path?: string;
}

export interface JourneyPoint {
  bucket: string;
  value: number;
}

export interface FlowStepStat {
  step: string;
  stepOrder: number;
  stepLabel: string;
  visitors: number;
  stoppedHere: number;
  dropOffPct: number;
  isBiggestDrop: boolean;
  bySource: { invite: number; search: number; other: number };
}

export interface FlowFunnel {
  flow: JourneyFlow;
  label: string;
  totalStarted: number;
  completed: number;
  completionRate: number;
  biggestDropStep: string | null;
  steps: FlowStepStat[];
}

export interface JourneySummaryDto {
  days: number;
  grain: 'day' | 'month';
  totals: {
    visitors: number;
    invite: number;
    search: number;
    personalLink: number;
    referral: number;
    direct: number;
  };
  sources: Array<{ source: JourneySource; label: string; count: number; sharePct: number }>;
  series: {
    invite: JourneyPoint[];
    search: JourneyPoint[];
    other: JourneyPoint[];
  };
  flows: FlowFunnel[];
  topDropOffs: Array<{ flow: JourneyFlow; flowLabel: string; stepLabel: string; stoppedHere: number; dropOffPct: number; visitors: number }>;
}

const SOURCE_LABELS: Record<JourneySource, string> = {
  invite: 'From invite',
  search: 'From search',
  'personal-link': 'Personal link',
  referral: 'External referral',
  direct: 'Direct / typed URL',
};

const FLOW_LABELS: Record<JourneyFlow, string> = {
  'project-brief': 'Project brief wizard',
  'write-review': 'Write a review',
  'get-listed': 'List your company',
  'get-a-quote': 'Get a quote',
  signup: 'Account sign up',
};

function startOfIstDay(now: Date, daysBack: number): Date {
  const ist = new Date(now.getTime() + IST_OFFSET);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - daysBack) - IST_OFFSET);
}

function startOfIstMonth(now: Date, monthsBack: number): Date {
  const ist = new Date(now.getTime() + IST_OFFSET);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - monthsBack, 1) - IST_OFFSET);
}

function bucketsBetween(from: Date, to: Date, monthly: boolean): string[] {
  const buckets: string[] = [];
  const cursor = new Date(from.getTime() + IST_OFFSET);
  const end = new Date(to.getTime() + IST_OFFSET);
  while (cursor <= end && buckets.length < 400) {
    buckets.push(monthly ? cursor.toISOString().slice(0, 7) : cursor.toISOString().slice(0, 10));
    if (monthly) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return buckets;
}

export class JourneyService {
  async record(input: JourneyRecordInput): Promise<void> {
    await JourneyEventModel.updateOne(
      { visitorId: input.visitorId, flow: input.flow, step: input.step },
      {
        $setOnInsert: {
          visitorId: input.visitorId,
          source: input.source,
          flow: input.flow,
          step: input.step,
          stepOrder: input.stepOrder,
          stepLabel: input.stepLabel,
          completed: Boolean(input.completed),
          path: input.path ?? '',
        },
      },
      { upsert: true },
    );
  }

  async summary(days: number): Promise<JourneySummaryDto> {
    const now = new Date();
    const monthly = days > 90;
    const from = monthly ? startOfIstMonth(now, 11) : startOfIstDay(now, days - 1);
    const format = monthly ? '%Y-%m' : '%Y-%m-%d';
    const buckets = bucketsBetween(from, now, monthly);

    const [visitorSources, trendRows, flowStepRows] = await Promise.all([
      JourneyEventModel.aggregate<{ _id: JourneySource; count: number }>([
        { $match: { createdAt: { $gte: from } } },
        { $sort: { createdAt: 1 } },
        { $group: { _id: '$visitorId', source: { $first: '$source' } } },
        { $group: { _id: '$source', count: { $sum: 1 } } },
      ]),
      JourneyEventModel.aggregate<{ _id: { bucket: string; group: 'invite' | 'search' | 'other' }; count: number }>([
        { $match: { createdAt: { $gte: from } } },
        { $sort: { createdAt: 1 } },
        {
          $group: {
            _id: '$visitorId',
            source: { $first: '$source' },
            createdAt: { $first: '$createdAt' },
          },
        },
        {
          $group: {
            _id: {
              bucket: { $dateToString: { format, date: '$createdAt', timezone: IST_ZONE } },
              group: {
                $switch: {
                  branches: [
                    { case: { $eq: ['$source', 'invite'] }, then: 'invite' },
                    { case: { $eq: ['$source', 'search'] }, then: 'search' },
                  ],
                  default: 'other',
                },
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),
      JourneyEventModel.aggregate<{
        _id: { flow: JourneyFlow; step: string };
        stepOrder: number;
        stepLabel: string;
        completed: boolean;
        visitors: number;
        invite: number;
        search: number;
        other: number;
      }>([
        { $match: { createdAt: { $gte: from } } },
        {
          $group: {
            _id: { flow: '$flow', step: '$step' },
            stepOrder: { $min: '$stepOrder' },
            stepLabel: { $first: '$stepLabel' },
            completed: { $max: '$completed' },
            visitors: { $sum: 1 },
            invite: { $sum: { $cond: [{ $eq: ['$source', 'invite'] }, 1, 0] } },
            search: { $sum: { $cond: [{ $eq: ['$source', 'search'] }, 1, 0] } },
            other: { $sum: { $cond: [{ $in: ['$source', ['personal-link', 'referral', 'direct']] }, 1, 0] } },
          },
        },
        { $sort: { '_id.flow': 1, stepOrder: 1 } },
      ]),
    ]);

    const sourceMap = new Map<JourneySource, number>(JOURNEY_SOURCES.map((s) => [s, 0]));
    for (const row of visitorSources) sourceMap.set(row._id, row.count);
    const totalVisitors = [...sourceMap.values()].reduce((sum, v) => sum + v, 0);

    const sources = JOURNEY_SOURCES.map((source) => {
      const count = sourceMap.get(source) ?? 0;
      return {
        source,
        label: SOURCE_LABELS[source],
        count,
        sharePct: totalVisitors > 0 ? Math.round((count / totalVisitors) * 100) : 0,
      };
    }).sort((a, b) => b.count - a.count);

    const trendMap = new Map<string, number>();
    for (const row of trendRows) trendMap.set(`${row._id.group}:${row._id.bucket}`, row.count);
    const toPoints = (group: 'invite' | 'search' | 'other'): JourneyPoint[] =>
      buckets.map((bucket) => ({ bucket, value: trendMap.get(`${group}:${bucket}`) ?? 0 }));

    const flowsByKey = new Map<JourneyFlow, typeof flowStepRows>();
    for (const flow of JOURNEY_FLOWS) flowsByKey.set(flow, []);
    for (const row of flowStepRows) {
      const list = flowsByKey.get(row._id.flow);
      if (list) list.push(row);
    }

    const flows: FlowFunnel[] = [];
    const topDropOffs: JourneySummaryDto['topDropOffs'] = [];

    for (const flow of JOURNEY_FLOWS) {
      const rawSteps = (flowsByKey.get(flow) ?? []).sort((a, b) => a.stepOrder - b.stepOrder);
      if (!rawSteps.length) continue;

      const totalStarted = rawSteps[0]!.visitors;
      const completedRow = rawSteps.find((s) => s.completed);
      const completed = completedRow ? completedRow.visitors : 0;

      const computedSteps: FlowStepStat[] = rawSteps.map((row, index) => {
        const next = rawSteps[index + 1];
        const stoppedHere = next && !row.completed ? Math.max(0, row.visitors - next.visitors) : 0;
        const dropOffPct = row.visitors > 0 && next && !row.completed ? Math.round((stoppedHere / row.visitors) * 100) : 0;
        return {
          step: row._id.step,
          stepOrder: row.stepOrder,
          stepLabel: row.stepLabel,
          visitors: row.visitors,
          stoppedHere,
          dropOffPct,
          isBiggestDrop: false,
          bySource: { invite: row.invite, search: row.search, other: row.other },
        };
      });

      let biggest: FlowStepStat | null = null;
      for (const st of computedSteps) {
        if (st.stoppedHere > 0 && (!biggest || st.stoppedHere > biggest.stoppedHere)) biggest = st;
      }
      if (biggest) {
        biggest.isBiggestDrop = true;
        topDropOffs.push({
          flow,
          flowLabel: FLOW_LABELS[flow],
          stepLabel: biggest.stepLabel,
          stoppedHere: biggest.stoppedHere,
          dropOffPct: biggest.dropOffPct,
          visitors: biggest.visitors,
        });
      }

      flows.push({
        flow,
        label: FLOW_LABELS[flow],
        totalStarted,
        completed,
        completionRate: totalStarted > 0 ? Math.round((completed / totalStarted) * 100) : 0,
        biggestDropStep: biggest ? biggest.stepLabel : null,
        steps: computedSteps,
      });
    }

    topDropOffs.sort((a, b) => b.stoppedHere - a.stoppedHere);

    return {
      days,
      grain: monthly ? 'month' : 'day',
      totals: {
        visitors: totalVisitors,
        invite: sourceMap.get('invite') ?? 0,
        search: sourceMap.get('search') ?? 0,
        personalLink: sourceMap.get('personal-link') ?? 0,
        referral: sourceMap.get('referral') ?? 0,
        direct: sourceMap.get('direct') ?? 0,
      },
      sources,
      series: {
        invite: toPoints('invite'),
        search: toPoints('search'),
        other: toPoints('other'),
      },
      flows,
      topDropOffs,
    };
  }
}
