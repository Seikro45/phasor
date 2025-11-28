// src/tool.tsx
import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/* ============================== Types ============================== */
export type DragPos = { x: number; y: number };

export type WorkbenchProps = {
  /** Flow = draggable windows; Lock = static layout (children render as-is) */
  flow: boolean;
  /** Snap size in px; 0 disables snap */
  snap?: number;
  /** Optional className for the workbench container */
  className?: string;
  /** Show subtle background grid in Flow mode */
  showGrid?: boolean;
  /** Children are typically <Panel/>s (but can be anything) */
  children: React.ReactNode;
};

export type PanelProps = {
  id: string; // unique id (persistence & z-index)
  title: string; // title bar
  initial?: DragPos; // default pos when nothing saved
  /** Controlled position (optional). If omitted, panel manages its own pos. */
  pos?: DragPos;
  /** Called when position changes (drag or reset). */
  onPosChange?: (p: DragPos) => void;
  /** Min width in px (Flow mode) */
  minWidth?: number;
  /** Optional fixed width (Flow mode). Omit for intrinsic width. */
  width?: number;
  /** Snap override for this panel; falls back to Workbench snap */
  snap?: number;
  /** Extra className for the outer panel div */
  className?: string;
  children: React.ReactNode;
};

/* ============================== Z-Stack Context ============================== */
type ZCtx = {
  zTop: number;
  bringToFront: (id: string) => number; // returns new zIndex to use
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  flow: boolean;
  snap: number;
};

const ZContext = React.createContext<ZCtx | null>(null);
function useZContext(): ZCtx {
  const ctx = useContext(ZContext);
  if (!ctx) throw new Error("Panel must be used inside <Workbench>.");
  return ctx;
}

/* ============================== Utilities ============================== */
function useDebouncedStorage(key: string) {
  const timer = useRef<number | null>(null);
  const save = useCallback(
    (data: any) => {
      window.clearTimeout(timer.current ?? undefined);
      timer.current = window.setTimeout(() => {
        try {
          localStorage.setItem(key, JSON.stringify(data));
        } catch {}
      }, 150) as unknown as number;
    },
    [key]
  );

  const load = useCallback((): DragPos | null => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (typeof obj?.x === "number" && typeof obj?.y === "number") return obj;
    } catch {}
    return null;
  }, [key]);

  return { save, load };
}

function throttle<T extends (...args: any[]) => void>(fn: T, ms = 16) {
  let last = 0;
  let pend: any[] | null = null;
  return (...args: Parameters<T>) => {
    const now = performance.now();
    if (now - last >= ms) {
      last = now;
      fn(...args);
    } else {
      pend = args;
      window.setTimeout(() => {
        if (pend) {
          last = performance.now();
          fn(...pend);
          pend = null;
        }
      }, ms);
    }
  };
}

function clampToParent(
  cur: DragPos,
  parent?: DOMRect,
  self?: DOMRect,
  minWidth = 260
) {
  if (!parent || !self) return cur;
  const maxX = parent.width - Math.max(minWidth, self.width) + 20;
  const maxY = parent.height - 40;
  return {
    x: Math.max(-10, Math.min(cur.x, maxX)),
    y: Math.max(-10, Math.min(cur.y, maxY)),
  };
}

function snapTo({ x, y }: DragPos, snap: number) {
  if (snap <= 0) return { x, y };
  return { x: Math.round(x / snap) * snap, y: Math.round(y / snap) * snap };
}

/* ============================== Workbench ============================== */
export function Workbench({
  flow,
  snap = 12,
  className,
  showGrid = true,
  children,
}: WorkbenchProps) {
  const [zTop, setZTop] = useState(10);
  const [activeId, setActiveId] = useState<string | null>(null);

  const ctx = useMemo<ZCtx>(
    () => ({
      zTop,
      bringToFront: (id: string) => {
        const next = zTop + 1;
        setZTop(next);
        setActiveId(id);
        return next;
      },
      activeId,
      setActiveId,
      flow,
      snap,
    }),
    [zTop, activeId, flow, snap]
  );

  return (
    <ZContext.Provider value={ctx}>
      <div
        className={
          flow
            ? `relative w-full min-h-[calc(100vh-6rem)] rounded-xl border border-dashed border-gray-300 ${
                className ?? ""
              }`
            : `${className ?? ""}`
        }
        style={
          flow && showGrid
            ? {
                backgroundImage:
                  "radial-gradient(circle, rgba(148,163,184,0.25) 1px, transparent 0)",
                backgroundSize: "16px 16px",
                backgroundPosition: "0 0",
              }
            : undefined
        }
      >
        {children}
      </div>
    </ZContext.Provider>
  );
}

/* ============================== Panel ============================== */
export function Panel({
  id,
  title,
  initial = { x: 0, y: 0 },
  pos: controlledPos,
  onPosChange,
  minWidth = 280,
  width,
  className,
  children,
  snap, // per-panel override
}: PanelProps) {
  const {
    flow,
    bringToFront,
    activeId,
    setActiveId,
    snap: wbSnap,
  } = useZContext();
  const snapPx = typeof snap === "number" ? snap : wbSnap;

  const [pos, setPos] = useState<DragPos>(initial);
  const [z, setZ] = useState<number>(1);

  const { load, save } = useDebouncedStorage(`phasor.panel.${id}`);
  useEffect(() => {
    if (!flow) return;
    const loaded = load();
    if (loaded) setPos(loaded);
  }, [flow, load]);

  useEffect(() => {
    if (controlledPos) setPos(controlledPos);
  }, [controlledPos]);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);

  const commit = useCallback(
    (next: DragPos) => {
      setPos(next);
      save(next);
      onPosChange?.(next);
    },
    [onPosChange, save]
  );

  const doMove = useCallback(
    (dx: number, dy: number) => {
      setPos((cur) => {
        const parent = wrapRef.current?.parentElement?.getBoundingClientRect();
        const self = wrapRef.current?.getBoundingClientRect();
        const raw = { x: cur.x + dx, y: cur.y + dy };
        const snapped = snapTo(raw, snapPx);
        const clamped = clampToParent(snapped, parent, self, minWidth);
        save(clamped);
        onPosChange?.(clamped);
        return clamped;
      });
    },
    [minWidth, onPosChange, save, snapPx]
  );

  const throttledMove = useMemo(() => throttle(doMove, 16), [doMove]);

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!flow) return;
    dragging.current = true;
    last.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const nextZ = bringToFront(id);
    setZ(nextZ);
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!flow || !dragging.current || !last.current) return;
    const dx = e.clientX - last.current.x;
    const dy = e.clientY - last.current.y;
    last.current = { x: e.clientX, y: e.clientY };
    throttledMove(dx, dy);
  };

  const onUp = () => {
    dragging.current = false;
    last.current = null;
    setActiveId(null);
  };

  const onDoubleClick = () => commit({ x: 0, y: 0 });

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!flow) return;
    const step = e.shiftKey ? Math.max(1, snapPx) : 1;
    if (e.key === "ArrowLeft") {
      commit({ x: pos.x - step, y: pos.y });
      e.preventDefault();
    }
    if (e.key === "ArrowRight") {
      commit({ x: pos.x + step, y: pos.y });
      e.preventDefault();
    }
    if (e.key === "ArrowUp") {
      commit({ x: pos.x, y: pos.y - step });
      e.preventDefault();
    }
    if (e.key === "ArrowDown") {
      commit({ x: pos.x, y: pos.y + step });
      e.preventDefault();
    }
  };

  if (!flow) {
    return (
      <div
        className={`rounded-2xl border border-gray-200 bg-white shadow-sm ${
          className ?? ""
        }`}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      className={`absolute rounded-2xl border border-gray-200 bg-white shadow-sm ${
        className ?? ""
      }`}
      style={{
        left: pos.x,
        top: pos.y,
        minWidth,
        width,
        zIndex: id === activeId ? z : 1,
      }}
      aria-label={`panel-${id}`}
    >
      <div
        role="button"
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        className="cursor-move select-none px-3 py-2 text-xs font-medium bg-gray-50 border-b border-gray-200 rounded-t-2xl flex items-center justify-between focus:outline-none focus:ring-2 focus:ring-sky-400"
        aria-label={`drag-handle-${id}`}
      >
        <span>{title}</span>
        <span className="text-[10px] text-gray-500">
          drag • dbl-click reset • arrows to nudge
        </span>
      </div>
      <div>{children}</div>
    </div>
  );
}

/* ============================== Align Helpers ============================== */
export type AlignAPI = {
  alignLeft: (panels: Array<readonly [string, (p: DragPos) => void]>) => void;
  alignTop: (panels: Array<readonly [string, (p: DragPos) => void]>) => void;
  distributeTwoCols: (
    left: Array<readonly [string, (p: DragPos) => void]>,
    right: Array<readonly [string, (p: DragPos) => void]>,
    opts?: { dx?: number; dy?: number }
  ) => void;
};

export function useAlign(): AlignAPI {
  const alignLeft = (
    panels: Array<readonly [string, (p: DragPos) => void]>
  ) => {
    panels.forEach(([_, set]) => set({ x: 0, y: 0 }));
  };
  const alignTop = (panels: Array<readonly [string, (p: DragPos) => void]>) => {
    panels.forEach(([_, set]) => set({ x: 0, y: 0 }));
  };
  const distributeTwoCols = (
    left: Array<readonly [string, (p: DragPos) => void]>,
    right: Array<readonly [string, (p: DragPos) => void]>,
    opts?: { dx?: number; dy?: number }
  ) => {
    const dx = opts?.dx ?? 920;
    const dy = opts?.dy ?? 560 + 40;
    left.forEach(([_, set], i) => set({ x: 0, y: i * dy }));
    right.forEach(([_, set], i) => set({ x: dx, y: i * dy }));
  };
  return { alignLeft, alignTop, distributeTwoCols };
}

/* ============================== Blob URL helper ============================== */
export function useBlobUrl(
  factory: () => Blob | null,
  deps: React.DependencyList
) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const blob = useMemo(factory, deps);
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );
  return url;
}

/* ===== Compatibility alias (so your old import keeps working) ===== */
export const DraggablePanel = Panel;