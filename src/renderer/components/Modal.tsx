import { useEffect, type ReactNode } from 'react';
import { IconX } from './Icons';

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
  closable = true,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  closable?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closable && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, closable]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
      <div className={`panel flex max-h-[90vh] w-full flex-col shadow-2xl ${wide ? 'max-w-5xl' : 'max-w-xl'}`}>
        <div className="flex items-start justify-between border-b border-ink-700 px-6 py-4">
          <div>
            <h2 className="font-display text-xl tracking-wide text-slate-100">{title}</h2>
            {subtitle && <div className="mt-0.5 text-sm text-slate-400">{subtitle}</div>}
          </div>
          {closable && (
            <button className="btn-ghost -mr-2 px-2" onClick={onClose} aria-label="Close">
              <IconX />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-ink-700 px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}
