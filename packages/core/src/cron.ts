/**
 * Minimal cron matcher: `minute hour day-of-month month day-of-week`.
 * Supports `*`, `*\/n`, `a-b`, `a-b/n` and comma separated lists.
 */
export function cronMatches(expression: string, date: Date): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;

  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];

  if (!matchField(minute, date.getMinutes())) return false;
  if (!matchField(hour, date.getHours())) return false;
  if (!matchField(month, date.getMonth() + 1)) return false;

  const domRestricted = dayOfMonth.trim() !== '*';
  const dowRestricted = dayOfWeek.trim() !== '*';
  const domMatch = matchField(dayOfMonth, date.getDate());
  const dowMatch = matchField(dayOfWeek, date.getDay());

  if (domRestricted && dowRestricted) return domMatch || dowMatch;
  if (domRestricted) return domMatch;
  if (dowRestricted) return dowMatch;
  return true;
}

function matchField(field: string, value: number): boolean {
  for (const part of field.split(',')) {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw ? Number(stepRaw) : 1;
    if (!Number.isFinite(step) || step <= 0) continue;

    if (range === '*' || range === '') {
      if (value % step === 0) return true;
      continue;
    }

    if (range.includes('-')) {
      const [fromRaw, toRaw] = range.split('-');
      const from = Number(fromRaw);
      const to = Number(toRaw);
      if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
      if (value >= from && value <= to && (value - from) % step === 0) return true;
      continue;
    }

    const exact = Number(range);
    if (Number.isFinite(exact) && exact === value) return true;
  }
  return false;
}

/** Validates a cron expression by checking it against a reference date. */
export function isValidCron(expression: string): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((field) => {
    if (!field) return false;
    return field.split(',').every((part) => {
      const [range, stepRaw] = part.split('/');
      if (stepRaw !== undefined && (!Number.isFinite(Number(stepRaw)) || Number(stepRaw) <= 0)) {
        return false;
      }
      if (range === '*' || range === '') return true;
      if (range.includes('-')) {
        const [from, to] = range.split('-');
        return Number.isFinite(Number(from)) && Number.isFinite(Number(to));
      }
      return Number.isFinite(Number(range));
    });
  });
}
