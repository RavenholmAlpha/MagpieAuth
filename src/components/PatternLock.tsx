import { useState, useRef, useEffect, useCallback } from "react";

interface PatternLockProps {
  onComplete: (pattern: number[]) => void;
  error?: string | null;
  size?: number;
  gridSize?: number;
  disabled?: boolean;
  resetKey?: number | string;
}

interface Point {
  x: number;
  y: number;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

/**
 * Compute all collinear intermediate dot indices between `fromIndex` and `toIndex`
 * on a gridSize x gridSize grid (e.g. 0->3 yields [1, 2], 0->15 yields [5, 10]).
 * Exact integer math ensures 100% consistency with the Chrome extension.
 */
function getIntermediateIndices(fromIndex: number, toIndex: number, gridSize: number): number[] {
  const c1 = fromIndex % gridSize;
  const r1 = Math.floor(fromIndex / gridSize);
  const c2 = toIndex % gridSize;
  const r2 = Math.floor(toIndex / gridSize);

  const dc = c2 - c1;
  const dr = r2 - r1;
  const steps = gcd(dc, dr);
  if (steps <= 1) return [];

  const stepC = dc / steps;
  const stepR = dr / steps;
  const intermediates: number[] = [];
  for (let s = 1; s < steps; s++) {
    const col = c1 + stepC * s;
    const row = r1 + stepR * s;
    intermediates.push(row * gridSize + col);
  }
  return intermediates;
}

export function PatternLock({
  onComplete,
  error,
  size = 280,
  gridSize = 4,
  disabled = false,
  resetKey,
}: PatternLockProps) {
  const [path, setPath] = useState<number[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [currentPos, setCurrentPos] = useState<Point | null>(null);
  const [points, setPoints] = useState<Point[]>([]);

  const containerRef = useRef<HTMLDivElement>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathRef = useRef<number[]>([]);
  const isDrawingRef = useRef(false);

  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  useEffect(() => {
    isDrawingRef.current = isDrawing;
  }, [isDrawing]);

  const clearPendingReset = () => {
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  };

  // Immediately clear drawn trail whenever parent bumps resetKey (e.g. step transition)
  useEffect(() => {
    clearPendingReset();
    setPath([]);
    pathRef.current = [];
    setIsDrawing(false);
    isDrawingRef.current = false;
    setCurrentPos(null);
  }, [resetKey]);

  // Auto-clear trail shortly after error state
  useEffect(() => {
    if (error && !isDrawingRef.current && pathRef.current.length > 0) {
      clearPendingReset();
      clearTimerRef.current = setTimeout(() => {
        setPath([]);
        pathRef.current = [];
      }, 650);
    }
    return () => clearPendingReset();
  }, [error]);

  const numPoints = gridSize * gridSize;
  const padding = size * 0.15;
  const usableSize = size - padding * 2;
  const step = usableSize / (gridSize - 1);

  useEffect(() => {
    const newPoints: Point[] = [];
    for (let i = 0; i < numPoints; i++) {
      const col = i % gridSize;
      const row = Math.floor(i / gridSize);
      newPoints.push({
        x: padding + col * step,
        y: padding + row * step,
      });
    }
    setPoints(newPoints);
  }, [gridSize, size, padding, step, numPoints]);

  const getTouchedPointIndex = (clientX: number, clientY: number) => {
    if (!containerRef.current) return -1;
    const rect = containerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    const hitRadius = step * 0.4;

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const dx = x - p.x;
      const dy = y - p.y;
      if (Math.sqrt(dx * dx + dy * dy) < hitRadius) {
        return i;
      }
    }
    return -1;
  };

  const updateCurrentPos = (clientX: number, clientY: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setCurrentPos({
      x: clientX - rect.left,
      y: clientY - rect.top,
    });
  };

  const startDrawing = (clientX: number, clientY: number) => {
    if (disabled) return;
    clearPendingReset();
    setIsDrawing(true);
    isDrawingRef.current = true;
    const index = getTouchedPointIndex(clientX, clientY);
    if (index !== -1) {
      setPath([index]);
      pathRef.current = [index];
    } else {
      setPath([]);
      pathRef.current = [];
    }
    updateCurrentPos(clientX, clientY);
  };

  const moveDrawing = (clientX: number, clientY: number) => {
    if (!isDrawingRef.current || disabled) return;

    updateCurrentPos(clientX, clientY);

    const index = getTouchedPointIndex(clientX, clientY);
    if (index !== -1) {
      setPath((prev) => {
        if (prev.length === 0) return [index];
        const lastIndex = prev[prev.length - 1];
        if (lastIndex === index || prev.includes(index)) return prev;

        const intermediates = getIntermediateIndices(lastIndex, index, gridSize);
        const newPath = [...prev];
        for (const mid of intermediates) {
          if (!newPath.includes(mid)) {
            newPath.push(mid);
          }
        }
        newPath.push(index);
        pathRef.current = newPath;
        return newPath;
      });
    }
  };

  const stopDrawing = useCallback(() => {
    if (!isDrawingRef.current) return;
    setIsDrawing(false);
    isDrawingRef.current = false;
    setCurrentPos(null);

    const completedPath = [...pathRef.current];
    if (completedPath.length > 0) {
      onComplete(completedPath);
      clearPendingReset();
      clearTimerRef.current = setTimeout(() => {
        if (!isDrawingRef.current) {
          setPath([]);
          pathRef.current = [];
        }
      }, 650);
    }
  }, [onComplete]);

  useEffect(() => {
    const handleMouseUp = () => stopDrawing();
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("touchend", handleMouseUp);
    return () => {
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("touchend", handleMouseUp);
    };
  }, [stopDrawing]);

  const onTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    startDrawing(e.touches[0].clientX, e.touches[0].clientY);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    e.preventDefault();
    moveDrawing(e.touches[0].clientX, e.touches[0].clientY);
  };
  const onMouseDown = (e: React.MouseEvent) => {
    startDrawing(e.clientX, e.clientY);
  };
  const onMouseMove = (e: React.MouseEvent) => {
    moveDrawing(e.clientX, e.clientY);
  };

  return (
    <div className="flex flex-col items-center">
      <div
        ref={containerRef}
        className={`relative select-none touch-none rounded-xl transition-opacity ${
          disabled ? "opacity-50 pointer-events-none" : "cursor-pointer"
        }`}
        style={{ width: size, height: size }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onContextMenu={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
      >
        {/* SVG connections */}
        <svg className="absolute inset-0 pointer-events-none" width={size} height={size}>
          {path.length > 0 && (
            <polyline
              points={path.map((i) => `${points[i]?.x},${points[i]?.y}`).join(" ")}
              fill="none"
              stroke={error ? "var(--color-danger-text)" : "var(--color-pattern-stroke)"}
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {isDrawing && currentPos && path.length > 0 && (
            <line
              x1={points[path[path.length - 1]]?.x}
              y1={points[path[path.length - 1]]?.y}
              x2={currentPos.x}
              y2={currentPos.y}
              stroke="var(--color-pattern-stroke)"
              strokeWidth="4"
              strokeLinecap="round"
            />
          )}
        </svg>

        {/* Interaction Dots */}
        {points.map((p, i) => {
          const isActive = path.includes(i);
          return (
            <div
              key={i}
              className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-200 pointer-events-none ${
                isActive
                  ? error
                    ? "bg-danger-text shadow-[0_0_15px_var(--color-danger-text)] scale-125"
                    : "bg-primary shadow-[0_0_15px_var(--color-pattern-glow)] scale-125"
                  : "bg-primary/25 border border-primary/15"
              }`}
              style={{
                left: p.x,
                top: p.y,
                width: size * 0.055,
                height: size * 0.055,
              }}
            >
              {isActive && (
                <div className="absolute inset-0 rounded-full scale-50 bg-background opacity-95" />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
