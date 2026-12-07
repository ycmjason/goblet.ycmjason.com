import { ARRANGEMENT_LABELS } from '@goblet/api';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { FORM } from '../copy';
import type { Draft } from '../lib/validation';
import { computeRestPoint, FOLDED_PAPER_RATIO, foldedPaperWidth } from '../scene/layout';
import { FoldedPaper } from './FoldedPaper';

export type FoldOriginRect = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

type Props = {
  readonly originRect: FoldOriginRect | undefined;
  readonly width: number;
  readonly height: number;
  readonly isDesktop: boolean;
  readonly draft: Draft;
  readonly practice?: boolean;
  readonly onComplete: () => void;
  readonly onCancel: () => void;
};

const LIFT_END = 0.18;
const FOLD1_END = 0.52;
const FOLD2_END = 0.84;
const TOTAL_S = 1.04;
const REST_TILT_X_DEG = 16;
const REST_TILT_Z_DEG = -2.5;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;
const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const todayLabel = (): string =>
  Temporal.Now.plainDateISO().toLocaleString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

const clipLine = (value: string, max = 34): string => {
  const clean = value.replaceAll(/\s+/g, ' ').trim();
  const chars = [...clean];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : clean;
};

/**
 * True multi-step 3D origami fold transition (`form` → `folding` → `throw`):
 * 1. Lifts the open parchment application smoothly toward centre screen.
 * 2. First fold (horizontal): bottom half hinges up over the top half (`rotateX(178deg)`).
 * 3. Second fold (vertical quarter-fold): right half hinges left over the left half (`rotateY(-178deg)`).
 * 4. Settles cleanly right into the exact resting slot and dimensions of `FoldedPaper`.
 */
export const FoldTransition = ({
  originRect,
  width,
  height,
  isDesktop,
  draft,
  practice = false,
  onComplete,
  onCancel,
}: Props) => {
  const workW = isDesktop ? 344 : Math.round(Math.min(280, width * 0.76));
  const workH = Math.round(workW * FOLDED_PAPER_RATIO);
  const halfW = workW / 2;
  const halfH = workH / 2;
  const targetW = foldedPaperWidth(width, height);
  const targetRest = computeRestPoint(width, height);

  const carrierRef = useRef<HTMLDivElement>(null);
  const phaseARef = useRef<HTMLDivElement>(null);
  const bottomFlapRef = useRef<HTMLDivElement>(null);
  const topShadowRef = useRef<HTMLDivElement>(null);
  const fold1CreaseRef = useRef<HTMLDivElement>(null);
  const phaseBRef = useRef<HTMLDivElement>(null);
  const rightFlapRef = useRef<HTMLDivElement>(null);
  const leftShadowRef = useRef<HTMLDivElement>(null);
  const fold2CreaseRef = useRef<HTMLDivElement>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const startedAtRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  useLayoutEffect(() => {
    const startCx = originRect !== undefined ? originRect.left + originRect.width / 2 : width / 2;
    const startCy = originRect !== undefined ? originRect.top + originRect.height / 2 : height / 2;
    const startScaleX = originRect !== undefined ? originRect.width / workW : 1;
    const startScaleY = originRect !== undefined ? originRect.height / workH : 1;
    const centerCx = width / 2;
    const centerCy = height * 0.5;
    const finalScale = targetW / halfW;

    let frame = 0;
    let finished = false;
    if (startedAtRef.current === undefined) {
      startedAtRef.current = performance.now();
    }
    const started = startedAtRef.current;

    const apply = (elapsed: number) => {
      const carrier = carrierRef.current;
      const phaseA = phaseARef.current;
      const bottomFlap = bottomFlapRef.current;
      const topShadow = topShadowRef.current;
      const fold1Crease = fold1CreaseRef.current;
      const phaseB = phaseBRef.current;
      const rightFlap = rightFlapRef.current;
      const leftShadow = leftShadowRef.current;
      const fold2Crease = fold2CreaseRef.current;
      if (
        carrier === null ||
        phaseA === null ||
        bottomFlap === null ||
        topShadow === null ||
        fold1Crease === null ||
        phaseB === null ||
        rightFlap === null ||
        leftShadow === null ||
        fold2Crease === null
      ) {
        return;
      }

      if (elapsed <= FOLD1_END) {
        phaseA.style.display = 'block';
        phaseB.style.display = 'none';

        const liftT = easeOutCubic(clamp01(elapsed / LIFT_END));
        const fold1T = easeInOutCubic(clamp01((elapsed - LIFT_END) / (FOLD1_END - LIFT_END)));
        const cx = lerp(startCx, centerCx, liftT);
        // Shift slightly downward during Fold 1 so the top-half target stays optically centred.
        const cy = lerp(startCy, centerCy, liftT) + fold1T * (halfH * 0.5);
        const sx = lerp(startScaleX, 1, liftT);
        const sy = lerp(startScaleY, 1, liftT);
        const rotZ = lerp(isDesktop ? -0.55 : 0, 0, liftT);
        const pitch = Math.sin(fold1T * Math.PI) * 10;

        carrier.style.transform = `translate3d(${cx - halfW}px, ${cy - halfH}px, 0) scale(${sx}, ${sy}) rotateX(${pitch}deg) rotateZ(${rotZ}deg)`;
        const angle = fold1T * 178;
        bottomFlap.style.transform = `rotateX(${angle}deg)`;
        topShadow.style.opacity = String(Math.sin(fold1T * Math.PI) * 0.42 + fold1T * 0.14);
        fold1Crease.style.opacity = String(clamp01(fold1T * 1.4));
      } else {
        phaseA.style.display = 'none';
        phaseB.style.display = 'block';

        const fold2T = easeInOutCubic(clamp01((elapsed - FOLD1_END) / (FOLD2_END - FOLD1_END)));
        const settleT = easeInOutCubic(clamp01((elapsed - FOLD2_END) / (TOTAL_S - FOLD2_END)));

        // During Fold 2, phaseB is `(workW x halfH)` whose left quarter lands at `(0..halfW)`.
        // Offset so the final quarter-folded sheet centre (`halfW * 0.5`) sits at `centerCx`,
        // then glides directly onto `targetRest`.
        const foldedCx = centerCx + fold2T * (halfW * 0.5);
        const cx = lerp(foldedCx, targetRest.x + halfW * 0.5 * finalScale, settleT);
        const cy = lerp(centerCy, targetRest.y, settleT);
        const sc = lerp(1, finalScale, settleT);
        const tiltX = lerp(Math.sin(fold2T * Math.PI) * 8, REST_TILT_X_DEG, settleT);
        const tiltZ = lerp(0, REST_TILT_Z_DEG, settleT);

        // Position `phaseB` around its left-quarter centre when settling.
        carrier.style.transform = `translate3d(${cx - halfW}px, ${cy - halfH * 0.5}px, 0) scale(${sc}) rotateX(${tiltX}deg) rotateZ(${tiltZ}deg)`;
        const angle = -fold2T * 178;
        rightFlap.style.transform = `rotateY(${angle}deg)`;
        leftShadow.style.opacity = String(Math.sin(fold2T * Math.PI) * 0.44 + fold2T * 0.12);
        fold2Crease.style.opacity = String(clamp01(fold2T * 1.5));
      }
    };

    apply(0);
    const step = () => {
      const elapsed = (performance.now() - started) / 1000;
      apply(elapsed);
      if (elapsed >= TOTAL_S) {
        if (!finished) {
          finished = true;
          onCompleteRef.current();
        }
        return;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [
    originRect,
    width,
    height,
    isDesktop,
    workW,
    workH,
    halfW,
    halfH,
    targetW,
    targetRest.x,
    targetRest.y,
  ]);

  const arrangementLabel =
    practice || draft.arrangement === '' ? '' : ARRANGEMENT_LABELS[draft.arrangement];
  const emailLine = practice ? '' : clipLine(draft.email, 32);
  const companyLine = practice ? '' : clipLine(draft.company, 20);
  const senderRoleLine = practice ? '' : clipLine(draft.senderRole, 18);
  const roleLine = practice ? '' : clipLine(draft.role, 30);
  const salaryLine =
    !practice && draft.salaryRaw.trim().length > 0 ? `£${clipLine(draft.salaryRaw, 18)}` : '';
  const pitchLine = practice ? '' : clipLine(draft.pitch, 42);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 overflow-hidden"
      style={{ perspective: '1400px', perspectiveOrigin: '50% 48%' }}
      aria-hidden="true"
      data-fold-transition=""
    >
      <div
        ref={carrierRef}
        className="absolute top-0 left-0"
        style={{
          width: workW,
          transformOrigin: '50% 50%',
          transformStyle: 'preserve-3d',
          willChange: 'transform',
        }}
      >
        {/* Phase A: Full sheet performing Horizontal Fold 1 (bottom half hinges UP over top half) */}
        <div
          ref={phaseARef}
          style={{
            position: 'relative',
            width: workW,
            height: workH,
            transformStyle: 'preserve-3d',
            filter: 'drop-shadow(0 28px 34px rgba(0,0,0,0.68))',
          }}
        >
          {/* Top half (stationary underneath) */}
          <div
            className="paper overflow-hidden"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: workW,
              height: halfH,
              padding: '18px 22px 10px',
              boxSizing: 'border-box',
              borderBottom: '1px solid rgba(31,25,20,0.1)',
            }}
          >
            {practice ? (
              <div className="mt-2 flex flex-col gap-5">
                <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
              </div>
            ) : (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="sheet-title text-[10px] tracking-[0.28em]">{FORM.heading}</span>
                  <span className="smallcaps text-[8px]">{todayLabel()}</span>
                </div>
                <div className="rule-double mt-2 mb-3" />
                <div className="flex flex-col gap-2.5 text-[11px]">
                  <div className="border-b border-[rgba(31,25,20,0.3)] pb-0.5">
                    <div className="smallcaps text-[7.5px]">{FORM.email.label}</div>
                    <div className="min-h-[18px] font-hand text-[13px] text-ink">{emailLine}</div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3">
                    <div className="min-w-0 border-b border-[rgba(31,25,20,0.3)] pb-0.5">
                      <div className="smallcaps text-[7.5px]">{FORM.company.label}</div>
                      <div className="min-h-[18px] truncate font-hand text-[13px] text-ink">
                        {companyLine}
                      </div>
                    </div>
                    <div className="min-w-0 border-b border-[rgba(31,25,20,0.3)] pb-0.5">
                      <div className="smallcaps text-[7.5px]">{FORM.senderRole.label}</div>
                      <div className="min-h-[18px] truncate font-hand text-[13px] text-ink">
                        {senderRoleLine}
                      </div>
                    </div>
                  </div>
                  <div className="border-b border-[rgba(31,25,20,0.3)] pb-0.5">
                    <div className="smallcaps text-[7.5px]">{FORM.role.label}</div>
                    <div className="min-h-[18px] font-hand text-[13px] text-ink">{roleLine}</div>
                  </div>
                </div>
              </>
            )}
            <div
              ref={topShadowRef}
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(0deg, rgba(20,14,8,0.65) 0%, rgba(20,14,8,0.18) 55%, rgba(20,14,8,0.02) 100%)',
                opacity: 0,
              }}
            />
          </div>

          {/* Centre horizontal fold crease highlight */}
          <div
            ref={fold1CreaseRef}
            className="pointer-events-none absolute right-0 left-0"
            style={{
              top: halfH - 2,
              height: 4,
              background:
                'linear-gradient(180deg, rgba(31,25,20,0.32), rgba(255,252,245,0.55), rgba(31,25,20,0.16))',
              opacity: 0,
            }}
          />

          {/* Bottom half hinged along the horizontal midline (`rotateX(0 -> 178deg)`) */}
          <div
            ref={bottomFlapRef}
            style={{
              position: 'absolute',
              top: halfH,
              left: 0,
              width: workW,
              height: halfH,
              transformOrigin: '50% 0%',
              transformStyle: 'preserve-3d',
            }}
          >
            {/* Front face: lower application fields */}
            <div
              className="paper overflow-hidden"
              style={{
                position: 'absolute',
                inset: 0,
                padding: '12px 22px 16px',
                boxSizing: 'border-box',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              }}
            >
              {practice ? (
                <div className="mt-2 flex flex-col gap-5">
                  <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                  <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                  <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                  <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                  <div className="h-3 border-b border-[rgba(31,25,20,0.12)]" />
                </div>
              ) : (
                <div className="flex flex-col gap-2.5 text-[11px]">
                  <div className="border-b border-[rgba(31,25,20,0.3)] pb-0.5">
                    <div className="smallcaps text-[7.5px]">{FORM.salary.label}</div>
                    <div className="min-h-[18px] font-hand text-[13px] text-ink">{salaryLine}</div>
                  </div>
                  <div className="border-b border-[rgba(31,25,20,0.22)] pb-1">
                    <div className="smallcaps text-[7.5px]">{FORM.arrangement.legend}</div>
                    <div className="min-h-[16px] text-[11px] text-ink italic">
                      {arrangementLabel}
                    </div>
                  </div>
                  <div>
                    <div className="smallcaps text-[7.5px]">{FORM.pitch.label}</div>
                    <div className="mt-1 space-y-2.5">
                      <div className="min-h-[16px] border-b border-[rgba(31,25,20,0.2)] font-hand text-[11px] text-ink">
                        {pitchLine}
                      </div>
                      <div className="h-2.5 border-b border-[rgba(31,25,20,0.16)]" />
                      <div className="h-2.5 border-b border-[rgba(31,25,20,0.16)]" />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Back face of bottom half: cream cotton rag with faint reversed ink bleed-through */}
            <div
              className="paper fold-paper-back overflow-hidden"
              style={{
                position: 'absolute',
                inset: 0,
                transform: 'rotateX(180deg)',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                borderTop: '1.5px solid rgba(182,216,255,0.55)',
                boxShadow: 'inset 0 -10px 16px -8px rgba(42,30,18,0.26)',
              }}
            >
              <div className="fold-bleed-lines" />
            </div>
          </div>
        </div>

        {/* Phase B: Half-folded packet performing Vertical Quarter-Fold 2 (right hinges LEFT) */}
        <div
          ref={phaseBRef}
          style={{
            display: 'none',
            position: 'relative',
            width: workW,
            height: halfH,
            transformStyle: 'preserve-3d',
            filter: 'drop-shadow(0 26px 26px rgba(0,0,0,0.72))',
          }}
        >
          {/* Left quarter (stationary underneath) */}
          <div
            className="paper fold-paper-back overflow-hidden"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: halfW,
              height: halfH,
              borderTop: '1.5px solid rgba(182,216,255,0.55)',
              boxShadow: 'inset 0 6px 10px -6px rgba(42,30,18,0.2)',
            }}
          >
            <div className="fold-bleed-lines" />
            <div
              ref={leftShadowRef}
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(270deg, rgba(20,14,8,0.68) 0%, rgba(20,14,8,0.2) 55%, rgba(20,14,8,0.02) 100%)',
                opacity: 0,
              }}
            />
          </div>

          {/* Centre vertical fold crease ridge */}
          <div
            ref={fold2CreaseRef}
            className="pointer-events-none absolute top-0 bottom-0"
            style={{
              left: halfW - 2,
              width: 4,
              background:
                'linear-gradient(90deg, rgba(31,25,20,0.34), rgba(255,252,245,0.6), rgba(31,25,20,0.16))',
              opacity: 0,
            }}
          />

          {/* Right quarter hinged left (`rotateY(0 -> -178deg)`) */}
          <div
            ref={rightFlapRef}
            style={{
              position: 'absolute',
              top: 0,
              left: halfW,
              width: halfW,
              height: halfH,
              transformOrigin: '0% 50%',
              transformStyle: 'preserve-3d',
            }}
          >
            {/* Front face: seamless right half of the closed cream parchment */}
            <div
              className="paper fold-paper-back overflow-hidden"
              style={{
                position: 'absolute',
                inset: 0,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                borderTop: '1.5px solid rgba(182,216,255,0.55)',
                boxShadow: 'inset 8px 0 14px -8px rgba(42,30,18,0.24)',
              }}
            >
              <div className="fold-bleed-lines" />
            </div>

            {/* Back face: exact resting quarter-folded `FoldedPaper` for a zero-jump handoff */}
            <div
              style={{
                position: 'absolute',
                inset: '-6.5% -11% -5.5% -7%',
                transform: 'rotateY(180deg)',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              }}
            >
              <FoldedPaper role={practice ? '' : draft.role} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
