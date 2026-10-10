const DAY = 86400000;

export function calendarDay(value: string | null | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(value + "T00:00:00Z");
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString().slice(0, 10) !== value
  )
    return null;
  return Math.floor(timestamp / DAY);
}

export function dayDate(day: number) {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

export interface DatedItem {
  id: string;
  start_date: string;
  due_date: string;
}

export function taskInterval(task: DatedItem) {
  const start = calendarDay(task.start_date),
    end = calendarDay(task.due_date);
  if (start === null || end === null || end < start)
    throw new Error("任务必须包含有效的开始日期和截止日期");
  return { start, end };
}

export function timelineRange(items: DatedItem[], fallback: string) {
  const days = items
    .flatMap((item) => [
      calendarDay(item.start_date),
      calendarDay(item.due_date),
    ])
    .filter((day): day is number => day !== null);
  const anchor = calendarDay(fallback) ?? 0;
  const first = days.length ? Math.min(...days) : anchor;
  const last = days.length ? Math.max(...days) : anchor + 27;
  // Whole calendar weeks provide room around boundary dates without assuming task dates.
  const start = first - ((new Date(first * DAY).getUTCDay() + 6) % 7) - 7;
  const end = last + (6 - ((new Date(last * DAY).getUTCDay() + 6) % 7)) + 7;
  return { start, end, days: end - start + 1 };
}

export function orderTimelineTasks<T extends DatedItem>(tasks: T[]) {
  return tasks
    .map((task) => ({ task, interval: taskInterval(task) }))
    .sort(
      (a, b) =>
        a.interval.start - b.interval.start ||
        a.interval.end - b.interval.end ||
        a.task.id.localeCompare(b.task.id),
    );
}

export function calendarMonths(start: number, end: number) {
  const months: { start: number; end: number; label: string }[] = [];
  let position = start;
  while (position <= end) {
    const date = new Date(position * DAY);
    const year = date.getUTCFullYear(),
      month = date.getUTCMonth();
    const next = new Date(position * DAY);
    next.setUTCDate(1);
    // Very long plans use year headings to avoid rendering thousands of month cells.
    if (end - start > 3650)
      next.setUTCFullYear(
        year + Math.max(1, Math.ceil((end - start) / (365 * 120))),
        0,
        1,
      );
    else next.setUTCMonth(month + 1);
    const stop = Math.min(end, Math.floor(next.getTime() / DAY) - 1);
    months.push({
      start: position,
      end: stop,
      label: end - start > 3650 ? `${year}年` : `${year}年${month + 1}月`,
    });
    position = stop + 1;
  }
  return months;
}

export function timelineTicks(
  start: number,
  end: number,
  pixelsPerDay: number,
) {
  const preferred =
    pixelsPerDay >= 26
      ? 1
      : 7 * Math.max(1, Math.ceil(65 / (7 * pixelsPerDay)));
  const step = Math.max(
    preferred,
    end - start > 400 ? 7 * Math.ceil((end - start + 1) / (7 * 400)) : 1,
  );
  const ticks: {
    start: number;
    end: number;
    label: string;
    weekend: boolean;
  }[] = [];
  for (let day = start; day <= end; day += step) {
    const date = new Date(day * DAY);
    ticks.push({
      start: day,
      end: Math.min(end, day + step - 1),
      label:
        step === 1
          ? String(date.getUTCDate())
          : `${date.getUTCMonth() + 1}/${date.getUTCDate()}`,
      weekend: step === 1 && [0, 6].includes(date.getUTCDay()),
    });
  }
  return ticks;
}
