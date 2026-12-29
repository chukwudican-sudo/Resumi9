'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { keepCurrentSkills, restoreEarlierSkills, saveSectionContent, saveSkills } from '../../server/actions';
import { useUndo } from '../undo/UndoProvider';
import { useConfirm } from '../undo/ConfirmProvider';
import { joinLevel, levelOptions, splitLevel } from '../../lib/proficiency';
import { splitTerms, withoutAside } from '../../lib/names';
import SectionHeading from './SectionHeading';

export interface SkillGroup {
  category: string;
  items: string;
}

const SUGGESTED = ['Languages', 'Frameworks', 'Tools', 'Databases', 'Cloud'];

/** Whether this section is the kind where a level picker helps. */
function offersLevels(key: string, label: string): boolean {
  return key === 'languages' || /\blanguages?\b/i.test(label);
}

/**
 * Two boxes per row: a label and what goes with it.
 *
 * Skills is the section this was written for, and it is no longer the only one
 * that shape fits — a Languages section is "English / Native", which is the
 * same two boxes. It used to be hardwired to skills, so once Languages started
 * arriving as label-and-value the rail had two rows opening one form: clicking
 * Languages showed the skills and saved into them.
 */
/**
 * What of a list the database would actually keep.
 *
 * Save drops the empty rows before writing, so the screen and the stored copy
 * differ by whatever blank row is waiting to be typed into. Comparing the two
 * raw would report every untouched section as unsaved.
 */
export function keepableGroups(list: readonly SkillGroup[], isSkills: boolean): SkillGroup[] {
  return isSkills
    ? list.filter((r) => r.items.trim())
    : list.filter((r) => r.category.trim() || r.items.trim());
}

/**
 * Whether what is on screen is what the database holds, said in a word.
 *
 * This was a boolean that began false and only ever went true by saving in
 * THIS session, so a section saved last week read "Not saved yet" the moment
 * the page was reloaded — the app reporting its own memory as the state of
 * somebody's data, directly under a Save button, which is the one place a
 * wrong answer costs them an action.
 *
 * Pure and exported for the reason `buttonLabel` is: the bug was in the words,
 * the words are a function of two lists, and a test can hold both.
 */
export function savedState(at: {
  rows: readonly SkillGroup[];
  stored: readonly SkillGroup[];
  isSkills: boolean;
  pending: boolean;
}): string {
  if (at.pending) return 'Saving…';
  const mine = keepableGroups(at.rows, at.isSkills);
  const theirs = keepableGroups(at.stored, at.isSkills);
  // Nothing stored and nothing typed is neither saved nor unsaved.
  if (mine.length === 0 && theirs.length === 0) return '';
  return JSON.stringify(mine) === JSON.stringify(theirs) ? 'Saved' : 'Not saved yet';
}

/**
 * Where a skill arriving from the insights page goes.
 *
 * Into the blank row already waiting if there is one, rather than below it —
 * arriving to two empty boxes, one of them holding your term, reads as a
 * glitch. Null when they already list it, so pressing "I've used this" on
 * something you have does nothing rather than duplicating it.
 */
export function withAddedTerm(rows: readonly SkillGroup[], term: string): SkillGroup[] | null {
  const wanted = term.trim();
  if (!wanted) return null;
  const listed = rows.some((r) =>
    splitTerms(r.items ?? '').some((t) => withoutAside(t).toLowerCase() === wanted.toLowerCase()),
  );
  if (listed) return null;
  const blank = rows.findIndex((r) => !r.category.trim() && !r.items.trim());
  if (blank !== -1) {
    const next = [...rows];
    next[blank] = { ...next[blank], items: wanted };
    return next;
  }
  return [...rows, { category: '', items: wanted }];
}

export default function SkillsSection({
  sectionKey = 'skills',
  label = 'Skills',
  groups,
  addTerm,
  earlier,
  onSaved,
  onDirty,
}: {
  /** Which section this is editing. 'skills' saves to facts; anything else to its own row. */
  sectionKey?: string;
  label?: string;
  groups: SkillGroup[];
  /**
   * A skill the person has just said they have used, from the insights page.
   *
   * Put in a box, never saved on their behalf — "I've used this" is them
   * saying it, and Save is them confirming it.
   */
  addTerm?: string;
  /**
   * Their skills as they were before a past polish rewrote them, if a copy
   * was kept and differs from what they have now. Offered, never applied.
   */
  earlier?: { groups: SkillGroup[]; at: string } | null;
  onSaved: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const isSkills = sectionKey === 'skills';
  const levels = offersLevels(sectionKey, label);
  // An empty group, not one already named. Pre-filling the box with
  // "Languages" reads as a decision the app made about somebody's skills, and
  // the suggestion chips below already offer it without claiming it.
  const [rows, setRows] = useState<SkillGroup[]>(
    groups.length ? groups : [{ category: '', items: '' }],
  );
  const [pending, startTransition] = useTransition();
  /*
   * What of this list the database would actually keep.
   *
   * Save drops the empty rows before writing, so the screen and the stored
   * copy differ by whatever blank row is sitting at the bottom waiting to be
   * typed into. Comparing the two raw would report every untouched section as
   * unsaved. Defined once here and used by both the save and the line that
   * reports it, so they cannot disagree about what counts.
   */
  const keepable = (list: SkillGroup[]) => keepableGroups(list, isSkills);
  const { offer, dismiss } = useUndo();
  const ask = useConfirm();

  /*
   * Seeded once, and only if they do not already list it.
   *
   * Keyed on the term so arriving with a different one seeds that one too,
   * and guarded against re-seeding something they have since deleted in this
   * session — a row that reappears after you remove it is the app arguing.
   */
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    const term = (addTerm ?? '').trim();
    if (!isSkills || !term || seeded.current === term.toLowerCase()) return;
    seeded.current = term.toLowerCase();
    /*
     * Computed from `rows` rather than inside an updater.
     *
     * A flag set inside `setRows(prev => …)` and read on the next line is not
     * reliable: React may run the updater later, or twice. The effect runs
     * once per term, so the rows it can see are the rows it means.
     */
    const next = withAddedTerm(rows, term);
    if (!next) return;
    setRows(next);
    onDirty(true);
  }, [addTerm, isSkills]); // eslint-disable-line react-hooks/exhaustive-deps

  // The groups as the database holds them. See ProseSection for why this is a
  // ref rather than the prop, and ListSection for why it is compared by value:
  // this prop is rebuilt on every render, so watching the array itself would
  // reset the ref constantly and hand Undo the wrong step.
  const stored = useRef(groups);
  const groupsKey = JSON.stringify(groups);
  useEffect(() => { stored.current = groups; }, [groupsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Wrapped rather than reported at each call site: there are five ways to edit
  // this list and remembering at each of them is how one gets missed.
  //
  // This called itself instead of setRows, so every keystroke recursed until the
  // stack gave out and no edit ever reached state. The skills section could not
  // be used at all.
  const edit = (next: SkillGroup[]) => {
    // Typing makes the offer above stale — "Skills saved · Undo" standing while
    // new words go in would revert the save AND throw the new words away. One
    // offer, and it belongs to the last thing that happened.
    dismiss();
    onDirty(true);
    setRows(next);
  };

  // `edit` without the dismiss, for callers working from whatever is in state
  // right now rather than from a captured copy — an undo among them, which must
  // not take away the offer it is being run from.
  const editWith = (fn: (prev: SkillGroup[]) => SkillGroup[]) => {
    onDirty(true);
    setRows(fn);
  };

  /**
   * What is actually inside one of these rows.
   *
   * A row is not one thing. "Technical Skills: Python, SQL, R, Java, C++, Go"
   * is six, sitting behind a × the size of a full stop — which is the whole
   * argument for asking here and not asking on a bullet or a list line, where
   * the row IS the one thing and you are looking straight at it.
   *
   * A Languages row is the exception in the other direction: there the second
   * box holds a level rather than a list, so "English — Fluent" is one language
   * and counting commas in it would invent a number.
   */
  function contentsOf(row: SkillGroup): string[] {
    if (levels) return row.items.trim() ? [row.items.trim()] : [];
    return splitTerms(row.items);
  }

  /**
   * Taking a row out of the form.
   *
   * Asks first when there is something in it, and says what goes — the count is
   * the fact the × cannot show. Then offers it back anyway, because a
   * confirmation you clicked through is not a way back.
   *
   * Nothing is written here either way: the row only leaves the boxes until
   * Save. That is no comfort at all if it held six skills you spent a minute
   * typing, which is why the offer restores it locally, with no trip to the
   * server — what vanished from the screen is what comes back.
   *
   * And it puts back the ONE row, at its own position, rather than restoring
   * the list as it was. Restoring a snapshot looks equivalent and is not:
   * remove a row, type into another, then undo, and the snapshot throws away
   * what was just typed. Undo means "put that back", never "rewind everything".
   */
  async function removeRow(i: number) {
    const row = rows[i];
    const name = row.category.trim();
    const held = contentsOf(row);

    // An empty row goes without a word. It was added a moment ago and holds
    // nothing — asking about it would be the reflex click this exists to avoid.
    if (name || held.length) {
      const listed = held.slice(0, 10).join(', ') + (held.length > 10 ? '…' : '');
      const word = sectionKey === 'skills' ? 'skill' : 'item';
      const confirmed = await ask({
        title: `Remove ${name || 'this group'}?`,
        body:
          held.length > 1
            ? `${held.length} ${word}s go with it — ${listed}.`
            : held.length === 1
              ? `${listed} goes with it.`
              : undefined,
        action: 'Remove',
      });
      if (!confirmed) return;
    }

    edit(rows.filter((_, j) => j !== i));
    const named = name || row.items.trim();
    offer({
      message: named ? `${named} removed.` : 'Empty row removed.',
      undo: () => editWith((prev) => [...prev.slice(0, i), row, ...prev.slice(i)]),
    });
  }

  function save() {
    const before = stored.current;
    startTransition(async () => {
      // Skills with no items is an empty heading and worth dropping. A language
      // with no level is not — plenty of resumes list a language and stop, and
      // deleting the row because the second box is blank would be the app
      // discarding something somebody typed.
      const clean = keepable(rows);
      // Skills are facts, because the questions and the tailoring both read
      // them as facts. Every other label-and-value section is its own row.
      stored.current = clean;
      await (isSkills ? saveSkills(clean) : saveSectionContent(sectionKey, { groups: clean }));
      onSaved();
      onDirty(false);
      offer({
        message: `${label} saved.`,
        undo: async () => {
          stored.current = before;
          setRows(before.length ? before : [{ category: '', items: '' }]);
          await (isSkills
            ? saveSkills(before)
            : saveSectionContent(sectionKey, { groups: before }));
          onSaved();
        },
      });
    });
  }

  /*
   * Whether what is on screen is what the database holds.
   *
   * This was a boolean that began false and only ever went true by saving in
   * THIS session, so a section saved last week read "Not saved yet" the moment
   * the page was reloaded — the app reporting its own memory as the state of
   * somebody's data, under a Save button, which is the one place a wrong
   * answer costs them an action. Compared against the stored groups instead,
   * which is the question the line was always asking.
   *
   * `groups` is the prop, rebuilt on every render and refreshed by `onSaved`.
   * The Undo path needs a ref for the reason given above; a value comparison
   * does not, and the prop is the database copy.
   */
  const savedLabel = savedState({ rows, stored: groups, isSkills, pending });

  return (
    <div>
      <SectionHeading sectionKey={sectionKey} label={label} onRenamed={onSaved} />
      <p className="mt-2.5 text-[15px] leading-relaxed text-ink-prose">
        {isSkills ? (
          /*
            * This said "the ordering is not your problem", and it now is. A
            * tailored resume prints what the job asks for first and then goes
            * by the order here — the only signal there is for which skills
            * are someone's strongest — so the order is how they say it.
            */
          <>
            Grouped and comma separated. <span className="text-ink">List your strongest skills first in each
            group</span> &mdash; each tailored resume prints what the job asks for, then goes by your order
            when there isn&rsquo;t room for everything. Put everything you genuinely have: only a short
            selection goes on each resume, and this list is never changed for you.
          </>
        ) : levels ? (
          <>The language, how well you speak it, and a certificate if you have one.</>
        ) : (
          <>From your resume. A label on the left, what goes with it on the right.</>
        )}
      </p>

      {isSkills && earlier ? <EarlierSkills earlier={earlier} now={groups} /> : null}

      <div className="mt-7 flex flex-col gap-3">
        {rows.length === 0 ? (
          <p className="rounded border border-dashed border-rule-field px-4 py-6 text-center text-[13px] text-ink-faint">
            {levels ? 'No languages. This section will not print until you add one.'
                    : 'Nothing here. This section will not print until you add something.'}
          </p>
        ) : null}
        {rows.map((row, i) => (
          <div key={i} className="flex items-start gap-2">
            <input
              type="text"
              value={row.category}
              onChange={(e) => {
                const next = [...rows];
                next[i] = { ...row, category: e.target.value };
                edit(next);
              }}
              placeholder={levels ? 'English' : 'Languages'}
              className="w-[150px] shrink-0 rounded border border-rule-field bg-ground-surface px-3.5 py-3 text-[14.5px] outline-none transition placeholder:text-ink-ghost focus:border-accent"
            />
            {levels ? (
              // Two controls over one stored string.
              //
              // This was one type-in box with suggestions, and browsers filter
              // suggestions to what is already typed — so an imported "Basic
              // (test entry)" matched none of the six and the list opened
              // empty, which is to say the picker did not work at all on the
              // rows that most needed it. A real picker always opens; anything
              // it cannot express goes in the box beside it.
              <>
                <select
                  value={splitLevel(row.items).level}
                  onChange={(e) => {
                    const next = [...rows];
                    next[i] = { ...row, items: joinLevel({ level: e.target.value, note: splitLevel(row.items).note }) };
                    edit(next);
                  }}
                  className="w-[190px] shrink-0 rounded border border-rule-field bg-ground-surface px-3 py-3 text-[14.5px] outline-none transition focus:border-accent"
                  aria-label="Level"
                >
                  <option value="">Level</option>
                  {levelOptions(splitLevel(row.items).level).map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={splitLevel(row.items).note}
                  onChange={(e) => {
                    const next = [...rows];
                    next[i] = { ...row, items: joinLevel({ level: splitLevel(row.items).level, note: e.target.value }) };
                    edit(next);
                  }}
                  placeholder="DELF B2 — optional"
                  aria-label="Certificate or note"
                  className="w-full rounded border border-rule-field bg-ground-surface px-3.5 py-3 text-[14.5px] outline-none transition placeholder:text-ink-ghost focus:border-accent"
                />
              </>
            ) : (
              <input
                type="text"
                value={row.items}
                onChange={(e) => {
                  const next = [...rows];
                  next[i] = { ...row, items: e.target.value };
                  edit(next);
                }}
                placeholder="Python, TypeScript, SQL"
                className="w-full rounded border border-rule-field bg-ground-surface px-3.5 py-3 text-[14.5px] outline-none transition placeholder:text-ink-ghost focus:border-accent"
              />
            )}
            {/*
              The last row is removable too. Hiding its × meant a section could
              be emptied down to one row and no further — there was no way to
              clear a Languages section at all, and the leftover row printed its
              value with no label beside it. An empty form is not a problem when
              the button to add one back is directly underneath.
            */}
            <button
              type="button"
              onClick={() => removeRow(i)}
              className="pt-3 text-ink-ghost transition hover:text-flag"
              aria-label={levels ? 'Remove language' : 'Remove group'}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => edit([...rows, { category: '', items: '' }])}
          className="text-[13.5px] text-accent transition hover:text-accent-hover"
        >
          {levels ? '+ Add a language' : '+ Add a group'}
        </button>
        {/* "Frameworks", "Databases" are skills words. They have no business
            being offered under a Languages section. */}
        {isSkills ? <span className="text-ink-ghost">·</span> : null}
        {(isSkills ? SUGGESTED : []).filter((s) => !rows.some((r) => r.category === s)).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => edit([...rows, { category: s, items: '' }])}
            className="rounded-full border border-rule-field px-2.5 py-1 text-[12px] text-ink-muted transition hover:border-accent hover:text-accent"
          >
            {s}
          </button>
        ))}
      </div>

      <div className="mt-8 flex items-center justify-between border-t border-rule pt-6">
        <span className="text-[13px] text-ink-faint">{savedLabel}</span>
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="rounded bg-accent px-6 py-3 text-sm font-medium text-ground transition hover:bg-accent-hover disabled:opacity-60"
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

/**
 * What a past polish changed in somebody's skills, in their terms.
 *
 * Exported and pure so it can be tested without rendering. Terms are compared
 * the way the page shows them — trimmed, case-insensitive — and headings by
 * name, so a regrouped line reads as renamed rather than as everything having
 * been deleted and re-added.
 */
export function earlierDiff(before: readonly SkillGroup[], now: readonly SkillGroup[]) {
  const terms = (groups: readonly SkillGroup[]) =>
    new Map(groups.flatMap((g) => splitTerms(g.items).map((t) => [t.trim().toLowerCase(), t.trim()] as const)));
  const heads = (groups: readonly SkillGroup[]) => new Set(groups.map((g) => g.category.trim().toLowerCase()));
  const b = terms(before);
  const n = terms(now);
  const hb = heads(before);
  const hn = heads(now);
  return {
    /** In the earlier list and not in the current one. */
    lost: [...b].filter(([k]) => !n.has(k)).map(([, v]) => v),
    /** In the current list and not in the earlier one. */
    gained: [...n].filter(([k]) => !b.has(k)).map(([, v]) => v),
    /** Headings they had that no longer exist. */
    headings: before.map((g) => g.category).filter((c) => !hn.has(c.trim().toLowerCase())),
    /** Headings that exist now and did not before. */
    newHeadings: now.map((g) => g.category).filter((c) => !hb.has(c.trim().toLowerCase())),
  };
}

/**
 * The offer to put earlier skills back.
 *
 * Polish used to replace every skill with its own regrouping, and it no longer
 * touches skills at all. For the few people whose list it already rewrote, a
 * copy was kept; this shows what changed and lets them choose. Nothing is
 * restored without the button, and dismissing it keeps what they have.
 */
function EarlierSkills({ earlier, now }: { earlier: { groups: SkillGroup[]; at: string }; now: SkillGroup[] }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  if (gone) return null;

  const diff = earlierDiff(earlier.groups, now);
  const when = new Date(earlier.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

  return (
    <div className="mt-5 rounded border border-flag-line bg-flag-wash px-4 py-3.5 text-[13px] leading-relaxed text-flag-ink">
      <p>
        On {when}, Resumi&rsquo;s tidy-up rewrote your skills
        {diff.lost.length ? ` and left out ${diff.lost.length} you had listed` : ''}
        {diff.headings.length ? `${diff.lost.length ? ',' : ' and'} renamed your groups` : ''}. It doesn&rsquo;t do
        that any more. You can have your earlier list back.
      </p>
      {open ? (
        <div className="mt-2.5 flex flex-col gap-1.5 text-[12.5px]">
          {diff.lost.length ? (
            <p>
              <span className="text-ink">Left out:</span> {diff.lost.join(', ')}
            </p>
          ) : null}
          {diff.headings.length ? (
            <p>
              <span className="text-ink">Your groups were:</span> {diff.headings.join(', ')}
              {diff.newHeadings.length ? ` — now ${diff.newHeadings.join(', ')}` : ''}
            </p>
          ) : null}
          {diff.gained.length ? (
            <p>
              <span className="text-ink">Added since:</span> {diff.gained.join(', ')} — these would go if you
              restore.
            </p>
          ) : null}
          <p>
            <span className="text-ink">Your earlier list:</span>{' '}
            {earlier.groups.map((g) => `${g.category}: ${g.items}`).join(' · ')}
          </p>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded border border-rule-field bg-ground-surface px-3 py-1.5 text-[12.5px] text-ink-prose transition hover:border-accent hover:text-accent"
        >
          {open ? 'Hide what changed' : 'Show what changed'}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setFailed(false);
              try {
                const { restored } = await restoreEarlierSkills();
                // A hard reload, because the editor above holds its own copy
                // of the rows and would otherwise keep showing the old ones.
                if (restored) window.location.reload();
                else setGone(true);
              } catch {
                setFailed(true);
              }
            })
          }
          className="rounded border border-rule-field bg-ground-surface px-3 py-1.5 text-[12.5px] text-ink-prose transition hover:border-accent hover:text-accent disabled:opacity-60"
        >
          Put my earlier skills back
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setFailed(false);
              try {
                await keepCurrentSkills();
                setGone(true);
              } catch {
                setFailed(true);
              }
            })
          }
          className="text-[12.5px] text-ink-muted underline decoration-dotted underline-offset-2 hover:text-ink disabled:opacity-60"
        >
          Keep what I have now
        </button>
      </div>
      {failed ? <p className="mt-2 text-[12px] text-flag">That could not be done just now. Nothing has changed.</p> : null}
    </div>
  );
}
