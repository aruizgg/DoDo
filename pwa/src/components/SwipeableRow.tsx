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

const DEADZONE = 10;
const THRESHOLD = 72;
const MAX_VISUAL = 112;

function applyRubberBand(delta: number): number {
  const sign = delta < 0 ? -1 : 1;
  const abs = Math.abs(delta);
  if (abs <= THRESHOLD) {
    return sign * abs;
  }
  const extra = abs - THRESHOLD;
  const damped = THRESHOLD + (MAX_VISUAL - THRESHOLD) * (1 - Math.exp(-extra / 70));
  return sign * damped;
}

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
  const [armedDir, setArmedDir] = useState<'none' | 'left' | 'right'>('none');

  const fgRef = useRef<HTMLDivElement | null>(null);
  const rightLabelRef = useRef<HTMLSpanElement | null>(null);
  const leftLabelRef = useRef<HTMLSpanElement | null>(null);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const lockOriginXRef = useRef(0);
  const currentOffsetRef = useRef(0);
  const lockedRef = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const armedRef = useRef<'none' | 'left' | 'right'>('none');

  const applyFrame = (offset: number, animate: boolean) => {
    currentOffsetRef.current = offset;
    const fg = fgRef.current;
    if (fg) {
      fg.style.transition = animate
        ? 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)'
        : 'none';
      fg.style.transform = offset === 0 ? 'translate3d(0, 0, 0)' : `translate3d(${offset}px, 0, 0)`;
    }

    const progress = Math.min(1, Math.abs(offset) / THRESHOLD);
    const scale = 0.88 + 0.12 * progress;

    if (rightLabelRef.current) {
      rightLabelRef.current.style.transition = animate ? 'opacity 220ms ease-out, transform 220ms ease-out' : 'none';
      rightLabelRef.current.style.opacity = offset > 4 ? String(progress) : '0';
      rightLabelRef.current.style.transform = `scale(${scale})`;
    }
    if (leftLabelRef.current) {
      leftLabelRef.current.style.transition = animate ? 'opacity 220ms ease-out, transform 220ms ease-out' : 'none';
      leftLabelRef.current.style.opacity = offset < -4 ? String(progress) : '0';
      leftLabelRef.current.style.transform = `scale(${scale})`;
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (disabled || e.touches.length !== 1) return;
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
    lockOriginXRef.current = e.touches[0].clientX;
    lockedRef.current = 'none';
    armedRef.current = 'none';
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (disabled || e.touches.length !== 1) return;
    const cx = e.touches[0].clientX;
    const cy = e.touches[0].clientY;
    const rawDx = cx - startXRef.current;
    const rawDy = cy - startYRef.current;

    if (lockedRef.current === 'none') {
      if (Math.abs(rawDx) < DEADZONE && Math.abs(rawDy) < DEADZONE) return;
      if (Math.abs(rawDx) > Math.abs(rawDy) * 1.35) {
        lockedRef.current = 'horizontal';
        // Anchor at the exact lock point so motion starts smoothly from 0px with zero jump
        lockOriginXRef.current = cx;
      } else {
        lockedRef.current = 'vertical';
        return;
      }
    }

    if (lockedRef.current !== 'horizontal') return;

    const smoothDx = cx - lockOriginXRef.current;
    const visualOffset = applyRubberBand(smoothDx);
    applyFrame(visualOffset, false);

    const nextArmed: 'none' | 'left' | 'right' =
      visualOffset >= THRESHOLD ? 'right' : visualOffset <= -THRESHOLD ? 'left' : 'none';

    if (nextArmed !== armedRef.current) {
      armedRef.current = nextArmed;
      setArmedDir(nextArmed);
      if (nextArmed !== 'none' && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(10);
      }
    }
  };

  const handleTouchEnd = () => {
    const finalOffset = currentOffsetRef.current;
    const wasHorizontal = lockedRef.current === 'horizontal';

    lockedRef.current = 'none';
    armedRef.current = 'none';
    setArmedDir('none');
    applyFrame(0, true);

    if (wasHorizontal) {
      if (finalOffset >= THRESHOLD) {
        onSwipeRight();
      } else if (finalOffset <= -THRESHOLD) {
        onSwipeLeft();
      }
    }
  };

  return (
    <li className="relative overflow-hidden">
      {/* Smooth underlay */}
      <div
        className={`pointer-events-none absolute inset-0 flex items-center justify-between px-4 text-[11px] font-semibold tracking-wider uppercase transition-colors duration-200 ${
          armedDir === 'right'
            ? 'bg-[#e0af68]/10'
            : armedDir === 'left'
              ? 'bg-[#7aa2f7]/10'
              : 'bg-[#0c0e16]'
        }`}
      >
        <span
          ref={rightLabelRef}
          style={{ opacity: 0 }}
          className={`origin-left will-change-transform ${rightColorClass}`}
        >
          {rightLabel}
        </span>
        <span
          ref={leftLabelRef}
          style={{ opacity: 0 }}
          className={`origin-right will-change-transform ${leftColorClass}`}
        >
          {leftLabel}
        </span>
      </div>

      {/* GPU-accelerated foreground row */}
      <div
        ref={fgRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{ transform: 'translate3d(0, 0, 0)', touchAction: 'pan-y' }}
        className={`relative bg-[#131520] will-change-transform ${className}`}
      >
        {children}
      </div>
    </li>
  );
}
