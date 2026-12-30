import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { VM, Result } from "./types";

// One timer for the instruction list, stack, memory and CFG. The comparison
// program has its own PC space and must never reuse the selected run's index.
function useTimeline(vm: VM | undefined, scene: string) {
  const [step, setStep] = useState(0),
    [play, setPlay] = useState(false),
    [speed, setSpeed] = useState(1),
    [breaks, setBreaks] = useState<number[]>([]);
  useEffect(() => {
    setStep(0);
    setPlay(false);
    setBreaks([]);
  }, [vm, scene]);
  const last = (vm?.trace.length ?? 0) - 1;
  useEffect(() => {
    if (!play || !vm) return;
    if (step >= last) {
      setPlay(false);
      return;
    }
    const id = setTimeout(() => {
      setStep(step + 1);
      if (breaks.includes(vm.trace[step + 1].pc)) setPlay(false);
    }, 260 / speed);
    return () => clearTimeout(id);
  }, [step, play, speed, breaks, vm, last]);
  return {
    step: Math.max(0, Math.min(last, step)),
    setStep,
    play,
    setPlay,
    speed,
    setSpeed,
    breaks,
    setBreaks,
  };
}
type Timeline = ReturnType<typeof useTimeline>;
type Point = { block: number; phi: number };
const Playback = createContext<{
  point?: Point;
  selectPoint: (point: Point) => void;
  main: Timeline;
  alt: Timeline;
  linked: boolean;
  debug: boolean;
  multi: boolean;
  presenting: boolean;
  heat?: VM;
  setHeat: (vm?: VM) => void;
} | null>(null);
export function PlaybackProvider({
  r,
  scene,
  panels,
  children,
}: {
  r?: Result;
  scene: string;
  panels: number[];
  children: ReactNode;
}) {
  const main = useTimeline(r?.vm, scene),
    alt = useTimeline(r?.alt?.vm, scene);
  const debug = panels.includes(6) || panels.includes(10);
  const [heat, setHeat] = useState<VM>();
  const [point, selectPoint] = useState<Point>();
  const fast = (main.play && main.speed >= 4) || (alt.play && alt.speed >= 4);
  useEffect(() => {
    if (!fast) return;
    const root = document.documentElement;
    root.setAttribute("data-fast-playback", "");
    return () => root.removeAttribute("data-fast-playback");
  }, [fast]);
  useEffect(() => {
    selectPoint(undefined);
  }, [r, scene]);
  return (
    <Playback.Provider
      value={{
        main,
        point,
        selectPoint,
        alt,
        debug,
        linked: debug && panels.includes(4),
        multi: panels.length > 1,
        presenting: scene.startsWith("show"),
        heat,
        setHeat,
      }}
    >
      {children}
    </Playback.Provider>
  );
}
export function usePlayback() {
  return useContext(Playback)!;
}
