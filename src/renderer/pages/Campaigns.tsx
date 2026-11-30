import { useEffect, useState } from 'react';
import { GAMES, eraLabel } from '../../shared/games';
import type { Campaign, ModsByGame } from '../../shared/types';
import { call } from '../lib/api';
import { timeAgo } from '../lib/format';
import { IconPlus, IconTrash } from '../components/Icons';
import { Modal } from '../components/Modal';
import { ModListEditor } from '../components/ModListEditor';
import { PathInput } from '../components/PathInput';
import { useToast } from '../components/Toast';

export function Campaigns({
  campaigns,
  activeId,
  onSelect,
  onNew,
  onChanged,
}: {
  campaigns: Campaign[];
  activeId: number | null;
  onSelect: (id: number) => void;
  onNew: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const active = campaigns.find((c) => c.id === activeId) ?? null;
  const [form, setForm] = useState<{ name: string; countryName: string; countryTag: string; emblemPath: string; notes: string; syncIdentity: boolean; autoScan: boolean; mods: ModsByGame } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Campaign | null>(null);

  useEffect(() => {
    if (!active) return setForm(null);
    setForm({
      name: active.name,
      countryName: active.countryName,
      countryTag: active.countryTag,
      emblemPath: active.emblemPath ?? '',
      notes: active.notes,
      syncIdentity: active.syncIdentity,
      autoScan: active.autoScan,
      mods: active.mods,
    });
  }, [active?.id, active?.updatedAt]);

  const save = async () => {
    if (!active || !form) return;
    try {
      await call('campaigns:update', active.id, { ...form, emblemPath: form.emblemPath || null });
      toast('success', 'Campaign updated');
      onChanged();
    } catch (e) {
      toast('error', 'Update failed', (e as Error).message);
    }
  };

  const remove = async (c: Campaign) => {
    try {
      await call('campaigns:delete', c.id);
      toast('success', `Deleted ${c.name}`);
      setConfirmDelete(null);
      onChanged();
    } catch (e) {
      toast('error', 'Delete failed', (e as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between">
        <h1 className="font-display text-3xl text-slate-100">Campaigns</h1>
        <button className="btn-primary" onClick={onNew}>
          <IconPlus size={16} /> New mega-campaign
        </button>
      </div>
      <div className="grid grid-cols-12 gap-5">
        <div className="col-span-4 space-y-2">
          {campaigns.map((c) => (
            <button
              key={c.id}
              onClick={() => onSelect(c.id)}
              className={`panel block w-full p-4 text-left transition ${c.id === activeId ? 'border-brass-600 shadow-glow' : 'hover:border-ink-500'}`}
            >
              <div className="text-[10px] uppercase tracking-[0.2em] text-brass-400/80">{eraLabel(c.currentGame)}</div>
              <div className="mt-0.5 font-display text-lg text-slate-100">{c.countryName || 'Unnamed Realm'}</div>
              <div className="text-sm text-slate-400">{c.name}</div>
              <div className="mt-1 text-xs text-slate-600">
                Started in {GAMES[c.startingGame].shortName} · updated {timeAgo(c.updatedAt)}
              </div>
            </button>
          ))}
        </div>
        {active && form && (
          <div className="panel col-span-8 space-y-5 p-6">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label">Campaign name</label>
                <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="label">Emblem image</label>
                <PathInput value={form.emblemPath} onChange={(v) => setForm({ ...form, emblemPath: v })} filters={[{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif', 'bmp'] }]} />
              </div>
              <div>
                <label className="label">Country name</label>
                <input className="input" value={form.countryName} onChange={(e) => setForm({ ...form, countryName: e.target.value })} />
              </div>
              <div>
                <label className="label">Country tag</label>
                <input className="input font-mono uppercase" value={form.countryTag} onChange={(e) => setForm({ ...form, countryTag: e.target.value })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={form.syncIdentity} onChange={(e) => setForm({ ...form, syncIdentity: e.target.checked })} className="accent-brass-500" />
              Update country name/tag from scanned saves
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={form.autoScan} onChange={(e) => setForm({ ...form, autoScan: e.target.checked })} className="accent-brass-500" />
              Automatically scan new saves while the command center is open
            </label>
            <div>
              <label className="label">Notes</label>
              <textarea className="input min-h-[80px]" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            <div>
              <label className="label">Mods</label>
              <ModListEditor value={form.mods} onChange={(mods) => setForm({ ...form, mods })} fromGame={active.startingGame} />
            </div>
            <div className="flex justify-between border-t border-ink-700 pt-5">
              <button className="btn-danger" onClick={() => setConfirmDelete(active)}>
                <IconTrash size={16} /> Delete campaign
              </button>
              <button className="btn-primary" onClick={save}>
                Save changes
              </button>
            </div>
          </div>
        )}
      </div>
      {confirmDelete && (
        <Modal
          title="Delete campaign?"
          subtitle={confirmDelete.name}
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setConfirmDelete(null)}>
                Keep it
              </button>
              <button className="btn-danger" onClick={() => remove(confirmDelete)}>
                Delete forever
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-300">
            This removes the campaign, its timeline, snapshots and conversion logs from the launcher database. Your save files and mods on disk
            are not touched.
          </p>
        </Modal>
      )}
    </div>
  );
}
