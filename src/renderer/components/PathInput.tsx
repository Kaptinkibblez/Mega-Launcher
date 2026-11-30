import { call } from '../lib/api';
import { IconFile, IconFolder } from './Icons';
import type { FileDialogOptions } from '../../shared/types';

export function PathInput({
  value,
  onChange,
  placeholder,
  directory,
  filters,
  title,
  mono = true,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  directory?: boolean;
  filters?: FileDialogOptions['filters'];
  title?: string;
  mono?: boolean;
}) {
  const browse = async () => {
    const p = await call('dialog:open', { directory, filters, title, defaultPath: value || undefined });
    if (p) onChange(p);
  };
  return (
    <div className="flex gap-2">
      <input
        className={`input ${mono ? 'font-mono text-[13px]' : ''}`}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" className="btn-secondary shrink-0 px-3" onClick={browse} title="Browse…">
        {directory ? <IconFolder /> : <IconFile />}
      </button>
    </div>
  );
}
