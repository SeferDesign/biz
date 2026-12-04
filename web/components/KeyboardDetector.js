'use client';

import { useEffect } from 'react';

// Browsers can't report whether a keyboard is attached. Touch-only devices hide keyboard hints in CSS
// (see globals.css); this reveals them once a key that on-screen keyboards never send is pressed.
const physicalKeys = new Set(['Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export default function KeyboardDetector() {
  useEffect(() => {
    const root = document.documentElement;
    function onKeyDown(event) {
      if (!(event.ctrlKey || event.metaKey || event.altKey || physicalKeys.has(event.key))) return;
      root.dataset.keyboard = '';
      window.removeEventListener('keydown', onKeyDown, true);
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
  return null;
}
