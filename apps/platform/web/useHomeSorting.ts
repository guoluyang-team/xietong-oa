import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  moveApplication,
  ungroupedId,
  type ApplicationGroup,
} from "../../../packages/contracts/application-layout";

const motion = { duration: 260, easing: "cubic-bezier(.22, 1, .36, 1)" };
const reduced = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
type Kind = "app" | "group";
type Point = { x: number; y: number };
type Drag = {
  kind: Kind;
  id: string;
  pointerId: number;
  start: Point;
  pointer: Point;
  original: ApplicationGroup[];
  offset: Point;
  preview: HTMLElement | null;
};

/** Home-only sorting. Hit testing uses layout slots, never animated positions. */
export function useHomeSorting(
  groups: ApplicationGroup[],
  onChange: (groups: ApplicationGroup[]) => void,
  announce: (message: string) => void,
) {
  const root = useRef<HTMLDivElement>(null);
  const current = useRef(groups);
  current.current = groups;
  const callbacks = useRef({ onChange, announce });
  callbacks.current = { onChange, announce };
  const before = useRef(new Map<string, Point>());
  const motionKind = useRef<Kind>("app");
  const animations = useRef(new Set<Animation>());
  const drag = useRef<Drag | null>(null);
  const floating = useRef<HTMLElement | null>(null);
  const frame = useRef(0);
  const [active, setActive] = useState<{ kind: Kind; id: string } | null>(null);
  const elements = (kind: Kind) =>
    Array.from(
      root.current?.querySelectorAll<HTMLElement>(
        kind === "app" ? "[data-app-id]" : "[data-group-id]",
      ) ?? [],
    );
  const identity = (node: HTMLElement, kind: Kind) =>
    (kind === "app" ? node.dataset.appId : node.dataset.groupId)!;
  function capture(kind: Kind = "app") {
    motionKind.current = kind;
    before.current = new Map(
      elements(kind).map((node) => {
        const rect = node.getBoundingClientRect();
        return [
          identity(node, kind),
          { x: rect.left + scrollX, y: rect.top + scrollY },
        ];
      }),
    );
  }
  function change(next: ApplicationGroup[], kind: Kind = "app") {
    capture(kind);
    current.current = next;
    callbacks.current.onChange(next);
  }
  function moveApp(id: string, groupId: string, index: number) {
    const previous = current.current.find((group) =>
      group.applications.includes(id),
    );
    if (
      !previous ||
      (previous.id === groupId && previous.applications.indexOf(id) === index)
    )
      return;
    change(moveApplication(current.current, id, groupId, index));
  }
  function moveGroup(id: string, index: number) {
    const next = [...current.current],
      from = next.findIndex((group) => group.id === id);
    if (
      from < 0 ||
      id === ungroupedId ||
      index < 0 ||
      index >= next.length - 1 ||
      index === from
    )
      return;
    next.splice(index, 0, next.splice(from, 1)[0]);
    change(next, "group");
  }
  function animatePositions(kind: Kind, movingId?: string) {
    for (const animation of animations.current) animation.cancel();
    animations.current.clear();
    for (const node of elements(kind)) {
      const previous = before.current.get(identity(node, kind));
      if (!previous || identity(node, kind) === movingId || reduced()) continue;
      const rect = node.getBoundingClientRect(),
        x = previous.x - rect.left - scrollX,
        y = previous.y - rect.top - scrollY;
      if (Math.abs(x) + Math.abs(y) < 1) continue;
      const animation = node.animate(
        [
          { transform: `translate(${x}px,${y}px)` },
          { transform: "translate(0,0)" },
        ],
        motion,
      );
      animations.current.add(animation);
      animation.onfinish = () => animations.current.delete(animation);
    }
    before.current.clear();
  }
  useLayoutEffect(() => {
    animatePositions(
      motionKind.current,
      active?.kind === motionKind.current ? active.id : undefined,
    );
  }, [JSON.stringify(groups)]);
  function reserveGroupSpace() {
    // A 9 -> 8 card move must not pull the target group out from under the pointer.
    for (const section of elements("group"))
      section.style.minHeight = `${section.offsetHeight}px`;
  }
  function position(value: Drag) {
    value.preview!.style.translate = `${value.pointer.x - value.offset.x}px ${value.pointer.y - value.offset.y}px`;
  }
  function inside(point: Point) {
    const rect = root.current!.getBoundingClientRect();
    return (
      point.x >= rect.left &&
      point.x <= rect.right &&
      point.y >= rect.top &&
      point.y <= rect.bottom
    );
  }
  function project(value: Drag) {
    if (!inside(value.pointer)) return;
    const container = root.current!.getBoundingClientRect();
    const sections = elements("group");
    if (value.kind === "group") {
      const target = sections.find((section) => {
        const top = container.top + section.offsetTop;
        return value.pointer.y >= top && value.pointer.y <= top + 52;
      });
      if (target && target.dataset.groupId !== ungroupedId)
        moveGroup(value.id, sections.indexOf(target));
      return;
    }
    const section = sections.find((node) => {
      const top = container.top + node.offsetTop;
      return (
        value.pointer.y >= top && value.pointer.y <= top + node.offsetHeight
      );
    });
    if (!section) return;
    const groupId = section.dataset.groupId!;
    const grid = section.querySelector<HTMLElement>(".home-app-grid")!;
    const gridRect = grid.getBoundingClientRect();
    const cards = Array.from(
      grid.querySelectorAll<HTMLElement>("[data-app-id]"),
    );
    let destination = 0,
      distance = Infinity;
    cards.forEach((card, index) => {
      const x = gridRect.left + card.offsetLeft + card.offsetWidth / 2;
      const y = gridRect.top + card.offsetTop + card.offsetHeight / 2;
      const next = Math.hypot(value.pointer.x - x, value.pointer.y - y);
      if (next < distance) {
        destination = index;
        distance = next;
      }
    });
    if (
      cards.length &&
      value.pointer.x >
        gridRect.left + cards.at(-1)!.offsetLeft + cards.at(-1)!.offsetWidth &&
      value.pointer.y >= gridRect.top + cards.at(-1)!.offsetTop
    )
      destination = cards.length;
    const same = current.current
      .find((group) => group.id === groupId)!
      .applications.includes(value.id);
    moveApp(
      value.id,
      groupId,
      Math.min(destination, cards.length - (same ? 1 : 0)),
    );
  }
  function track() {
    const value = drag.current;
    if (!value?.preview) return;
    const speed =
      value.pointer.y < 88
        ? -Math.min(14, (88 - value.pointer.y) / 5)
        : value.pointer.y > innerHeight - 88
          ? Math.min(14, (value.pointer.y - innerHeight + 88) / 5)
          : 0;
    if (speed) window.scrollBy(0, speed);
    if (value.kind === "app") reserveGroupSpace();
    project(value);
    frame.current = requestAnimationFrame(track);
  }
  function finish(cancelled: boolean) {
    const value = drag.current;
    if (!value) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    if (root.current!.hasPointerCapture(value.pointerId))
      root.current!.releasePointerCapture(value.pointerId);
    if (!value.preview) return;
    if (cancelled) change(value.original, value.kind);
    else project(value);
    callbacks.current.announce(
      cancelled ? "已撤销本次拖动" : "位置已调整，保存后生效",
    );
    frame.current = requestAnimationFrame(() => {
      capture(value.kind);
      for (const section of elements("group")) section.style.minHeight = "";
      animatePositions(value.kind, value.id);
      const node = elements(value.kind).find(
        (node) => identity(node, value.kind) === value.id,
      );
      const destination =
        value.kind === "group"
          ? node?.querySelector<HTMLElement>(".home-group-heading")
          : node;
      const clean = () => {
        value.preview!.remove();
        floating.current = null;
        setActive(null);
      };
      if (!destination || reduced()) {
        clean();
        return;
      }
      const rect = destination.getBoundingClientRect();
      const x = rect.left - value.pointer.x + value.offset.x,
        y = rect.top - value.pointer.y + value.offset.y;
      const animation = value.preview!.animate(
        [
          { transform: "translate(0,0) scale(1.025)" },
          { transform: `translate(${x}px,${y}px) scale(1)` },
        ],
        { ...motion, duration: 220, fill: "forwards" },
      );
      animation.onfinish = clean;
    });
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        finish(true);
      }
    };
    const blur = () => finish(true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", blur);
      cancelAnimationFrame(frame.current);
      for (const animation of floating.current?.getAnimations() ?? [])
        animation.cancel();
      floating.current?.remove();
      for (const section of elements("group")) section.style.minHeight = "";
      for (const animation of animations.current) animation.cancel();
    };
  }, []);
  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const target = event.target as Element;
    const handle = target.closest<HTMLElement>("[data-drag-group]");
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      floating.current ||
      (!handle && target.closest("button,input,select"))
    )
      return;
    const node =
      handle?.closest<HTMLElement>("[data-group-id]") ||
      target.closest<HTMLElement>("[data-app-id]");
    if (!node) return;
    const kind = handle ? "group" : "app",
      id = identity(node, kind);
    const visual = handle
      ? node.querySelector<HTMLElement>(".home-group-heading")!
      : node;
    const rect = visual.getBoundingClientRect();
    drag.current = {
      kind,
      id,
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      pointer: { x: event.clientX, y: event.clientY },
      original: current.current,
      offset: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      preview: null,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const value = drag.current;
    if (!value || value.pointerId !== event.pointerId) return;
    value.pointer = { x: event.clientX, y: event.clientY };
    if (!value.preview) {
      if (
        Math.hypot(
          event.clientX - value.start.x,
          event.clientY - value.start.y,
        ) < 6
      )
        return;
      const node = elements(value.kind).find(
        (node) => identity(node, value.kind) === value.id,
      );
      if (!node) {
        finish(true);
        return;
      }
      if (value.kind === "app") reserveGroupSpace();
      const visual =
        value.kind === "group"
          ? node.querySelector<HTMLElement>(".home-group-heading")!
          : node;
      const rect = visual.getBoundingClientRect(),
        preview = visual.cloneNode(true) as HTMLElement;
      preview.removeAttribute("data-app-id");
      preview.removeAttribute("aria-label");
      preview.setAttribute("aria-hidden", "true");
      preview.inert = true;
      preview
        .querySelectorAll("button,.home-app-tooltip")
        .forEach((node) => node.remove());
      preview.className =
        value.kind === "group"
          ? "home-group-heading home-drag-preview home-group-preview"
          : "home-app-tile home-drag-preview";
      preview.style.width = `${rect.width}px`;
      preview.style.height = `${rect.height}px`;
      value.preview = preview;
      floating.current = preview;
      position(value);
      document.body.append(preview);
      if (!reduced())
        preview.animate(
          [{ transform: "scale(1)" }, { transform: "scale(1.025)" }],
          { ...motion, duration: 160 },
        );
      setActive({ kind: value.kind, id: value.id });
      callbacks.current.announce("正在拖动，按 Esc 撤销");
      frame.current = requestAnimationFrame(track);
    }
    position(value);
  }
  return {
    root,
    active,
    capture,
    change,
    moveApp,
    moveGroup,
    handlers: {
      onPointerDown: pointerDown,
      onPointerMove: pointerMove,
      onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (drag.current) {
          drag.current.pointer = { x: event.clientX, y: event.clientY };
          finish(!inside(drag.current.pointer));
        }
      },
      onPointerCancel: () => finish(true),
      onLostPointerCapture: () => finish(true),
    },
  };
}
