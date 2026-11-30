import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';

/**
 * Pages with editable forms report whether they hold unsaved edits; the app shell asks
 * before navigating away from them.
 */
interface UnsavedApi {
  set: (owner: string, dirty: boolean) => void;
  isDirty: () => boolean;
  clear: () => void;
}

const Ctx = createContext<UnsavedApi>({ set: () => {}, isDirty: () => false, clear: () => {} });

export function UnsavedProvider({ children }: { children: ReactNode }) {
  const owners = useRef(new Set<string>());
  const api = useRef<UnsavedApi>({
    set: (owner, dirty) => {
      if (dirty) owners.current.add(owner);
      else owners.current.delete(owner);
    },
    isDirty: () => owners.current.size > 0,
    clear: () => owners.current.clear(),
  });
  return <Ctx.Provider value={api.current}>{children}</Ctx.Provider>;
}

export const useUnsavedApi = () => useContext(Ctx);

/** Declare that this component currently has unsaved edits. */
export function useUnsavedChanges(owner: string, dirty: boolean) {
  const api = useContext(Ctx);
  useEffect(() => {
    api.set(owner, dirty);
  }, [api, owner, dirty]);
  useEffect(() => () => api.set(owner, false), [api, owner]);
}
