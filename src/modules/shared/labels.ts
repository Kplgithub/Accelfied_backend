/** Human labels for stored values, used in emails. Amounts are in USD. */
const BUDGETS: Record<string, string> = {
  '<10000': 'Under $10,000',
  '10000-49999': '$10,000 to $49,999',
  '50000-199999': '$50,000 to $199,999',
  '200000-999999': '$200,000 to $999,999',
  '1000000+': '$1,000,000 or more',
};

const TIMELINES: Record<string, string> = {
  asap: 'As soon as possible',
  '1-3-months': 'Within 1 to 3 months',
  '3-6-months': 'In 3 to 6 months',
  '6-months-plus': 'In more than 6 months',
  flexible: 'Flexible',
};

export const budgetLabel = (value: string) => BUDGETS[value] ?? value;
export const timelineLabel = (value: string) => TIMELINES[value] ?? value;
