// The standalone Line Finder (published as a claude.ai artifact): the app's Finder screen with no
// server. A deck is one of the deck files the Finder knows, opened from its sample list or from a
// YDKE code the viewer pastes. Everything runs in the page: engine, deck files, workers, card art.

import { useCallback, useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import FinderTab from '../components/finder/FinderTab';
import { Btn, Fine } from '../components/finder/ui';
import { DECK_MANIFEST } from '../finder/deck/manifest';
import { matchDeckFile, type DeckList } from '../finder/deck/match';
import { parseYdke } from '../utils/ydke';
import { SAMPLE_YDKE } from './samples';

// In the order of SAMPLE_YDKE (the first opens by default), limited to decks the Finder has files for.
const DECKS = Object.keys(SAMPLE_YDKE).flatMap((id) => DECK_MANIFEST.filter((d) => d.id === id));
const LAST_KEY = 'finder_artifact_deck';
const pastedKey = (id: string) => `finder_artifact_list_${id}`;
// FinderTab keeps its setup per numeric deck id (in this browser only).
const storageId = (fileId: string) => 9000 + DECK_MANIFEST.findIndex((d) => d.id === fileId);

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => {
  try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage unavailable */ }
};
const toList = (code: string): DeckList => { const d = parseYdke(code); return { main: d.main, extra: d.extra }; };
const count = (rows: DeckList['main']) => rows.reduce((s, r) => s + r.count, 0);
const known = (id: string) => DECKS.some((d) => d.id === id);

function startDeck(): string {
  const hash = location.hash.slice(1);
  if (known(hash)) return hash;
  const last = read(LAST_KEY);
  return last && known(last) ? last : DECKS[0].id;
}

export default function FinderArtifact() {
  const [fileId, setFileId] = useState(startDeck);
  const [pasted, setPasted] = useState<string | null>(() => read(pastedKey(startDeck())));
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  const choose = useCallback((id: string) => {
    setFileId(id);
    setPasted(read(pastedKey(id)));
    write(LAST_KEY, id);
    if (location.hash.slice(1) !== id) history.replaceState(null, '', `#${id}`);
  }, []);

  useEffect(() => {
    const onHash = () => { const h = location.hash.slice(1); if (known(h)) choose(h); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [choose]);

  const deck = DECKS.find((d) => d.id === fileId) ?? DECKS[0];
  const list = useMemo(() => {
    try { return toList(pasted ?? SAMPLE_YDKE[deck.id]); } catch { return toList(SAMPLE_YDKE[deck.id]); }
  }, [pasted, deck.id]);

  const usePasted = () => {
    setError('');
    let candidate: DeckList;
    try { candidate = toList(draft); } catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    const match = matchDeckFile(candidate);
    if (!match || !known(match.fileId)) {
      setError(`The Finder doesn't know this deck. It knows ${DECKS.map((d) => d.name).join(', ')}.`);
      return;
    }
    write(pastedKey(match.fileId), draft.trim());
    choose(match.fileId);
    setPasted(draft.trim());
    setPasting(false);
    setDraft('');
  };

  const resetToSample = () => { write(pastedKey(deck.id), null); setPasted(null); };

  return (
    <div className="max-w-[1240px] mx-auto px-3 sm:px-5 pt-4 pb-6 space-y-3">
      <header className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-md-text leading-tight">Line Finder</h1>
          <p className="text-xs text-md-textSecondary">Combo lines for your opening hand, searched in your browser.</p>
        </div>
        <div role="group" aria-label="Deck" className="ml-auto flex flex-wrap gap-1 p-0.5 rounded-xl bg-md-surfaceAlt border border-md-border">
          {DECKS.map((d) => (
            <button key={d.id} type="button" onClick={() => choose(d.id)} aria-pressed={d.id === deck.id}
              className={clsx('press px-3 py-1.5 rounded-lg text-xs font-bold transition-colors',
                d.id === deck.id ? 'bg-md-blue/15 text-md-blue' : 'text-md-textMuted hover:text-md-text')}>
              {d.name}
            </button>
          ))}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Fine>
          {pasted ? 'Your list' : 'Sample list'}: {count(list.main)} main, {count(list.extra)} extra.
        </Fine>
        {pasted && <Btn quiet onClick={resetToSample}>Use the sample list</Btn>}
        <Btn quiet onClick={() => { setPasting((v) => !v); setError(''); }}>{pasting ? 'Cancel' : 'Paste your list (YDKE)'}</Btn>
      </div>

      {pasting && (
        <section className="p-3 rounded-xl bg-md-surface border border-md-border space-y-2">
          <label htmlFor="ydke" className="block text-xs font-bold text-md-text">Your deck's YDKE code</label>
          <textarea id="ydke" value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} autoFocus
            placeholder="ydke://…"
            className="w-full px-2 py-1.5 rounded-lg bg-md-surfaceAlt border border-md-border text-[13px] font-mono text-md-text break-all focus:outline-none focus:border-md-blue/50" />
          {error && <p className="text-xs text-md-red">{error}</p>}
          <div className="flex gap-2">
            <Btn primary disabled={!draft.trim()} onClick={usePasted}>Open in the Finder</Btn>
            <Fine>Cards the Finder doesn't know count as blanks.</Fine>
          </div>
        </section>
      )}

      <FinderTab
        key={`${deck.id}:${pasted ?? ''}`}
        deckId={storageId(deck.id)}
        deckName={deck.name}
        list={list}
        fromDevice={false}
        sidebarOffset={false}
      />

      <footer className="pt-2">
        <Fine>Unofficial fan tool, not affiliated with Konami. Card art from YGOPRODeck. Lines come from a search over simplified rules: check them in Master Duel.</Fine>
      </footer>
    </div>
  );
}
