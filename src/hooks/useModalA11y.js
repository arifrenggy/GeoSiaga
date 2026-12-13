import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

function focusableElements(container) {
  if (!container) return [];
  return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    // Sembunyi (display:none / tanpa kotak layout) tidak bisa difokus.
    return el.getClientRects().length > 0;
  });
}

// Kunci scroll body dengan penghitung, aman bila dua modal sempat tumpang
// tindih saat transisi; nilai asli dipulihkan persis seperti semula.
let scrollLockCount = 0;
let savedBodyOverflow = '';
let savedBodyPaddingRight = '';

function lockBodyScroll() {
  if (scrollLockCount === 0 && typeof document !== 'undefined') {
    savedBodyOverflow = document.body.style.overflow;
    savedBodyPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      const current = parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${current + scrollbarWidth}px`;
    }
  }
  scrollLockCount += 1;
}

function unlockBodyScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0 && typeof document !== 'undefined') {
    document.body.style.overflow = savedBodyOverflow;
    document.body.style.paddingRight = savedBodyPaddingRight;
  }
}

/**
 * Aksesibilitas modal bersama: Escape menutup, Tab/Shift+Tab terperangkap di
 * dalam modal (focus trap), fokus awal masuk modal, fokus dipulihkan ke
 * elemen pemicu saat modal ditutup, dan scroll body dikunci selama terbuka.
 *
 * Pemakaian: const modalRef = useModalA11y({ isOpen, onClose });
 * lalu pasang ref + role="dialog" + aria-modal="true" + aria-label +
 * tabIndex={-1} pada elemen konten modal. Klik overlay tetap ditangani
 * komponen masing-masing seperti sebelumnya.
 */
export function useModalA11y({ isOpen, onClose, initialFocusRef } = {}) {
  const containerRef = useRef(null);
  // onClose dari pemanggil biasanya fungsi inline baru tiap render; simpan di
  // ref agar efek tidak jalan ulang (dan fokus tidak dilompatkan) tiap render.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialFocusRefRef = useRef(initialFocusRef);
  initialFocusRefRef.current = initialFocusRef;

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return undefined;

    const previouslyFocused = document.activeElement;
    lockBodyScroll();

    const focusInitial = () => {
      const preferred = initialFocusRefRef.current?.current;
      if (preferred && typeof preferred.focus === 'function') {
        preferred.focus({ preventScroll: true });
        return;
      }
      const [first] = focusableElements(containerRef.current);
      (first || containerRef.current)?.focus({ preventScroll: true });
    };
    // Tunggu modal benar-benar terpasang di DOM sebelum memindahkan fokus.
    const raf = window.requestAnimationFrame(focusInitial);

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;

      const container = containerRef.current;
      if (!container) return;
      const focusables = focusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const inside = container.contains(active);

      if (event.shiftKey && (!inside || active === first || active === container)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    // Fase capture: trap bekerja sebelum handler halaman/peta di belakang.
    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('keydown', handleKeyDown, true);
      unlockBodyScroll();
      if (
        previouslyFocused &&
        previouslyFocused !== document.body &&
        document.contains(previouslyFocused) &&
        typeof previouslyFocused.focus === 'function'
      ) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [isOpen]);

  return containerRef;
}
