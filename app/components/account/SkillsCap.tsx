'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { savePreferences } from '../../server/actions';
import { DEFAULT_SKILLS_LINES, DEFAULT_SKILLS_TERMS } from '../../lib/preferences';

/**
 * How much of their Technical Skills a tailored resume prints.
 *
 * Resumi's default unless they change it, and labelled as Resumi's. Their full
 * list is never touched by this — it only decides how big the subset on each
 * resume may be.
 */
export default function SkillsCap({ lines, terms }: { lines: number | null; terms: number | null }) {
  const router = useRouter();
  const custom = lines !== null || terms !== null;
  const [own, setOwn] = useState(custom);
  const [l, setL] = useState(lines ?? DEFAULT_SKILLS_LINES);
  const [t, setT] = useState(terms ?? DEFAULT_SKILLS_TERMS);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save(change: { skillsLines: number | null; skillsTerms: number | null }) {
    setFailed(null);
    startTransition(async () => {
      const result = await savePreferences(change);
      if (!result.saved) {
        setFailed(result.message ?? 'That could not be saved just now.');
        return;
      }
      router.refresh();
    });
  }

  const pill = (on: boolean) =>
    `flex flex-col gap-0.5 rounded border px-3.5 py-2.5 text-left transition disabled:opacity-60 ${
      on ? 'border-accent-line bg-accent-tint' : 'border-rule-field bg-ground-surface hover:border-ink-faint'
    }`;

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-pressed={!own}
        disabled={pending}
        onClick={() => {
          setOwn(false);
          save({ skillsLines: null, skillsTerms: null });
        }}
        className={pill(!own)}
      >
        <span className="text-[14px] text-ink">
          Resumi&rsquo;s default — {DEFAULT_SKILLS_LINES} lines, about {DEFAULT_SKILLS_TERMS} skills
        </span>
        <span className="text-[12px] text-ink-muted">Short enough that a recruiter reads it rather than skims it.</span>
      </button>

      <div className={pill(own)}>
        <button
          type="button"
          aria-pressed={own}
          disabled={pending}
          onClick={() => {
            setOwn(true);
            save({ skillsLines: l, skillsTerms: t });
          }}
          className="text-left text-[14px] text-ink"
        >
          My own
        </button>
        {own ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-prose">
            <label htmlFor="skills-lines">Up to</label>
            <select
              id="skills-lines"
              value={l}
              disabled={pending}
              onChange={(e) => {
                const next = Number(e.target.value);
                setL(next);
                save({ skillsLines: next, skillsTerms: t });
              }}
              className="rounded border border-rule-field bg-ground-surface px-2 py-1"
            >
              {[2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <label htmlFor="skills-terms">lines and</label>
            <select
              id="skills-terms"
              value={t}
              disabled={pending}
              onChange={(e) => {
                const next = Number(e.target.value);
                setT(next);
                save({ skillsLines: l, skillsTerms: next });
              }}
              className="rounded border border-rule-field bg-ground-surface px-2 py-1"
            >
              {[12, 16, 20, 24, 30, 36, 40].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <span>skills</span>
          </div>
        ) : null}
      </div>

      {failed ? <p className="text-[12.5px] text-flag">{failed}</p> : null}
    </div>
  );
}
