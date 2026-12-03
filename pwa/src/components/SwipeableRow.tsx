import { useRef, useState, type ReactNode } from 'react';

interface SwipeableRowProps {
  disabled?: boolean;
  rightLabel: string;
  rightColorClass: string;
  leftLabel: string;
  leftColorClass: string;
  onSwipeRight: () => void;
  onSwipeLeft: () => void;
  className?: string;
  children: ReactNode;
}

const THRESHOLD = 68;
const MAX_OFFSET = 104;

export function SwipeableRow({
  disabled = false,
  rightLabel,
  rightColorClass,
  leftLabel,
  leftColorClass,
  onSwipeRight,
  onSwipeLeft,
  className = '',
  children,
}: SwipeableRowProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const lockedRef = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const vibratedRef = useRef(false);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (disabled || e.touches.length !== 1) return;
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
    lockedRef.current = 'none';
    vibratedRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (disabled || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startXRef.current;
    const dy = e.touches[0].clientY - startYRef.current;

    if (lockedRef.current === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.35) {
        lockedRef.current = 'horizontal';
        setDragging(true);
      } else {
        lockedRef.current = 'vertical';
        return;
      }
    }

    if (lockedRef.current !== 'horizontal') return;

    const clamped = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, dx));
    if (Math.abs(clamped) >= THRESHOLD && !vibratedRef.current) {
      vibratedRef.current = true;
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(10);
      }
    } else if (Math.abs(clamped) < THRESHOLD) {
      vibratedRef.current = false;
    }
    setOffsetX(clamped);
  };

  const handleTouchEnd = () => {
    if (lockedRef.current === 'horizontal') {
      if (offsetX >= THRESHOLD) {
        onSwipeRight();
      } else if (offsetX <= -THRESHOLD) {
        onSwipeLeft();
      }
    }
    lockedRef.current = 'none';
    setDragging(false);
    setOffsetX(0);
  };

  const readyRight = offsetX >= THRESHOLD;
  const readyLeft = offsetX <= -THRESHOLD;

  return (
    <li className="relative overflow-hidden">
      {/* Swipe underlay */}
      {offsetX !== 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-4 text-[11px] font-semibold tracking-wider uppercase">
          <span
            className={`transition-opacity ${rightColorClass} ${
              offsetX > 12 ? (readyRight ? 'opacity-100' : 'opacity-60') : 'opacity-0'
            }`}
          >
            {rightLabel}
          </span>
          <span
            className={`transition-opacity ${leftColorClass} ${
              offsetX < -12 ? (readyLeft ? 'opacity-100' : 'opacity-60') : 'opacity-0'
            }`}
          >
            {leftLabel}
          </span>
        </div>
      )}

      {/* Foreground task row */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{
          transform: offsetX !== 0 ? `translateX(${offsetX}px)` : undefined,
          transition: dragging ? 'none' : 'transform 180ms ease-out',
        }}
        className={`relative bg-[#131520] ${className}`}
      >
        {children}
      </div>
    </li>
  );
}
