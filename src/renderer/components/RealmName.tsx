import { useLayoutEffect, useRef, useState } from 'react';
import type { RealmFont } from '../../shared/realmFonts';

const firstFamily = (stack: string) => stack.split(',')[0].trim();

/**
 * The realm's name in its period lettering, fitted to the available width: shrink until it
 * fits on one line, and only below a minimum size wrap onto two lines.
 */
export function RealmName({ name, font, max = 68, min = 36 }: { name: string; font: RealmFont; max?: number; min?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLHeadingElement>(null);
  const hi = Math.round(max * font.scale);
  const lo = Math.round(min * font.scale);
  const [size, setSize] = useState(hi);
  const [wrap, setWrap] = useState(false);

  useLayoutEffect(() => {
    const h = el.current;
    const b = box.current;
    if (!h || !b) return;
    let cancelled = false;
    const fit = () => {
      if (cancelled) return;
      // measure at full size on one line, then restore what React rendered
      const prevSize = h.style.fontSize;
      const prevWrap = h.style.whiteSpace;
      h.style.fontSize = `${hi}px`;
      h.style.whiteSpace = 'nowrap';
      const needed = h.scrollWidth;
      const avail = b.clientWidth;
      h.style.fontSize = prevSize;
      h.style.whiteSpace = prevWrap;
      if (!avail) return; // not laid out yet; the ResizeObserver will call again
      const s = needed > avail ? Math.floor((hi * avail) / needed) : hi;
      if (s < lo) {
        setWrap(true);
        setSize(Math.round(lo * 1.15));
      } else {
        setWrap(false);
        setSize(s);
      }
    };
    fit();
    // re-fit once the face has actually loaded (metrics change) and whenever the hero resizes
    void document.fonts.load(`${font.weight} ${hi}px ${firstFamily(font.family)}`, name).then(fit, fit);
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [name, font, hi, lo]);

  return (
    <div ref={box} className="min-w-0">
      <h1
        key={font.id}
        ref={el}
        className={`glow-text realm-name-in mt-1 text-slate-50 ${wrap ? 'line-clamp-2' : 'whitespace-nowrap'}`}
        style={{
          fontFamily: font.family,
          fontWeight: font.weight,
          letterSpacing: font.letterSpacing,
          textTransform: font.textTransform,
          fontSize: size,
          lineHeight: wrap ? 1.08 : 1.12,
          paddingBottom: '0.06em', // descenders of blackletter / script faces
        }}
        title={`${name} — ${font.label}`}
      >
        {name}
      </h1>
    </div>
  );
}
