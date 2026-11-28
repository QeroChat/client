import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type TourStep = { selector: string; text: string };

const LS_KEY = 'chatapp.tourDone';
const PAD = 8;
const GAP = 14;
const EDGE = 16;

export function isTourDone(): boolean {
  try {
    return localStorage.getItem(LS_KEY) === '1';
  } catch {
    return false;
  }
}

export function resetTour() {
  try { localStorage.removeItem(LS_KEY); } catch {}
}

function markTourDone() {
  try { localStorage.setItem(LS_KEY, '1'); } catch {}
}

function visibleRect(selector: string): DOMRect | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

export default function Tour({ steps, onDone }: { steps: TourStep[]; onDone: () => void }) {
  const [active] = useState(() => steps.filter(s => visibleRect(s.selector)));
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [bubbleH, setBubbleH] = useState(0);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const step = active[index];
  const last = index === active.length - 1;

  const finish = useCallback(() => {
    markTourDone();
    onDone();
  }, [onDone]);

  const next = useCallback(() => {
    if (last) finish();
    else setIndex(i => i + 1);
  }, [last, finish]);

  useEffect(() => {
    if (active.length === 0) finish();
  }, [active.length, finish]);

  useEffect(() => {
    if (!step) return;
    const update = () => setRect(visibleRect(step.selector));
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step]);

  useLayoutEffect(() => {
    if (bubbleRef.current) setBubbleH(bubbleRef.current.offsetHeight);
  }, [index, rect]);

  useEffect(() => { nextRef.current?.focus(); }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finish, next]);

  if (!step || !rect) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const hole = {
    top: rect.top - PAD,
    left: rect.left - PAD,
    width: rect.width + PAD * 2,
    height: rect.height + PAD * 2,
  };

  const bubbleW = Math.min(320, vw - EDGE * 2);
  const clampTop = (t: number) => Math.min(Math.max(t, EDGE), vh - bubbleH - EDGE);
  let left: number;
  let top: number;
  const beside = hole.height > vh * 0.5 && hole.left + hole.width + GAP + bubbleW + EDGE <= vw;
  if (beside) {
    left = hole.left + hole.width + GAP;
    top = clampTop(rect.top);
  } else {
    const above = rect.top + rect.height / 2 > vh / 2;
    left = Math.min(Math.max(rect.left + rect.width / 2 - bubbleW / 2, EDGE), vw - bubbleW - EDGE);
    top = clampTop(above ? hole.top - GAP - bubbleH : hole.top + hole.height + GAP);
  }

  return (
      <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-text">
        <div className="tour-hole" style={hole} aria-hidden="true" />
        <div ref={bubbleRef} className="tour-bubble" style={{ top, left, width: bubbleW }}>
          <p id="tour-text">{step.text}</p>
          <div className="tour-foot">
            <span className="tour-count">{index + 1} / {active.length}</span>
            {!last && <button type="button" className="btn small" onClick={finish}>Přeskočit</button>}
            <button type="button" className="btn small accent" ref={nextRef} onClick={next}>
              {last ? 'Hotovo' : 'Další'}
            </button>
          </div>
        </div>
      </div>
  );
}
