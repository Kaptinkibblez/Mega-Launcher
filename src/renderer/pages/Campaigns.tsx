import { useEffect, useState } from 'react';
import { GAMES, eraLabel } from '../../shared/games';
import type { Campaign, HeraldryInfo, ModsByGame, ThemeMode } from '../../shared/types';
import { CLASSIC_ACCENT } from '../lib/theme';
import { CULTURE_LABEL, pickRealmFont, REALM_FONTS, type RealmFont } from '../../shared/realmFonts';
import { call } from '../lib/api';
import { useUnsavedChanges } from '../lib/unsaved';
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
  heraldry,
}: {
  campaigns: Campaign[];
  activeId: number | null;
  onSelect: (id: number) => void;
  onNew: () => void;
  onChanged: () => void;
  heraldry: HeraldryInfo | null;
}) {
  const toast = useToast();
  const active = campaigns.find((c) => c.id === activeId) ?? null;
  const [form, setForm] = useState<{ name: string; countryName: string; countryTag: string; emblemPath: string; notes: string; syncIdentity: boolean; autoScan: boolean; themeMode: ThemeMode; themeColor: string; titleFont: string | null; mods: ModsByGame } | null>(null);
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
      themeMode: active.themeMode,
      titleFont: active.titleFont,
      themeColor: active.themeColor ?? heraldry?.color ?? CLASSIC_ACCENT,
      autoScan: active.autoScan,
      mods: active.mods,
    });
  }, [active?.id, active?.updatedAt]);

  const dirty =
    !!active &&
    !!form &&
    (form.name !== active.name ||
      form.countryName !== active.countryName ||
      form.countryTag !== active.countryTag ||
      form.emblemPath !== (active.emblemPath ?? '') ||
      form.notes !== active.notes ||
      form.syncIdentity !== active.syncIdentity ||
      form.autoScan !== active.autoScan ||
      form.themeMode !== active.themeMode ||
      form.titleFont !== active.titleFont ||
      (form.themeMode === 'custom' && form.themeColor !== (active.themeColor ?? '')) ||
      JSON.stringify(form.mods) !== JSON.stringify(active.mods));
  useUnsavedChanges('campaign-editor', dirty);

  const save = async () => {
    if (!active || !form) return;
    try {
      if (form.themeMode === 'custom' && !/^#[0-9a-f]{6}$/i.test(form.themeColor)) {
        toast('error', 'Pick a valid colour', 'Use the colour picker or a value like #1a426f.');
        return;
      }
      await call('campaigns:update', active.id, {
        ...form,
        emblemPath: form.emblemPath || null,
        themeColor: /^#[0-9a-f]{6}$/i.test(form.themeColor) ? form.themeColor : null,
      });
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
                <input className="input font-mono" value={form.countryTag} onChange={(e) => setForm({ ...form, countryTag: e.target.value })} />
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
              <label className="label">Realm name lettering</label>
              {(() => {
                const auto = pickRealmFont(active.currentGame, form.countryTag, form.countryName);
                const sample = form.countryName || 'Unnamed Realm';
                const cards: { id: string | null; font: RealmFont; title: string; sub: string }[] = [
                  { id: null, font: auto.font, title: 'Automatic', sub: `${auto.font.label} · ${CULTURE_LABEL[auto.culture]}, ${GAMES[active.currentGame].era}` },
                  ...Object.values(REALM_FONTS).map((f) => ({ id: f.id, font: f, title: f.label, sub: f.note })),
                ];
                return (
                  <div className="grid max-h-[340px] grid-cols-3 gap-2 overflow-y-auto pr-1">
                    {cards.map((c) => (
                      <button
                        key={c.id ?? 'auto'}
                        type="button"
                        onClick={() => setForm({ ...form, titleFont: c.id })}
                        className={`rounded-lg border p-3 text-left transition ${
                          form.titleFont === c.id ? 'border-brass-500 bg-ink-800 shadow-glow' : 'border-ink-700 hover:border-ink-500'
                        }`}
                      >
                        <span
                          className="block truncate text-slate-50"
                          style={{
                            fontFamily: c.font.family,
                            fontWeight: c.font.weight,
                            letterSpacing: c.font.letterSpacing,
                            textTransform: c.font.textTransform,
                            fontSize: Math.round(24 * c.font.scale),
                            lineHeight: 1.25,
                          }}
                        >
                          {sample}
                        </span>
                        <span className="mt-1 block text-xs text-slate-300">{c.title}</span>
                        <span className="block truncate text-[11px] text-slate-500">{c.sub}</span>
                      </button>
                    ))}
                  </div>
                );
              })()}
              <div className="hint">Automatic picks period lettering for the current era and the realm’s culture, and changes as the campaign moves on.</div>
            </div>
            <div>
              <label className="label">Launcher theme</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['country', 'Realm colours', heraldry?.color ?? null, heraldry?.color ? `From ${heraldry.colorSource}` : 'Scan a save or set the install path'],
                    ['custom', 'Custom colour', form.themeColor, 'Pick any accent'],
                    ['classic', 'Classic brass', CLASSIC_ACCENT, 'The default look'],
                  ] as [ThemeMode, string, string | null, string][]
                ).map(([mode, label, swatch, hint]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setForm({ ...form, themeMode: mode })}
                    className={`flex items-center gap-3 rounded-lg border p-3 text-left transition ${
                      form.themeMode === mode ? 'border-brass-500 bg-ink-800' : 'border-ink-700 hover:border-ink-500'
                    }`}
                  >
                    <span
                      className="h-8 w-8 shrink-0 rounded-full ring-2 ring-white/10"
                      style={{ background: swatch ?? 'repeating-linear-gradient(45deg,#273246 0 4px,#121925 4px 8px)' }}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm text-slate-100">{label}</span>
                      <span className="block truncate text-xs text-slate-500">{hint}</span>
                    </span>
                  </button>
                ))}
              </div>
              {form.themeMode === 'custom' && (
                <div className="mt-2 flex items-center gap-3">
                  <input
                    type="color"
                    value={form.themeColor}
                    onChange={(e) => setForm({ ...form, themeColor: e.target.value })}
                    className="h-9 w-14 cursor-pointer rounded border border-ink-600 bg-ink-900"
                  />
                  <input
                    className="input w-32 font-mono"
                    value={form.themeColor}
                    onChange={(e) => setForm({ ...form, themeColor: e.target.value })}
                  />
                  {heraldry?.color && (
                    <button type="button" className="text-xs text-brass-400 hover:text-brass-300" onClick={() => setForm({ ...form, themeColor: heraldry.color! })}>
                      Start from realm colour
                    </button>
                  )}
                </div>
              )}
            </div>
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
