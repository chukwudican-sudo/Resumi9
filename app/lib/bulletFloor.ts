import type { ResumeStructure } from './types';

type Experience = ResumeStructure['experience'][number];
type Project = ResumeStructure['projects'][number];
type Education = ResumeStructure['education'][number];

/**
 * No entry goes out as a heading with nothing under it.
 *
 * "Replace project A with project B" put B on the resume with zero bullets and
 * the page said "not finished yet". Then the obvious follow-up — asking for
 * bullets for B, built from the person's own profile — had them deleted again
 * as "not based on anything in the previous version". The person could neither
 * have the entry nor fix it.
 *
 * Both halves are the same cause. An edit's provenance index is built from the
 * resume on screen, so an entry that was NOT on it has no source: every bullet
 * written for it resolves to nothing, the honesty check reads that as invented,
 * and `applyFlags` deletes them. The guard's bullet floor cannot help either,
 * because the floor copies from the previous version and the entry was not in
 * it.
 *
 * This is the floor for that case, and it copies rather than writes. The
 * bullets come verbatim from the entry of the same name in the person's own
 * profile, so nothing is retyped and nothing can be invented on the way —
 * the same argument `withRestored` makes for restoring an entry by copying it.
 *
 * It only ever fills an entry that has NOTHING. An entry the model gave one
 * bullet is an edit, not an accident, and topping it up from the profile would
 * be the app adding claims nobody asked for.
 */

const norm = (text: string | null | undefined) => (text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const lines = (entry: { bullets?: unknown }): string[] =>
  (Array.isArray(entry.bullets) ? entry.bullets : []).filter(
    (b): b is string => typeof b === 'string' && b.trim() !== '',
  );

/** What an entry is called, per section. */
const nameOf = (kind: 'experience' | 'projects' | 'education', entry: unknown): string => {
  const e = (entry ?? {}) as { org?: string; name?: string; school?: string };
  return kind === 'experience' ? (e.org ?? '') : kind === 'projects' ? (e.name ?? '') : (e.school ?? '');
};

export interface Filled {
  structure: ResumeStructure;
  /** What was filled, for the change log. Empty when nothing was. */
  filled: string[];
}

/**
 * Every empty entry given its own profile bullets back.
 *
 * `profile` is the person's stored resume data. An entry with no match there
 * is left alone and empty: that is an entry the app knows nothing about, and
 * guessing at its contents is the one thing this must never do.
 */
export function withProfileBullets(
  structure: ResumeStructure,
  profile: ResumeStructure | null | undefined,
): Filled {
  if (!profile) return { structure, filled: [] };

  const filled: string[] = [];

  /** The profile's bullets for a name, or null when it has no such entry. */
  const fromProfile = (kind: 'experience' | 'projects' | 'education', name: string): string[] | null => {
    const key = norm(name);
    if (!key) return null;
    for (const candidate of (profile[kind] ?? []) as unknown[]) {
      if (norm(nameOf(kind, candidate)) !== key) continue;
      const got = lines(candidate as { bullets?: unknown });
      if (got.length) return got;
    }
    return null;
  };

  const fill = <T extends Experience | Project | Education>(
    kind: 'experience' | 'projects' | 'education',
    list: T[] | undefined,
  ): T[] =>
    (list ?? []).map((entry) => {
      if (lines(entry).length) return entry;
      const name = nameOf(kind, entry);
      const got = fromProfile(kind, name);
      if (!got) return entry;
      filled.push(name);
      return { ...entry, bullets: [...got] };
    });

  return {
    structure: {
      ...structure,
      experience: fill<Experience>('experience', structure.experience),
      projects: fill<Project>('projects', structure.projects),
      education: fill<Education>('education', structure.education),
    },
    filled,
  };
}

/** What the change log says when the app put an entry's own lines back. */
export function filledLine(filled: string[]): string {
  const what = filled.length === 1 ? 'entry' : 'entries';
  return (
    `${filled.join(', ')}: came back with no bullets, so ${filled.length === 1 ? 'its' : 'their'} ` +
    `own lines were copied from your profile, unedited. Read the ${what} over.`
  );
}
