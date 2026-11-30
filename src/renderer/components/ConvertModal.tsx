import { useEffect, useRef, useState } from 'react';
import { GAMES } from '../../shared/games';
import type { Campaign, ConversionPreflight, ConverterFinishedEvent, ConverterOutputEvent } from '../../shared/types';
import { call, on } from '../lib/api';
import { Checks } from './Checks';
import { IconConvert, IconStop } from './Icons';
import { Modal } from './Modal';

type Phase = 'preflight' | 'running' | 'done';

/** Keep the on-screen console bounded; the full log is stored with the conversion run. */
const MAX_CONSOLE_CHARS = 400_000;

/** Append a chunk, merging with the previous one when it came from the same stream. */
function appendChunk(list: Line[], line: Line): Line[] {
  const last = list[list.length - 1];
  if (last && last.stream === line.stream) list[list.length - 1] = { ...last, text: last.text + line.text };
  else list.push(line);
  let total = list.reduce((n, l) => n + l.text.length, 0);
  while (total > MAX_CONSOLE_CHARS && list.length > 1) {
    total -= list[0].text.length;
    list.shift();
  }
  if (total > MAX_CONSOLE_CHARS) list[0] = { ...list[0], text: list[0].text.slice(total - MAX_CONSOLE_CHARS) };
  return list;
}

interface Line {
  stream: ConverterOutputEvent['stream'];
  text: string;
}

export function ConvertModal({
  campaign,
  onClose,
  onConverted,
  onOpenSettings,
}: {
  campaign: Campaign;
  onClose: () => void;
  onConverted: () => void;
  onOpenSettings: (managed: boolean) => void;
}) {
  // Snapshot the source game: the campaign prop changes once the conversion advances it.
  const [fromId] = useState(campaign.currentGame);
  const [pre, setPre] = useState<ConversionPreflight | null>(null);
  const [phase, setPhase] = useState<Phase>('preflight');
  const [newName, setNewName] = useState(campaign.countryName);
  const [newTag, setNewTag] = useState(campaign.countryTag);
  const [runId, setRunId] = useState<number | null>(null);
  const [result, setResult] = useState<ConverterFinishedEvent | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const buffer = useRef(new Map<number, Line[]>());
  const frame = useRef<number | null>(null);
  // Re-render at most once per animation frame no matter how chatty the converter is.
  const flush = () => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const id = runIdRef.current;
      if (id !== null) setLines([...(buffer.current.get(id) ?? [])]);
    });
  };
  const runIdRef = useRef<number | null>(null);
  const finishedRef = useRef(new Map<number, ConverterFinishedEvent>());
  const consoleRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    call('convert:preflight', campaign.id).then(setPre, (e) => setStartError(String(e.message)));
  }, [campaign.id]);

  useEffect(() => {
    const offOut = on('convert:output', (e) => {
      // Output can arrive before convert:start resolves, so buffer by run id.
      buffer.current.set(e.runId, appendChunk(buffer.current.get(e.runId) ?? [], { stream: e.stream, text: e.text }));
      if (runIdRef.current === e.runId) flush();
    });
    const offFin = on('convert:finished', (e) => {
      finishedRef.current.set(e.runId, e);
      if (runIdRef.current === e.runId) {
        setResult(e);
        setPhase('done');
        if (e.advanced) onConverted();
      }
    });
    return () => {
      offOut();
      offFin();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [onConverted]);

  // Auto-scroll only while the user is already at the bottom, so they can scroll back and read.
  const stick = useRef(true);
  useEffect(() => {
    const el = consoleRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const start = async () => {
    setStartError(null);
    setLines([]);
    setResult(null);
    setPhase('running');
    try {
      const { runId: id } = await call('convert:start', campaign.id, {
        newCountryName: newName.trim() || undefined,
        newCountryTag: newTag.trim() || undefined,
      });
      runIdRef.current = id;
      setRunId(id);
      setLines([...(buffer.current.get(id) ?? [])]);
      const fin = finishedRef.current.get(id);
      if (fin) {
        setResult(fin);
        setPhase('done');
        if (fin.advanced) onConverted();
      }
    } catch (e) {
      setStartError((e as Error).message);
      setPhase('preflight');
    }
  };

  const cancel = () => runId !== null && call('convert:cancel', runId);
  const from = GAMES[fromId];
  const to = pre && pre.toGame !== pre.fromGame ? GAMES[pre.toGame] : null;

  return (
    <Modal
      wide
      closable={phase !== 'running'}
      onClose={onClose}
      title={
        <span className="flex items-center gap-3">
          {from.shortName} <IconConvert className="text-brass-400" /> {to?.shortName ?? '—'}
        </span>
      }
      subtitle={to ? `Hand the realm from ${from.name} to ${to.name}` : 'End of the chain'}
      footer={
        phase === 'running' ? (
          <button className="btn-danger" onClick={cancel}>
            <IconStop size={14} /> Cancel conversion
          </button>
        ) : phase === 'done' ? (
          <>
            {!result?.success && (
              <button className="btn-secondary" onClick={() => setPhase('preflight')}>
                Back to checks
              </button>
            )}
            <button className={result?.success ? 'btn-primary' : 'btn-secondary'} onClick={onClose}>
              {result?.success ? 'Enter the new era' : 'Close'}
            </button>
          </>
        ) : (
          <>
            <button className="btn-ghost" onClick={() => onOpenSettings(!!pre?.managedName)}>
              {pre?.managedName ? 'Converter store' : 'Converter settings'}
            </button>
            <button className="btn-secondary" onClick={onClose}>
              Not yet
            </button>
            <button className="btn-primary" disabled={!pre?.canRun} onClick={start}>
              <IconConvert size={16} /> Run converter
            </button>
          </>
        )
      }
    >
      {phase === 'preflight' && (
        <div className="grid grid-cols-5 gap-6">
          <div className="col-span-3 space-y-4">
            <div className="panel-title">Pre-flight checks</div>
            {pre ? <Checks checks={pre.checks} /> : <div className="text-sm text-slate-500">Checking…</div>}
            {pre?.configPreview && (
              <details className="mt-4 rounded-lg border border-ink-700 bg-ink-950/60 p-3">
                <summary className="cursor-pointer text-sm text-slate-300">configuration.txt the launcher will write</summary>
                <pre className="selectable mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-slate-400">{pre.configPreview}</pre>
              </details>
            )}
            {pre?.command && (
              <div>
                <div className="label mt-4">Command</div>
                <pre className="selectable whitespace-pre-wrap break-all rounded-lg border border-ink-700 bg-ink-950 p-3 font-mono text-xs text-slate-300">
                  {pre.command}
                </pre>
                <div className="hint">Runs in {pre.cwd}</div>
              </div>
            )}
            {startError && <div className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">{startError}</div>}
          </div>
          <div className="col-span-2 space-y-4">
            <div className="panel-title">Identity in {to?.shortName ?? 'next game'}</div>
            <div>
              <label className="label">Country name</label>
              <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} />
            </div>
            <div>
              <label className="label">Country tag</label>
              <input className="input font-mono" value={newTag} onChange={(e) => setNewTag(e.target.value)} />
              <div className="hint">Converters often assign new tags. Leave as-is and the first scanned save will correct it.</div>
            </div>
            <div className="rounded-lg border border-ink-700 bg-ink-950/60 p-3 text-xs leading-relaxed text-slate-400">
              On success the current era is closed with its final stats, the campaign moves to{' '}
              <span className="text-slate-200">{to?.name ?? '—'}</span>, and any converter output mod is added to that game’s mod
              list. Nothing changes if the converter fails.
            </div>
          </div>
        </div>
      )}
      {phase !== 'preflight' && (
        <div className="space-y-3">
          {result && (
            <div
              className={`rounded-lg border p-3 text-sm ${
                result.success ? 'border-emerald-800 bg-emerald-950/40 text-emerald-200' : 'border-red-900 bg-red-950/40 text-red-200'
              }`}
            >
              <div className="font-medium">{result.success ? 'Conversion complete' : 'Conversion failed'}</div>
              <div className="selectable mt-0.5 text-xs opacity-90">{result.success ? result.summary : result.error}</div>
              {result.success && !campaign.currentSavePath && (
                <div className="mt-1 text-xs opacity-80">Start the new game with the converted mod enabled, save once, then scan it.</div>
              )}
            </div>
          )}
          <pre
            ref={consoleRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
            className="selectable h-[420px] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-ink-700 bg-black/80 p-3 font-mono text-[12px] leading-relaxed"
          >
            {lines.length === 0 && <span className="text-slate-600">Waiting for converter output…</span>}
            {lines.map((l, i) => (
              <span key={i} className={l.stream === 'stderr' ? 'text-red-300' : l.stream === 'system' ? 'text-brass-300' : 'text-slate-300'}>
                {l.text}
              </span>
            ))}
            {phase === 'running' && <span className="animate-pulse text-brass-400">▌</span>}
          </pre>
        </div>
      )}
    </Modal>
  );
}
