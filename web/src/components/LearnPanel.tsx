import { useMemo, useState } from 'react'
import { Sheet } from './Sheet'
import { CURRICULUM, type Lesson, type Track } from '../lib/curriculum'
import { renderMarkdown } from '../lib/markdown'

const KEY = 'backcountry.learn.v1'
type Progress = Record<string, { done: boolean; score?: number }>
const loadProgress = (): Progress => JSON.parse(localStorage.getItem(KEY) || '{}')

function QuizView({ lesson, onPass }: { lesson: Lesson; onPass: (score: number) => void }) {
  const [picked, setPicked] = useState<(number | null)[]>(lesson.quiz.map(() => null))
  const [checked, setChecked] = useState(false)
  const score = picked.filter((p, i) => p === lesson.quiz[i].answer).length
  return (
    <div className="quiz">
      <h3>Check yourself</h3>
      {lesson.quiz.map((q, i) => (
        <div key={i} className="q">
          <p><b>{i + 1}. {q.q}</b></p>
          {q.options.map((o, j) => {
            const state = checked ? (j === q.answer ? 'right' : picked[i] === j ? 'wrong' : '') : picked[i] === j ? 'sel' : ''
            return (
              <button key={j} className={`opt ${state}`} disabled={checked}
                onClick={() => setPicked(picked.map((p, k) => (k === i ? j : p)))}>{o}</button>
            )
          })}
          {checked && <p className="why">{q.why}</p>}
        </div>
      ))}
      {!checked ? (
        <div className="stack">
          <button className="primary" disabled={picked.includes(null)} onClick={() => { setChecked(true); if (score === lesson.quiz.length) onPass(score) }}>Check answers</button>
        </div>
      ) : (
        <p><b>{score}/{lesson.quiz.length}</b>{score === lesson.quiz.length ? ': lesson complete ✓' : '. Read the explanations, then try again.'}
          {score < lesson.quiz.length && <button className="link" onClick={() => { setChecked(false); setPicked(lesson.quiz.map(() => null)) }}> Retry</button>}
        </p>
      )}
    </div>
  )
}

export function LearnPanel({ onClose }: { onClose: () => void }) {
  const [progress, setProgress] = useState<Progress>(loadProgress)
  const [open, setOpen] = useState<{ track: Track; i: number } | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const mark = (id: string, v: Progress[string]) => {
    const next = { ...progress, [id]: v }
    setProgress(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)); setSaveFailed(false) } catch { setSaveFailed(true) }
  }
  const html = useMemo(() => (open ? renderMarkdown(open.track.lessons[open.i].body) : ''), [open])

  if (open) {
    const { track, i } = open
    const l = track.lessons[i]
    const next = track.lessons[i + 1]
    return (
      <Sheet title={l.title} onClose={() => { setOpen(null); onClose() }}>
        <button className="link" onClick={() => setOpen(null)}>← {track.title}</button>
        <p className="muted">Lesson {i + 1} of {track.lessons.length} · about {l.minutes} min</p>
        {l.outline && <div className="callout">Outline only: the full lesson is still being written. Use the sources below meanwhile.</div>}
        {l.goals.length > 0 && <ul className="goals">{l.goals.map((g) => <li key={g}>{g}</li>)}</ul>}
        <div className="lesson" dangerouslySetInnerHTML={{ __html: html }} />
        {l.drill && <div className="drill"><b>Field drill:</b> {l.drill}</div>}
        {l.quiz.length > 0
          ? <QuizView key={l.id} lesson={l} onPass={(score) => mark(l.id, { done: true, score })} />
          : !l.outline && <div className="stack"><button onClick={() => mark(l.id, { done: true })}>Mark as done</button></div>}
        {saveFailed && <div className="callout" role="status">Your lesson progress didn’t save, so the tick will be gone when you close Learn. Your phone may be out of space.</div>}
        <details className="howto">
          <summary>Sources</summary>
          <ul className="sources">{l.sources.map((s) => <li key={s}>{s}</li>)}</ul>
        </details>
        {next && <div className="stack"><button onClick={() => setOpen({ track, i: i + 1 })}>Next: {next.title} →</button></div>}
      </Sheet>
    )
  }

  return (
    <Sheet title="Learn" onClose={onClose}>
      <p className="muted">An evidence-based path from first tour to ski mountaineer. Every lesson cites its sources. This is preparation, not a substitute for an avalanche course and time with experienced partners.</p>
      {CURRICULUM.map((t) => {
        const done = t.lessons.filter((l) => progress[l.id]?.done).length
        const real = t.lessons.filter((l) => !l.outline).length
        return (
          <div key={t.id} className={`track ${t.id === 'first' ? 'first' : ''}`}>
            <div className="track-head">
              <b>{t.title}</b>
              <span className="muted">{real ? `${done}/${real} done` : 'outline'}</span>
            </div>
            <p className="muted">{t.blurb}</p>
            {real > 0 && <div className="progress"><div style={{ width: `${(100 * done) / real}%` }} /></div>}
            {t.lessons.map((l, i) => (
              <button key={l.id} className="lesson-item" onClick={() => setOpen({ track: t, i })}>
                <span className={`check ${progress[l.id]?.done ? 'on' : ''}`}>{progress[l.id]?.done ? '✓' : i + 1}</span>
                <span>{l.title}{l.outline ? <span className="muted"> (outline)</span> : <span className="muted"> · {l.minutes} min</span>}</span>
              </button>
            ))}
          </div>
        )
      })}
    </Sheet>
  )
}
