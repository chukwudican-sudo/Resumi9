import { notFound } from 'next/navigation';
import ApplicationView from '../../components/applications/ApplicationView';
import type { ApplicationStatus } from '../../components/applications/ApplicationRow';
import type { ResumeStructure } from '../../lib/types';
import { requireUserId } from '../../server/auth';
import { countInstructedSince, getActiveRules, getApplication, getLatestResume, getProfile, getResumeVersion, listResumeVersions, readPreferencesFor } from '../../server/db/repository';
import { effectivePageLimit, pageLimitWords } from '../../lib/preferences';
import { runChecks } from '../../lib/ruleCheck';
import { asLines, storedLines } from '../../lib/changeLog';
import { postingReadyToTailor } from '../../lib/readiness';
import { matchRequirements } from '../../lib/requirementMatch';
import type { RuleCheck } from '../../lib/rules';
import { staleDates, staleDatesLines } from '../../lib/tailorGuard';

/**
 * One application: its posting, and the resume written for it.
 *
 * Not two resumes side by side. At this moment you are checking the thing you
 * are about to send, not comparing it with what you had — comparison belongs in
 * the version history, where it is asked for rather than assumed.
 */
export default async function ApplicationPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { v?: string; tailor?: string };
}) {
  const userId = await requireUserId();

  const record = await getApplication(userId, params.id);
  if (!record) notFound();

  // Which version is being read, from the URL. Browsing history used to mean
  // restoring — the picker's only action copied a version forward — so looking
  // at what you had was indistinguishable from changing what you have.
  const asked = Number(searchParams?.v);
  const wanted = Number.isFinite(asked) && asked > 0 ? asked : null;

  const [latest, versions, rules, profile, editsSinceTailor, prefs] = await Promise.all([
    getLatestResume(userId, params.id),
    listResumeVersions(userId, params.id),
    getActiveRules(userId),
    // For what the posting asks for against what the profile already says,
    // shown while a tailor writes. Read here so it arrives with the page.
    getProfile(userId),
    // What another tailor would undo. The same count the edit route spends
    // from, so the warning and the allowance can never disagree.
    countInstructedSince(userId, params.id),
    // Page length is decided in settings once chosen there, and the rule panel
    // has to know that or it marks resumes against a limit not in force.
    readPreferencesFor(userId),
  ]);

  // An unknown version falls back rather than 404s: a stale link should show
  // the resume, not an error page.
  const viewed =
    wanted && wanted !== latest?.version
      ? (await getResumeVersion(userId, params.id, wanted)) ?? latest
      : latest;

  const resume = viewed;
  const isLatest = !resume || !latest || resume.version === latest.version;
  const requirements = (record.posting?.requirements as string[]) ?? [];

  /*
   * Whether to start tailoring on arrival.
   *
   * `tailor=1` is set once, by the posting form, so this fires only on the way in
   * from pasting a posting — not on a link, a refresh (the page takes the flag
   * out of the address bar before it starts), or a walk back through history.
   * `!latest` is the guard that matters most: arriving at an application that
   * already has a resume must never spend a credit rewriting it. The posting is
   * checked here as well as in the form, because a URL is something anybody
   * can type.
   */
  const startTailor =
    searchParams?.tailor === '1' &&
    !latest &&
    postingReadyToTailor({ description: record.posting?.description ?? null, requirements });

  return (
    <ApplicationView
      applicationId={params.id}
      isLatest={isLatest}
      startTailor={startTailor}
      editsSinceTailor={editsSinceTailor}
      requirementMatch={matchRequirements((profile?.resumeStructure ?? null) as ResumeStructure | null, requirements)}
      /*
       * Checked here, not stored.
       *
       * Scanning a resume for a forbidden word costs nothing, so there is no
       * reason to persist a verdict that could go stale. Running it on render
       * also means a rule written today is applied to a resume tailored last
       * week — and says so.
       */
      ruleResults={
        viewed
          ? runChecks(
              viewed.structure as ResumeStructure,
              rules.map((r) => ({ id: r.id, text: r.text, check: (r.check as RuleCheck) ?? null })),
              // What the compiler said when this version was written. Null on
              // every version made before it was measured, and on any tailor
              // that ran short of budget — a page rule then reads as guidance,
              // never as a failure somebody cannot account for.
              {
                pages: viewed.pageCount,
                pageSetting: (() => {
                  const limit = effectivePageLimit(
                    prefs,
                    rules.map((r) => ({ id: r.id, text: r.text, check: (r.check as RuleCheck) ?? null })),
                  );
                  return limit.source === 'rule' ? null : { words: pageLimitWords(limit.target) };
                })(),
              },
            )
          : []
      }
      versions={versions.map((v) => ({ ...v, createdAt: v.createdAt.toISOString() }))}
      status={record.application.status as ApplicationStatus}
      posting={{
        company: record.posting?.company ?? null,
        role: record.posting?.role ?? null,
        location: record.posting?.location ?? null,
        description: record.posting?.description ?? null,
        sourceUrl: record.posting?.sourceUrl ?? null,
        requirements: (record.posting?.requirements as string[]) ?? [],
      }}
      resume={
        resume
          ? {
              structure: resume.structure as ResumeStructure,
              matchScore: resume.matchScore,
              missingRequirements: (resume.missingRequirements as string[]) ?? [],
              /*
               * Mended on the way out, like the warnings below.
               *
               * Four versions on one resume were saved one letter per row,
               * before the tool's answer was made into sentences at the point
               * it is read. No code change reaches a row already written, and
               * rewriting somebody's saved history to fix our own bug is worse
               * than reading it carefully — so the repair lives here, where
               * every reader passes.
               */
              log: storedLines(resume.log),
              /*
               * Sentences, whatever shape they were stored in.
               *
               * A build that lived for one afternoon wrote a warning as
               * `{ text, retry }` so the screen could offer a button. The button
               * is gone and the shape with it — but the rows written in that
               * window are still in the database, and handing React an object to
               * render takes the whole page down rather than one line of it.
               * Anything that is not a sentence is made into one here, where
               * every reader of a stored resume passes.
               */
              /*
               * And a note when the profile's dates have moved on since.
               *
               * Added at render rather than stored, for the same reason the
               * rule checks are: a saved version is a snapshot and nothing
               * reconciles it with a later profile edit, so correcting a date
               * leaves every existing version printing the old one with
               * nothing saying so. Reported, never rewritten — a version the
               * person may already have sent is not something to restate
               * behind their back. See tailorGuard/staleDates.
               */
              warnings: [
                ...asLines(resume.warnings),
                // In an array, not spread. `...someString` spreads its
                // CHARACTERS, which typechecks and is how this resume's log
                // once came out one letter per row.
                ...staleDatesLines(
                  staleDates(
                    (profile?.resumeStructure ?? null) as ResumeStructure | null,
                    resume.structure as ResumeStructure,
                  ),
                ),
              ],
              version: resume.version,
            }
          : null
      }
    />
  );
}
