// Persistent storage, practice streaks, session history, and per-note accuracy stats.
// Backward-compatible with v1.x localStorage keys.

import { prettyName } from './notes.js';

const MAX_HISTORY = 60;

export const DEFAULT_SETTINGS = {
  instrument: 'piano',
  autoRef: true,
  tolerance: 'normal',
  sensitivity: 'normal',
  solfege: true,
  challenge: false,
  bg3d: true,
  unlockAll: false,
};

export function createStore(storage = globalThis.localStorage) {
  return {
    get(key, fallback) {
      try {
        const raw = storage?.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        storage?.setItem(key, JSON.stringify(value));
      } catch {
        // Storage full or disabled; ignore gracefully.
      }
    },
    remove(key) {
      try { storage?.removeItem(key); } catch { /* ignore */ }
    },
  };
}

// Local calendar date key YYYY-MM-DD so daily streaks feel natural in the user's timezone.
export function dateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dayDiff(keyA, keyB) {
  const a = new Date(keyA + 'T12:00:00');
  const b = new Date(keyB + 'T12:00:00');
  return Math.round((b - a) / 86400000);
}

// Pure streak updater: given previous streak state and today's dateKey, returns updated streak.
export function updateStreakState(prev = { current: 0, best: 0, lastDay: null }, today = dateKey()) {
  if (prev.lastDay === today) {
    return { ...prev, current: Math.max(1, prev.current), best: Math.max(prev.best, prev.current, 1) };
  }
  const diff = prev.lastDay ? dayDiff(prev.lastDay, today) : null;
  const current = diff === 1 ? prev.current + 1 : 1;
  return {
    current,
    best: Math.max(prev.best ?? 0, current),
    lastDay: today,
  };
}

// Computes active streak display (0 if missed more than 1 day since last practice).
export function activeStreakCount(streak, today = dateKey()) {
  if (!streak?.lastDay) return 0;
  const diff = dayDiff(streak.lastDay, today);
  return diff <= 1 ? (streak.current ?? 0) : 0;
}

// Records a completed practice session (game round, scale, mirror line, or warmup)
// and updates per-note intonation averages and daily streak.
export function recordSession(store, entry, now = new Date()) {
  const today = dateKey(now);

  // 1. Streak
  const prevStreak = store.get('lori.streak', { current: 0, best: 0, lastDay: null });
  const nextStreak = updateStreakState(prevStreak, today);
  store.set('lori.streak', nextStreak);

  // 2. Session history
  const history = store.get('lori.history', []);
  history.unshift({
    t: now.getTime(),
    day: today,
    mode: entry.mode,           // 'level' | 'scale' | 'mirror' | 'warmup'
    title: entry.title,
    hit: entry.hit,
    total: entry.total,
    score: entry.score ?? null,
    stars: entry.stars ?? null,
    avgCents: entry.avgCents ?? null,
    avgTimeMs: entry.avgTimeMs ?? null,
  });
  if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
  store.set('lori.history', history);

  // 3. Per-note pitch accuracy map (keyed by pitch class name, e.g. 'C', 'F♯')
  if (Array.isArray(entry.results) && entry.results.length) {
    const noteStats = store.get('lori.noteStats', {});
    for (const r of entry.results) {
      const label = r.label ?? prettyName(r.midi);
      const cur = noteStats[label] ?? { hits: 0, misses: 0, centsSum: 0, centsCount: 0 };
      if (r.skipped) {
        cur.misses += 1;
      } else {
        cur.hits += 1;
        if (r.avgCents != null) {
          cur.centsSum += r.avgCents;
          cur.centsCount += 1;
        }
      }
      noteStats[label] = cur;
    }
    store.set('lori.noteStats', noteStats);
  }

  return { streak: nextStreak, history };
}

export function buildAnalyticsSummary(store, now = new Date()) {
  const today = dateKey(now);
  const streakObj = store.get('lori.streak', { current: 0, best: 0, lastDay: null });
  const history = store.get('lori.history', []);
  const noteStats = store.get('lori.noteStats', {});

  const totalSessions = history.length;
  const totalNotesHit = history.reduce((a, s) => a + (s.hit ?? 0), 0);
  const centsSessions = history.filter((s) => s.avgCents != null);
  const avgCents = centsSessions.length
    ? Math.round(centsSessions.reduce((a, s) => a + s.avgCents, 0) / centsSessions.length)
    : null;

  // Identify strongest & focus notes (requires >= 2 attempts).
  const rankedNotes = Object.entries(noteStats)
    .map(([label, st]) => {
      const attempts = st.hits + st.misses;
      const hitRate = attempts ? st.hits / attempts : 0;
      const cents = st.centsCount ? Math.round(st.centsSum / st.centsCount) : null;
      return { label, attempts, hitRate, cents, hits: st.hits };
    })
    .filter((n) => n.attempts >= 2);

  const strongest = rankedNotes
    .filter((n) => n.hits >= 1 && n.hitRate >= 0.75)
    .sort((a, b) => (b.hitRate - a.hitRate) || ((a.cents ?? 99) - (b.cents ?? 99)))
    .slice(0, 3);
  const strongestLabels = new Set(strongest.map((n) => n.label));
  const needsFocus = rankedNotes
    .filter((n) => !strongestLabels.has(n.label) && (n.hitRate < 0.85 || (n.cents != null && n.cents > 24)))
    .sort((a, b) => (a.hitRate - b.hitRate) || ((b.cents ?? 0) - (a.cents ?? 0)))
    .slice(0, 3);

  return {
    currentStreak: activeStreakCount(streakObj, today),
    bestStreak: streakObj.best ?? 0,
    totalSessions,
    totalNotesHit,
    avgCents,
    recent: history.slice(0, 8),
    strongest,
    needsFocus,
  };
}
