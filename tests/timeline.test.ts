import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarDay,
  dayDate,
  taskInterval,
  timelineRange,
  calendarMonths,
  timelineTicks,
  orderTimelineTasks,
} from "../shared/timeline.ts";

const item = (id: string, start: string, end: string) => ({
  id,
  start_date: start,
  due_date: end,
});
test("calendar dates are timezone-independent and reject normalized invalid dates", () => {
  for (const date of [
    "2024-02-29",
    "2026-12-31",
    "2027-01-01",
    "1970-01-01",
    "1969-12-31",
    "2026-03-08",
    "2026-11-01",
  ])
    assert.equal(dayDate(calendarDay(date)!), date);
  for (const date of [
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-1-02",
    "bad",
    null,
  ])
    assert.equal(calendarDay(date), null);
  assert.equal(calendarDay("2027-01-01")! - calendarDay("2026-12-31")!, 1);
  assert.ok(taskInterval(item("epoch", "1970-01-01", "1970-01-01")));
});
test("incomplete and reversed plans are rejected; same-day plans occupy one day", () => {
  for (const task of [
    item("no-start", "", "2026-10-03"),
    item("no-end", "2026-10-03", ""),
    item("reverse", "2026-10-04", "2026-10-03"),
  ])
    assert.throws(() => orderTimelineTasks([task]), /有效/);
  const interval = taskInterval(item("same-day", "2026-10-03", "2026-10-03"));
  assert.equal(interval.end - interval.start + 1, 1);
});
test("each task gets a stable row regardless of overlap", () => {
  for (let round = 0; round < 8; round++) {
    const base = calendarDay("2026-09-20")!;
    const tasks = Array.from({ length: 80 }, (_, n) => ({
      ...item(
        String(n),
        dayDate(base + ((n * 7 + round) % 36)),
        dayDate(base + ((n * 7 + round) % 36) + (n % 17)),
      ),
    }));
    const original = tasks.map((t) => t.id);
    const rows = orderTimelineTasks(tasks);
    assert.equal(rows.length, 80);
    assert.equal(new Set(rows.map((r) => r.task.id)).size, 80);
    assert.deepEqual(
      tasks.map((t) => t.id),
      original,
    );
    assert.deepEqual(orderTimelineTasks([...tasks].reverse()), rows);
    rows.forEach((row, i) => {
      if (i && row.interval) {
        assert.ok(rows[i - 1].interval);
        assert.ok(rows[i - 1].interval!.start <= row.interval.start);
      }
    });
    const filtered = orderTimelineTasks(
      tasks.filter((t) => Number(t.id) % 3 === 0),
    );
    assert.deepEqual(
      filtered.map((r) => r.task.id),
      rows.filter((r) => Number(r.task.id) % 3 === 0).map((r) => r.task.id),
    );
  }
});
test("project range includes out-of-plan dates and year boundaries without losing epoch zero", () => {
  const range = timelineRange(
    [
      item("project", "2026-10-01", "2026-10-31"),
      item("early", "2026-09-01", "2026-09-04"),
      item("later", "2027-01-02", "2027-01-10"),
    ],
    "2026-10-03",
  );
  assert.ok(range.start < calendarDay("2026-09-01")!);
  assert.ok(range.end > calendarDay("2027-01-10")!);
  assert.equal(new Date(dayDate(range.start) + "T00:00:00Z").getUTCDay(), 1);
  assert.equal(new Date(dayDate(range.end) + "T00:00:00Z").getUTCDay(), 0);
  assert.ok(
    timelineRange([item("epoch", "1970-01-01", "1970-01-01")], "2026-10-03")
      .end < 30,
  );
  assert.ok(timelineRange([], "2026-10-03").days >= 28);
});
test("month headers and tick ranges cover leap years and year boundaries exactly", () => {
  for (const [first, last] of [
    ["2024-02-25", "2024-03-04"],
    ["2026-12-28", "2027-01-12"],
    ["2026-01-01", "2029-12-31"],
  ]) {
    const start = calendarDay(first)!,
      end = calendarDay(last)!;
    for (const segments of [
      calendarMonths(start, end),
      ...[0.7, 8, 12, 32].map((zoom) => timelineTicks(start, end, zoom)),
    ]) {
      assert.equal(segments[0].start, start);
      assert.equal(segments.at(-1)!.end, end);
      assert.equal(
        segments.reduce((sum, s) => sum + s.end - s.start + 1, 0),
        end - start + 1,
      );
      segments.forEach((s, i) => {
        assert.ok(s.end >= s.start);
        if (i) assert.equal(s.start, segments[i - 1].end + 1);
      });
    }
  }
  const months = calendarMonths(
    calendarDay("2024-02-01")!,
    calendarDay("2024-03-31")!,
  );
  assert.equal(months[0].end - months[0].start + 1, 29);
  assert.equal(months[1].end - months[1].start + 1, 31);
});
test("long plans keep the number of calendar segments bounded", () => {
  const start = calendarDay("1900-01-01")!,
    end = calendarDay("2200-12-31")!;
  assert.ok(calendarMonths(start, end).length <= 121);
  for (const zoom of [0.001, 12, 32])
    assert.ok(timelineTicks(start, end, zoom).length <= 401);
});
