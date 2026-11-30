import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { IconCheck, IconWarn, IconX } from './Icons';

type Kind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: Kind;
  title: string;
  body?: string;
}

const Ctx = createContext<(kind: Kind, title: string, body?: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((kind: Kind, title: string, body?: string) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-3), { id, kind, title, body }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 4500);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 left-[264px] z-[100] flex w-[420px] flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto panel flex gap-3 p-3 shadow-2xl ${
              t.kind === 'error' ? 'border-red-800/70' : t.kind === 'success' ? 'border-emerald-800/70' : 'border-ink-600'
            }`}
          >
            <div className={t.kind === 'error' ? 'text-red-400' : t.kind === 'success' ? 'text-emerald-400' : 'text-brass-400'}>
              {t.kind === 'error' ? <IconWarn /> : <IconCheck />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-100">{t.title}</div>
              {t.body && <div className="selectable mt-0.5 break-words text-xs text-slate-400">{t.body}</div>}
            </div>
            <button className="text-slate-500 hover:text-slate-200" onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}>
              <IconX size={14} />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
