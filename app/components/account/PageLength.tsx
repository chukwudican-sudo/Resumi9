'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { savePageChoice, savePreferences } from '../../server/actions';
import type { PageLimitSetting, PageLimitSource } from '../../lib/preferences';

/**
 * How long a resume may run, decided here and nowhere else.
 *
 * Settings are the one place that decides. A rule written before settings
 * existed is honoured until the person chooses here — and this block says so,
 * by name, rather than leaving them to discover which of two places won. When
 * a rule and the setting disagree, both are shown and they pick.
 *
 * Saves on choice, like the language picker: one field, exclusive options, and
 * the previous value goes back if the write does not land.
 */
export default function PageLength({
  setting,
  source,
  inForce,
  rule,
  conflict,
  thinChoice,
}: {
  /** What they chose here, or null if they never have. */
  setting: PageLimitSetting | null;
  source: PageLimitSource;
  /** "one page", "2 pages", "no page limit" — the limit actually applied. */
  inForce: string;
  /** Their own page rule, if one sets a count. */
  rule: { text: string; pages: number } | null;
  conflict: boolean;
  /** What they chose when the limit and the detail could not both be had. */
  thinChoice: 'thin' | 'depth' | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState<PageLimitSetting | null>(setting);
  const [choice, setChoice] = useState(thinChoice);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function choose(next: PageLimitSetting) {
    if (next === value) return;
    const previous = value;
    setValue(next);
    setFailed(null);
    startTransition(async () => {
      const result = await savePreferences({ pageLimit: next });
      if (!result.saved) {
        setValue(previous);
        setFailed(result.message ?? 'That could not be saved just now.');
        return;
      }
      router.refresh();
    });
  }

  function chooseThin(next: 'thin' | 'depth' | null) {
    if (next === choice) return;
    const previous = choice;
    setChoice(next);
    setFailed(null);
    startTransition(async () => {
      const result = await savePageChoice(next);
      if (!result.saved) {
        setChoice(previous);
        setFailed(result.message ?? 'That could not be saved just now.');
        return;
      }
      router.refresh();
    });
  }

  const options: { value: PageLimitSetting; label: string; note?: string }[] = [
    { value: 'default', label: "Resumi's default — 2 pages", note: 'What Resumi uses for anybody who has not chosen.' },
    { value: 1, label: 'One page' },
    { value: 2, label: 'Two pages' },
    { value: 3, label: 'Three pages' },
    { value: 'none', label: 'No limit', note: 'Nothing is cut to fit a page count.' },
  ];

  return (
    <div className="flex flex-col gap-3">
      {/* What is in force right now, and why — said before anything is chosen. */}
      <p className="text-[13px] leading-relaxed text-ink-prose">
        In use now: <span className="text-ink">{inForce}</span>
        {source === 'rule' && rule ? (
          <>
            {' '}
            — from your rule <span className="text-ink">&ldquo;{rule.text}&rdquo;</span>. Choose below to decide it
            here instead.
          </>
        ) : source === 'default' && value !== 'default' ? (
          <> — Resumi&rsquo;s default, because you have not chosen.</>
        ) : null}
      </p>

      {conflict && rule ? (
        <div className="rounded border border-flag-line bg-flag-wash px-3.5 py-3 text-[12.5px] leading-relaxed text-flag-ink">
          Your rule <span className="text-ink">&ldquo;{rule.text}&rdquo;</span> asks for{' '}
          {rule.pages === 1 ? 'one page' : `${rule.pages} pages`}, and this setting says {inForce}. Resumi is using
          this setting. Which do you want?
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => choose(rule.pages as PageLimitSetting)}
              disabled={pending}
              className="rounded border border-rule-field bg-ground-surface px-3 py-1.5 text-[12.5px] text-ink-prose transition hover:border-accent hover:text-accent disabled:opacity-60"
            >
              {rule.pages === 1 ? 'One page' : `${rule.pages} pages`}, as my rule says
            </button>
            <span className="self-center text-[12px] text-ink-muted">or keep {inForce} — nothing to press.</span>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        {options.map((option) => {
          const on = value === option.value;
          return (
            <button
              key={String(option.value)}
              type="button"
              onClick={() => choose(option.value)}
              disabled={pending}
              aria-pressed={on}
              className={`flex items-center justify-between gap-4 rounded border px-3.5 py-2.5 text-left transition disabled:opacity-60 ${
                on ? 'border-accent-line bg-accent-tint' : 'border-rule-field bg-ground-surface hover:border-ink-faint'
              }`}
            >
              <span className="flex flex-col gap-0.5">
                <span className="text-[14px] text-ink">{option.label}</span>
                {option.note ? <span className="text-[12px] text-ink-muted">{option.note}</span> : null}
              </span>
            </button>
          );
        })}
      </div>

      {/*
        * The other half of a page limit, and the only place to change it.
        *
        * Offered on a resume the first time the limit and the detail cannot
        * both be had, and remembered. Without this somebody who pressed one of
        * those buttons once could never take it back.
        */}
      {value !== 'none' ? (
        <div className="mt-2 flex flex-col gap-1.5">
          <p className="text-[12.5px] leading-relaxed text-ink-muted">
            When your limit can only be met by cutting every entry to one line:
          </p>
          {(
            [
              { value: null, label: 'Keep the detail, and ask me on the resume', note: 'What Resumi does until you choose.' },
              { value: 'depth', label: 'Keep the detail and run over — don\u2019t ask' },
              { value: 'thin', label: 'Hold the limit, however thin it gets' },
            ] as const
          ).map((option) => {
            const on = choice === option.value;
            return (
              <button
                key={String(option.value)}
                type="button"
                onClick={() => chooseThin(option.value)}
                disabled={pending}
                aria-pressed={on}
                className={`flex flex-col gap-0.5 rounded border px-3.5 py-2 text-left transition disabled:opacity-60 ${
                  on ? 'border-accent-line bg-accent-tint' : 'border-rule-field bg-ground-surface hover:border-ink-faint'
                }`}
              >
                <span className="text-[13.5px] text-ink">{option.label}</span>
                {'note' in option && option.note ? (
                  <span className="text-[12px] text-ink-muted">{option.note}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {failed ? <p className="text-[12.5px] text-flag">{failed}</p> : null}
    </div>
  );
}
