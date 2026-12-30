import { useEffect, useLayoutEffect, useRef, useState } from "react";
type Point = { x: number; y: number };

// Trim each segment by at most half its length, so adjoining corners and
// arrowheads remain separate even in compact, densely packed diagrams.
export function roundPath(points: Point[]) {
  const start = points[0],
    end = points[points.length - 1];
  let path = "M" + start.x + " " + start.y;
  for (let i = 1; i < points.length - 1; i++) {
    const q = points[i],
      a = points[i - 1],
      b = points[i + 1];
    const d1 = Math.hypot(q.x - a.x, q.y - a.y) || 1,
      d2 = Math.hypot(q.x - b.x, q.y - b.y) || 1;
    const r = Math.min(15, d1 / 2, d2 / 2);
    path +=
      " L" +
      (q.x + ((a.x - q.x) * r) / d1) +
      " " +
      (q.y + ((a.y - q.y) * r) / d1) +
      " Q" +
      q.x +
      " " +
      q.y +
      " " +
      (q.x + ((b.x - q.x) * r) / d2) +
      " " +
      (q.y + ((b.y - q.y) * r) / d2);
  }
  return path + " L" + end.x + " " + end.y;
}

type Camera = { zoom: number; pan: [number, number] };
const home: Camera = { zoom: 1, pan: [0, 0] };
function scaleAround(
  view: Camera,
  factor: number,
  x: number,
  y: number,
): Camera {
  const zoom = Math.min(12, Math.max(0.4, view.zoom * factor));
  const ratio = zoom / view.zoom;
  // Keep the graph coordinate under the pointer fixed while zooming.
  return {
    zoom,
    pan: [x + (view.pan[0] - x) * ratio, y + (view.pan[1] - y) * ratio],
  };
}
// Keys belong to a single compilation. A fresh program cannot inherit the
// previous program's transform, and old diagrams remain garbage-collectible.
const cameras = new WeakMap<object, Camera>();
export function useCanvas(key?: object) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([800, 500]);
  const [camera, setView] = useState(() => (key && cameras.get(key)) || home);
  const { zoom, pan } = camera;
  useLayoutEffect(() => {
    if (key) cameras.set(key, camera);
  }, [key, camera]);
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () =>
      setSize((prev) => {
        const { clientWidth: w, clientHeight: h } = el;
        return !w || !h || (w === prev[0] && h === prev[1]) ? prev : [w, h];
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current!;
    let drag: { id: number; x: number; y: number } | undefined;
    let frame = 0,
      dx = 0,
      dy = 0;
    function flush() {
      frame = 0;
      const x = dx,
        y = dy;
      dx = dy = 0;
      if (x || y) setView((v) => ({ ...v, pan: [v.pan[0] + x, v.pan[1] + y] }));
    }
    function wheel(e: WheelEvent) {
      if (
        e.ctrlKey ||
        e.metaKey ||
        !e.deltaY ||
        (e.target as Element).closest(".zoom")
      )
        return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const amount = Math.max(
        -150,
        Math.min(
          150,
          e.deltaY *
            (e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? r.height : 1),
        ),
      );
      setView((v) =>
        scaleAround(
          v,
          Math.exp(-amount * 0.0014),
          e.clientX - r.left - r.width / 2,
          e.clientY - r.top - r.height / 2,
        ),
      );
    }
    function down(e: PointerEvent) {
      if (
        e.button !== 0 ||
        !e.isPrimary ||
        (e.target as Element).closest("button,.zoom")
      )
        return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      if (!drag || drag.id !== e.pointerId) return;
      dx += e.clientX - drag.x;
      dy += e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!frame) frame = requestAnimationFrame(flush);
    }
    function release(e: PointerEvent) {
      if (e.pointerId === drag?.id) drag = undefined;
    }
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", release);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", release);
    };
  }, []);
  return {
    ref,
    size,
    pan,
    zoom,
    fit: () => setView(home),
    adjust: (factor: number) => setView((v) => scaleAround(v, factor, 0, 0)),
  };
}
