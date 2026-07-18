import { useEffect, useRef, useState } from 'react';
import { price as fmtPrice } from '../lib/format.js';

/**
 * A price that washes green or red for a moment when it changes.
 *
 * Re-triggering a CSS animation on an element that's already animating needs
 * the class removed and the node reflowed, otherwise the second change of a
 * fast-moving price doesn't flash at all. A key bump is the cleanest way to do
 * that in React: a new key means a new element, and the animation runs fresh.
 */
export default function LivePrice({ value, className = '', prefix = '' }) {
  const [flash, setFlash] = useState(null);
  const [key, setKey] = useState(0);
  const prev = useRef(value);

  useEffect(() => {
    const a = Number(prev.current);
    const b = Number(value);
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
      setFlash(b > a ? 'up' : 'down');
      setKey((k) => k + 1);
    }
    prev.current = value;
  }, [value]);

  return (
    <span
      key={key}
      onAnimationEnd={() => setFlash(null)}
      className={`num inline-block px-1 ${
        flash === 'up' ? 'animate-flash-up' : flash === 'down' ? 'animate-flash-down' : ''
      } ${className}`}
    >
      {prefix}
      {fmtPrice(value)}
    </span>
  );
}
