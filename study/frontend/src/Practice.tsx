import { useEffect, useRef, useState } from 'react';
import { TranslationPanel, TranslationText, type Selection, type TranslationData } from './Translation';

type Chapter = { id: string; order: number; title: string; total: number; new: number; due: number };
type Card = { id: string; chapter_id: string; topic: string; question: string; options: string[] };
type Overview = { chapters: Chapter[]; desired_retention: number };
type Stats = { total: number; correct: number; incorrect: number; with_translation: number;
  grades: Record<string, number>; breakdown: Record<string, number>;
  events: { reviewed_at: string; correct: number; translation_used: number;
    suggested_grade: number; final_grade: number; kind: string }[] };
type Check = { correct: boolean; correct_option: number };
type Extra = { cards: Card[]; fallback: Card[]; count: number; fallback_count: number };

function PageControls({ target, reset }: { target: string; reset: unknown }) {
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(1);
  useEffect(() => {
    const element = document.querySelector<HTMLElement>(target);
    if (!element) return;
    const update = () => { setCount(Math.max(1, Math.ceil((element.scrollHeight - 24) / Math.max(1, element.clientHeight - 24)))); setPage(0); element.scrollTop = 0; };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    update();
    return () => observer.disconnect();
  }, [target, reset]);
  const move = (value: number) => {
    const element = document.querySelector<HTMLElement>(target);
    if (element) element.scrollTop = value * Math.max(1, element.clientHeight - 24);
    setPage(value);
  };
  return <div className="practice-pages" hidden={count <= 1}>
    <button className="btn" disabled={!page} onClick={() => move(page - 1)} aria-label="Föregående textsida">←</button>
    <span>{page + 1} / {count}</span>
    <button className="btn" disabled={page >= count - 1} onClick={() => move(page + 1)} aria-label="Nästa textsida">→</button>
  </div>;
}

const grades = ['Again', 'Hard', 'Good', 'Easy'];
const noTranslation: TranslationData = { available: false, language: 'ru', records: {} };

function ChapterCard({ chapter }: { chapter: Chapter }) {
  const status = chapter.due > 0 ? 'due' : chapter.new > 0 ? 'new' :
    chapter.total > 0 ? 'clear' : 'empty';
  const label = { due: 'Repetera först', new: 'Nya kort', clear: 'Klart för nu', empty: 'Inga kort' }[status];
  return <a href={'#/practice/' + chapter.id} className={'card practice-chapter h-100 practice-chapter-' + status}>
    <div className="card-body">
      <div className="practice-chapter-heading">
        <span className="eyebrow">KAPITEL {chapter.order}</span>
        <span className="practice-chapter-state">{label}</span>
      </div>
      <h2>{chapter.title}</h2>
      <strong className="practice-chapter-total">{chapter.new + chapter.due} kort att öva</strong>
      <p className="practice-chapter-counts small mb-0">
        <span className={chapter.new > 0 ? 'practice-count-new' : undefined}><b>{chapter.new}</b> nya</span>
        <span className={chapter.due > 0 ? 'practice-count-due' : undefined}><b>{chapter.due}</b> att repetera</span>
        <span>{chapter.total} totalt</span>
      </p>
    </div>
  </a>;
}

async function call<T>(path: string, method = 'GET', body?: object, username?: string): Promise<T> {
  const headers: Record<string, string> = method === 'GET' ? {} :
    { 'Content-Type': 'application/json', 'X-Study-Request': '1' };
  if (username) headers['X-Study-User'] = username;
  const response = await fetch(path, { method, headers, credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Kunde inte hämta information.');
  }
  return response.json() as Promise<T>;
}
function shuffled<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function Practice({ chapterId, username, openLogin }: {
  chapterId?: string; username: string | null; openLogin: () => void;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [queue, setQueue] = useState<Card[]>([]);
  const [current, setCurrent] = useState<Card | null>(null);
  // Display positions map to the original indices used by translations, checks and reviews.
  const [optionOrder, setOptionOrder] = useState<number[]>([]);
  const [started, setStarted] = useState(false);
  const [completed, setCompleted] = useState<string[]>([]);
  const [choice, setChoice] = useState<number | null>(null);
  const [showAllAnswers, setShowAllAnswers] = useState(false);
  const [feedback, setFeedback] = useState<Check | null>(null);
  const [grade, setGrade] = useState(3);
  const [hint, setHint] = useState(false);
  const [kind, setKind] = useState('normal');
  const [eventId, setEventId] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [extraThreshold, setExtraThreshold] = useState(0.9);
  const [extra, setExtra] = useState<Extra | null>(null);
  const [extraOpen, setExtraOpen] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [translations, setTranslations] = useState<TranslationData>(noTranslation);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1001px)').matches);
  const lastWord = useRef<HTMLButtonElement | null>(null);
  const cardViewport = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1001px)');
    const update = (event: MediaQueryListEvent) => setDesktop(event.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!desktop) return;
    if (feedback) cardViewport.current?.querySelector('.is-correct')?.scrollIntoView({ block: 'nearest' });
    else cardViewport.current?.scrollTo(0, 0);
  }, [desktop, feedback, current?.id]);

  useEffect(() => {
    if (!username) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    call<Overview>('/api/practice/overview', 'GET', undefined, username).then(result => {
      if (!active) return;
      setOverview(result);
      setExtraThreshold(result.desired_retention);
    }).catch(e => { if (active) setError((e as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [username]);

  useEffect(() => {
    if (!current) { setTranslations(noTranslation); setSelection(null); return; }
    let active = true;
    setTranslations(noTranslation); setSelection(null); setStats(null); setStatsOpen(false);
    call<TranslationData>('/api/practice/chapters/' + current.chapter_id +
      '/cards/' + current.id + '/translation').then(data => {
      if (active) setTranslations(data);
    }).catch(() => { if (active) setTranslations(noTranslation); });
    return () => { active = false; };
  }, [current?.id]);

  useEffect(() => {
    if (!extraOpen || !chapterId || !username) return;
    let active = true;
    const timer = window.setTimeout(() => call<Extra>(
      '/api/practice/chapters/' + chapterId + '/extra', 'POST',
      { threshold: extraThreshold, excluded_ids: [...new Set(completed)] }, username
    ).then(result => { if (active) setExtra(result); })
      .catch(e => { if (active) setError((e as Error).message); }), 150);
    return () => { active = false; window.clearTimeout(timer); };
  }, [extraOpen, chapterId, extraThreshold, username, completed.length]);

  const show = (card: Card, reason: string) => {
    setOptionOrder(shuffled(card.options.map((_, index) => index)));
    setShowAllAnswers(false); setCurrent(card); setKind(reason); setFeedback(null); setChoice(null);
    setHint(false); setGrade(3); setEventId(crypto.randomUUID().replaceAll('-', ''));
  };
  const start = async () => {
    if (!chapterId || !username) return;
    setBusy(true); setError('');
    try {
      const result = await call<{cards: Card[]}>(
        '/api/practice/chapters/' + chapterId + '/queue', 'GET', undefined, username);
      const cards = shuffled(result.cards);
      setQueue(cards.slice(1)); setCompleted([]); setStarted(true);
      if (cards[0]) show(cards[0], 'normal');
      else setCurrent(null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const answer = async (option: number) => {
    if (!current || !username || choice !== null || busy) return;
    setChoice(option); setError('');
    try {
      const result = await call<Check>('/api/practice/chapters/' + current.chapter_id +
        '/cards/' + current.id + '/check', 'POST', { option }, username);
      setFeedback(result);
      setGrade(result.correct ? (hint ? 2 : 3) : 1);
    } catch (e) { setChoice(null); setError((e as Error).message); }
  };
  const next = async () => {
    if (!current || !feedback || choice === null || !username || busy) return;
    setBusy(true); setError('');
    try {
      await call('/api/practice/chapters/' + current.chapter_id + '/review', 'POST',
        { event_id: eventId, card_id: current.id, option: choice, grade,
          translation_used: hint, kind }, username);
      setCompleted(previous => [...previous, current.id]);
      const remaining = [...queue];
      if (grade === 1 && completed.filter(id => id === current.id).length < 2)
        remaining.splice(Math.min(3, remaining.length), 0, current);
      const following = remaining.shift();
      setQueue(remaining);
      if (following) show(following, following.id === current.id ||
        completed.includes(following.id) ? 'retry' : kind === 'extra' ? 'extra' : 'normal');
      else { setCurrent(null); setExtra(null); setExtraOpen(false); }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (!current || !username) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey ||
          event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
          target.closest('input, textarea, select, [role="textbox"], [role="dialog"], dialog'))) return;
      const number = /^[1-4]$/.test(event.key) ? Number(event.key) : null;
      if (number === null && (event.key !== 'Enter' || !feedback)) return;
      // Consume repeats as well, so a held key cannot grade or advance another card.
      event.preventDefault();
      if (event.repeat || busy) return;
      if (number !== null) {
        if (feedback) setGrade(number);
        else if (choice === null) void answer(optionOrder[number - 1]);
      } else void next();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });
  const startExtra = (cards: Card[]) => {
    const sorted = shuffled(cards);
    setQueue(sorted.slice(1)); setExtraOpen(false); setExtra(null);
    if (sorted[0]) show(sorted[0], 'extra');
  };
  useEffect(() => {
    if (!current) return;
    document.body.classList.add('practice-active');
    return () => document.body.classList.remove('practice-active');
  }, [current]);

  const chooseWord = (value: Selection, button: HTMLButtonElement) => {
    lastWord.current = button; setSelection(value);
    if (choice === null) setHint(true);
  };
  const closeTranslation = () => { setSelection(null); lastWord.current?.focus({preventScroll: true}); };
  const translated = (key: string, text: string) => <TranslationText text={text}
    record={translations.records[key]} selection={selection} onSelect={chooseWord} />;
  const showStats = async () => {
    if (!current || !username) return;
    setStatsOpen(!statsOpen);
    if (!statsOpen) {
      try { setStats(await call<Stats>('/api/practice/cards/' + current.id + '/stats')); }
      catch (e) { setError((e as Error).message); }
    }
  };
  const feedbackNotice = feedback && <div className={'practice-feedback ' +
    (feedback.correct ? 'is-correct' : 'is-wrong')} role="status">
    {feedback.correct ? 'Rätt svar!' :
      'Inte riktigt. Rätt svar: ' + String.fromCharCode(65 + optionOrder.indexOf(feedback.correct_option))}
    <button className="btn practice-show-answers" aria-expanded={showAllAnswers}
      aria-controls="practice-answer-options" onClick={() => setShowAllAnswers(value => !value)}>
      {showAllAnswers ? 'Visa färre svar' : 'Visa alla svar'}</button>
  </div>;
  if (!username) return <div className={"page practice-page" + (current ? " is-active" : "")}><h1>Öva med kort</h1>
    <p>Logga in för att spara dina svar och följa dina framsteg.</p>
    <button className="btn btn-primary" onClick={openLogin}>Logga in</button></div>;
  const chapter = overview?.chapters.find(c => c.id === chapterId);
  const pendingIds = new Set([...queue.map(card => card.id), ...(current ? [current.id] : [])]);
  const done = [...new Set(completed)].filter(id => !pendingIds.has(id)).length;
  const todo = pendingIds.size;
  const total = Math.max(chapter?.total ?? 0, done + todo);
  const outside = total - done - todo;
  const zones = [
    { key: 'done', count: done, label: 'Klara' },
    { key: 'todo', count: todo, label: 'Kvar i omgången' },
    { key: 'outside', count: outside, label: 'Utanför omgången' },
  ];
  const progress = <div className="practice-status">
    <div className="practice-progress-labels">{zones.map(zone =>
      <div key={zone.key}><i className={'practice-progress-' + zone.key} aria-hidden="true" />
        <strong>{zone.count}</strong><span>{zone.label}</span></div>)}</div>
    <div className="practice-progress-track" role="progressbar" aria-label="Kort i kapitlet"
      aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={done}
      aria-valuetext={done + ' klara, ' + todo + ' kvar i omgången, ' + outside + ' utanför omgången'}>
      {zones.map(zone => <span key={zone.key} className={'practice-progress-' + zone.key}
        style={{ width: (total ? zone.count / total * 100 : 0) + '%' }} />)}
    </div>
  </div>;
  return <div className={"page practice-page" + (current ? " is-active" : "")}>
    <div className="eyebrow">HOME­BREW · ÖVNING</div>
    {chapterId && <a className="practice-back" href="#/practice">← Alla kapitel</a>}
    <h1>{chapter?.title || 'Öva med kort'}</h1>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}
    {loading ? <div role="status">Hämtar kort…</div> : !chapterId ? <>
      <p className="page-intro">Välj ett kapitel. Alla nya och aktuella kort ingår, utan dagliga gränser.</p>
      <a className="btn btn-outline-primary" href="#/practice/settings">Kortinställningar</a>
      <p className="practice-priority-hint small mt-4 mb-0">Börja med kapitel märkta ”Repetera först”,
        fortsätt sedan med nya kort. ”Klart för nu” betyder att inga kort väntar just nu.</p>
      <div className="row g-3 mt-1">{overview?.chapters.map(c => <div className="col-sm-6 col-xl-4" key={c.id}>
        <ChapterCard chapter={c} /></div>)}</div>
    </> : !started ? <div className="card practice-start"><div className="card-body">
      <p>{chapter ? chapter.new + chapter.due : ''} kort att öva.</p>
      <button className="btn btn-primary" disabled={busy} onClick={() => void start()}>Starta övningen</button>
    </div></div> : current ? <div className={'practice-workspace' + (selection ? ' has-translation' : '')}>
      <div className={'practice-main' + (selection ? ' showing-translation' : '') + (statsOpen ? ' showing-stats' : '')}>
      <header className="practice-mobile-header"><a href="#/practice" aria-label="Till alla kapitel">←</a><span>Kapitel {chapter?.order}</span></header>
      {progress}
      <article className="card practice-question"><div className="card-body">
        <div ref={cardViewport} className={"practice-card-viewport" + (showAllAnswers ? " show-all-answers" : "")}><div className="practice-card-content"><div className="eyebrow">{current.topic}</div>
        <h2 lang="sv">{translated(current.id + ':q', current.question)}</h2>
        <div className="practice-options" id="practice-answer-options">{optionOrder.map((i, position) => {
          const cls = feedback && i === feedback.correct_option ? 'is-correct' :
            feedback && choice === i ? 'is-wrong' : '';
          return <div key={i} className={'practice-option ' + cls + (feedback && !showAllAnswers && choice !== i && feedback.correct_option !== i ? ' result-hidden' : '')}>
            <span className="practice-option-letter" aria-hidden="true">{String.fromCharCode(65 + position)}</span>
            <div className="practice-option-text" id={`answer-${position}`} lang="sv">
              {translated(current.id + ':a' + i, current.options[i])}</div>
            <button className="btn practice-answer" disabled={choice !== null} aria-pressed={choice === i}
              aria-label={`Välj svar ${String.fromCharCode(65 + position)}`} aria-describedby={`answer-${position}`}
              aria-keyshortcuts={String(position + 1)}
              title={`Välj svar ${String.fromCharCode(65 + position)} (${position + 1})`} onClick={() => void answer(i)}>
              <i className={'bi ' + (feedback && i === feedback.correct_option ? 'bi-check-lg' :
                feedback && choice === i ? 'bi-x-lg' : 'bi-arrow-right')} aria-hidden="true" />
            </button>
          </div>;
        })}</div>
        {!desktop && feedbackNotice}
        </div></div>
        {!desktop && !showAllAnswers && <PageControls target=".practice-card-viewport" reset={current.id + String(!!feedback)} />}
        {selection && <div className="practice-translation-space" aria-hidden="true" />}
        {feedback && <section className="practice-grading">
          {desktop && feedbackNotice}
          <p>Bedömning (du kan ändra den)</p>
          <div className="practice-grades" role="group" aria-label="FSRS-bedömning">
            {grades.map((name, i) => <button key={name}
              className={'btn practice-grade grade-' + i + (grade === i + 1 ? ' is-selected' : '')}
              aria-keyshortcuts={String(i + 1)} title={`${name} (${i + 1})`} disabled={busy}
              aria-pressed={grade === i + 1} onClick={() => setGrade(i + 1)}>{name}</button>)}
          </div>
          <div className="practice-actions">
            <button className="btn btn-link" onClick={() => void showStats()}>
              {statsOpen ? 'Dölj statistik' : 'Visa statistik'}</button>
            <button className="btn btn-primary" disabled={busy} aria-keyshortcuts="Enter"
              title="Nästa (Enter)" onClick={() => void next()}>
              {busy ? 'Sparar…' : 'Nästa →'}</button>
          </div>
        </section>}
      </div></article>
      {statsOpen && <section className="card practice-stats"><div className="card-body">
        <h3>Historik för det här kortet</h3>
        {!stats ? 'Hämtar statistik…' : <>
          <p>{stats.total} svar · {stats.correct} rätt · {stats.incorrect} fel ·
            {stats.with_translation} med översättning</p>
          <div className="practice-stat-grid">
            {Object.entries(stats.breakdown).map(([key, value]) =>
              <div key={key}><strong>{value}</strong><span>{key.replaceAll('_', ' ')}</span></div>)}
            {Object.entries(stats.grades).map(([key, value]) =>
              <div key={key}><strong>{value}</strong><span>{key}</span></div>)}
          </div>
          <ol className="practice-history">{stats.events.map((item, i) => <li key={i}>
            {new Date(item.reviewed_at).toLocaleString()} · {item.correct ? 'Rätt' : 'Fel'} ·
            {item.translation_used ? ' med översättning' : ' utan översättning'} ·
            {grades[item.final_grade - 1]}
            {item.suggested_grade !== item.final_grade ? ' (ändrad)' : ''}
          </li>)}</ol>
        </>}
      </div></section>}
      </div>
      {selection && <div className="practice-translation-view">
        <button className="btn practice-translation-back" onClick={closeTranslation}>← Tillbaka till kortet</button>
        <TranslationPanel selection={selection} onClose={closeTranslation} />
        {!desktop && <PageControls target=".practice-translation-view .translation-panel" reset={selection} />}
      </div>}
    </div> : <section className="card practice-finished"><div className="card-body">
      {progress}
      <h2>Klart för den här gången!</h2>
      <p>Du har gått igenom korten som var redo att övas.</p>
      <button className="btn btn-outline-primary"
        onClick={() => { setExtraOpen(!extraOpen); setExtra(null); }}>Jag vill öva mer</button>
      {extraOpen && <div className="practice-extra">
        <label htmlFor="extra-threshold">Tillfällig extra övning: {Math.round(extraThreshold * 100)}%</label>
        <input id="extra-threshold" type="range" min={Math.round((overview?.desired_retention || 0.9) * 100)}
          max="99" step="1" value={Math.round(extraThreshold * 100)}
          onChange={e => setExtraThreshold(Number(e.target.value) / 100)} />
        <p className="small text-muted">Denna gräns ändrar inte din vanliga inställning.</p>
        {extra ? <>
          <p>{extra.count} extra kort tillgängliga.</p>
          {extra.count > 0 && <button className="btn btn-primary"
            onClick={() => startExtra(extra.cards)}>Öva {extra.count} kort</button>}
          {extra.count === 0 && extra.fallback_count > 0 && <>
            <p>Inga kort matchade. Du kan repetera de närmast schemalagda korten.</p>
            <button className="btn btn-primary" onClick={() => startExtra(extra.fallback)}>
              Öva nästa {extra.fallback_count} kort</button>
          </>}
          {!extra.count && !extra.fallback_count &&
            <p>Inga fler kort är tillgängliga just nu.</p>}
        </> : <p>Letar efter extra kort…</p>}
      </div>}
    </div></section>}
  </div>;
}


type ChapterSetting = { id: string; title: string; default: number; minimum: number; counts: number[] };
type PracticeSettings = { desired_retention: number; chapters: ChapterSetting[] };

export function CardSettings({ username, openLogin }: {
  username: string | null; openLogin: () => void;
}) {
  const [saved, setSaved] = useState<PracticeSettings | null>(null);
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [retention, setRetention] = useState(0.9);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!username) return;
    let active = true;
    call<PracticeSettings>('/api/practice/settings', 'GET', undefined, username)
      .then(settings => {
        if (active) { setSaved(settings); setRetention(settings.desired_retention); }
      })
      .catch(e => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [username]);

  function setMinimum(chapter: ChapterSetting, minimum: number) {
    setEdits(previous => {
      const next = { ...previous };
      if (minimum === chapter.minimum) delete next[chapter.id];
      else next[chapter.id] = minimum;
      return next;
    });
    setMessage('');
  }

  async function save() {
    if (!username || saving || saved === null) return;
    setSaving(true);
    setError('');
    try {
      const changes = retention === saved.desired_retention ? {} : { desired_retention: retention };
      const result = await call<PracticeSettings>('/api/practice/settings', 'PATCH',
        { ...changes, thresholds: edits }, username);
      setSaved(result);
      setRetention(result.desired_retention);
      setEdits({});
      setMessage('Inställningen har sparats.');
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }

  return <div className="page practice-page">
    <a className="practice-back" href="#/practice">← Alla kapitel</a>
    <h1>Kortinställningar</h1>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}
    {!username ? <>
      <p>Logga in för att ändra dina kortinställningar.</p>
      <button className="btn btn-primary" onClick={openLogin}>Logga in</button>
    </> : saved === null ? (!error && <p role="status">Hämtar inställningar…</p>) :
      <>
      <section className="card practice-settings"><div className="card-body">
        <h2>Önskad minnesnivå</h2>
        <label htmlFor="retention">FSRS: {Math.round(retention * 100)}%</label>
        <input id="retention" type="range" min="70" max="99" step="1"
          value={Math.round(retention * 100)}
          disabled={saving} aria-valuetext={Math.round(retention * 100) + "%"}
          onChange={e => { setRetention(Number(e.target.value) / 100); setMessage(''); }} />
        <p className="small text-muted">Högre nivå ger tätare repetitioner. Ändringen gäller framtida svar.</p>
      </div></section>
      <section className="card practice-settings chapter-thresholds mt-3"><div className="card-body">
        <h2>Poänggräns per kapitel</h2>
        <p className="small text-muted">Kort med minst den valda poängen ingår i din övning.</p>
        {saved.chapters.map((chapter, index) => {
          const value = edits[chapter.id] ?? chapter.minimum;
          const cardCount = `${chapter.counts[value]} av ${chapter.counts[0]} kort`;
          return <div key={chapter.id} className="threshold-row">
            <label htmlFor={chapter.id} title={chapter.title}>{index + 1}. {chapter.title}</label>
            <input id={chapter.id} type="range" min="0" max={chapter.counts.length - 1} step="1"
              list={chapter.id + '-default'} value={value} aria-valuetext={value + ' poäng · ' + cardCount} disabled={saving}
              aria-describedby={chapter.id + '-description'}
              onChange={event => setMinimum(chapter, Number(event.target.value))} />
            <datalist id={chapter.id + '-default'}><option value={chapter.default} /></datalist>
            <span className="threshold-value">{value} p · {cardCount}</span>
            <button type="button" className="threshold-default" disabled={saving || value === chapter.default}
              aria-label={'Återställ kapitel ' + (index + 1) + ' till standard'}
              title={'Återställ till ' + chapter.default + ' poäng'}
              onClick={() => setMinimum(chapter, chapter.default)}>
              <i className="bi bi-arrow-counterclockwise" aria-hidden="true" /> Std {chapter.default} p · {chapter.counts[chapter.default]} kort
            </button>
            <span className="visually-hidden" id={chapter.id + '-description'}>Standard: {chapter.default} poäng · {chapter.counts[chapter.default]} kort</span>
          </div>;
        })}
      </div></section>
      <div className="mt-3">
        <button className="btn btn-primary" disabled={saving ||
          (retention === saved.desired_retention && Object.keys(edits).length === 0)} onClick={() => void save()}>
          {saving ? 'Sparar…' : 'Spara inställning'}</button>
        <span className="ms-2 small" role="status">{message}</span>
      </div>
      </>
    }
  </div>;
}
