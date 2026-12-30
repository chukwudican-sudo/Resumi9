import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { MAX_DURATION_S, NoToolUseError, REQUEST_BUDGET_MS, TruncatedError, callClaude } from '../../../../lib/anthropic';
import { TAILOR_INVARIANT, buildUserContext } from '../../../../lib/systemPrompt';
import type { ResumeStructure } from '../../../../lib/types';
import { surfaceRepairs, validateTailored, withoutUndoneClaims } from '../../../../lib/tailorGuard';
import { requireUserId } from '../../../../server/auth';
import { DAILY_CREDITS, hoursUntil, nextReset } from '../../../../lib/credits';
import { hasEnoughToTailor } from '../../../../lib/readiness';
import { matchRequirements } from '../../../../lib/requirementMatch';
import { annotate, cutTargets, resolveTailored, unreadable } from '../../../../lib/provenance';
import { applyFlags, checkBullets, wholeRecord } from '../../../../lib/honesty';
import {
  CLAIM_CHECK_PROMPT,
  CLAIM_CHECK_TOOL,
  claimCheckInput,
  flagsFromVerdicts,
  type ClaimVerdict,
} from '../../../../lib/claimCheck';
import { aboutWhatSurvived, asLines, entryNames, withRulesQuoted } from '../../../../lib/changeLog';
import { renderResumeLatex } from '../../../../lib/latexEngine';
import { compileWithMeta } from '../../../../server/pdf';
import { fitToPages } from '../../../../lib/fit';
import { pinsFromRules, presencePins, skillEdits, type Pin } from '../../../../lib/pins';
import { backingText, skillsFor } from '../../../../lib/skillsFor';
import { effectivePageLimit, skillsCap } from '../../../../lib/preferences';
import { CLAIM_CHECK_ESTIMATE_MS, COMPILE_ESTIMATE_MS, affords } from '../../../../lib/budget';
import type { RuleCheck } from '../../../../lib/rules';
import { faultOf, sanitise, type Stage } from '../../../../lib/failures';
import {
  getActiveRules,
  getUser,
  getApplication,
  getLatestResume,
  getProfile,
  getSupportingFacts,
  attemptInFlight,
  readPageChoice,
  readPreferencesFor,
  getSkillGroups,
  beginAttempt,
  endAttempt,
  refundCredit,
  saveResume,
  spendCredit,
} from '../../../../server/db/repository';
import { capacityResponse, tailorToolFor, errorResponse, SERVICE_UNAVAILABLE } from '../../../claude/shared';

// Kept in step with MAX_DURATION_S by a test; Next.js needs a literal here.
export const maxDuration = 120;

interface TailorResult {
  structure: ResumeStructure;
  log: string[];
  matchScore: number;
  missingRequirements: string[];
  /**
   * Bullet ids, least relevant to this posting first.
   *
   * A ranking and nothing else. How much of it gets spent is the app's
   * decision, made against the compiler's page count — see lib/fit.ts.
   */
  cutOrder: string[];
  warnings: string[];
}

/** Rewrites the profile around one job posting and keeps the result. */
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  const userId = await requireUserId();
  // The budget lives beside the per-attempt timeouts in lib/anthropic.ts, not
  // here. Held apart, the two numbers drifted: this route budgeted 52s while
  // the tailor's own timeout was 45s, so the timeout always fired first and the
  // budget never once ran.
  const deadline = Date.now() + REQUEST_BUDGET_MS;

  if (!process.env.ANTHROPIC_API_KEY) {
    return errorResponse({ type: 'auth', message: 'Your API key may be invalid or out of credits.' }, 500);
  }

  const [record, profile, rules, user, pageChoice, prefs, skillGroups, supporting, lastVersion] = await Promise.all([
    getApplication(userId, params.id),
    getProfile(userId),
    getActiveRules(userId),
    getUser(userId),
    /*
     * Which they would rather have when their page limit and the detail on
     * their resume cannot both be had.
     *
     * Read here rather than taken off `user`, because the column is not in
     * the drizzle table — see schema.ts. Its own read, which survives the
     * migration not being applied yet.
     */
    readPageChoice(userId),
    // Page length and the skills cap, as they set them. `{}` until they do,
    // and until 0015 is applied — which is today's behaviour exactly.
    readPreferencesFor(userId),
    // Their Technical Skills, from the facts the page edits. The source of
    // truth for what a resume may print, and never written to here.
    getSkillGroups(userId),
    // What they have answered that is not on the resume. Until now these were
    // written and never read: somebody answered three questions about their
    // achievements, paid a credit to re-tailor, and got the same resume back.
    getSupportingFacts(userId),
    /*
     * What they have already asked this application to keep.
     *
     * A tailor rebuilds from the profile, so without this the fitter arrives
     * knowing nothing: it would take off the job somebody restored by hand
     * one version ago, which is the loop this closes.
     */
    getLatestResume(userId, params.id),
  ]);

  if (!record) return errorResponse({ type: 'generic', message: 'Application not found.' }, 404);

  const profileStructure = (profile?.resumeStructure ?? null) as ResumeStructure | null;
  // A name alone used to be enough to get past here, and this check sits ABOVE
  // the spend — so an empty resume did not just produce nothing, it cost a
  // credit to produce nothing.
  if (!hasEnoughToTailor(profileStructure)) {
    return errorResponse({ type: 'generic', message: 'Build your profile first.' }, 400);
  }

  /*
   * One tailor at a time per application, so a retry cannot buy a duplicate.
   *
   * The spend sits before the generation on purpose — the other order lets two
   * tabs both produce a resume on the last remaining credit — and nothing
   * stopped the SAME tab spending twice. The wait ladder in the browser runs
   * out of things to say at twenty-eight seconds against a measured average of
   * fifty-one, so the page spends the back half of every tailor on "Saving
   * this version" with no way to tell slow from dead. People reload, see no
   * version, and press again. One application in three weeks of production was
   * tailored twice seventy-seven seconds apart, and both versions saved.
   *
   * Checked before this request opens its own attempt row, or it would find
   * itself. Bounded by the request ceiling, so a request the platform killed
   * mid-flight stops blocking the application the moment it could no longer be
   * alive — an open row older than that is evidence of a death, not of work.
   */
  if (await attemptInFlight(userId, 'tailor', params.id, MAX_DURATION_S)) {
    return errorResponse(
      {
        type: 'generic',
        message: 'This resume is already being tailored. Give it a moment — it has not failed, and it has not cost you a second credit.',
      },
      409,
    );
  }

  /*
   * The attempt row opens before anything can go wrong, including the spend.
   *
   * A request the platform kills runs no catch block and would otherwise
   * leave nothing at all — which is the failure worth seeing, because it is
   * the one nobody can find afterwards. A row whose `finishedAt` is still
   * null long after it opened is exactly that.
   *
   * `at` is what a catch block cannot work out for itself: fitToPages and
   * saveResume throw into the same handler, so the stage is tracked as the
   * route moves rather than guessed at the end.
   */
  const attempt = await beginAttempt(userId, { kind: 'tailor', applicationId: params.id, stage: 'limits' });
  let at: Stage = 'limits';
  /** Closes the row and reports, so no exit can log one without the other. */
  const failed = async (stage: Stage, error: unknown, refunded: boolean) => {
    await endAttempt(attempt, {
      ok: false,
      stage,
      fault: faultOf(error, stage),
      reason: sanitise(error),
      refunded,
    });
  };

  // Spend before generating. The other order lets two tabs both produce a
  // resume on the last remaining credit.
  const remaining = await spendCredit(userId);
  if (remaining === null) {
    await failed('limits', new Error('No credits left for today'), false);
    return errorResponse(
      {
        type: 'generic',
        // Hours, not a date: the reset is midnight UTC and nobody knows where
        // the person reading this is.
        message: `You've used all ${DAILY_CREDITS} free applications for today. They come back in ${hoursUntil(nextReset())} hours.`,
      },
      402,
    );
  }

  // Everything after the spend is inside the try, so there is no path that takes
  // a credit and leaves without either a resume or a refund. The editorial pass
  // below swallows its own failures, but the reads around it do not, and the
  // rule is easier to keep than to check line by line.
  try {
    // The editorial pass used to run here, and it was half the wait.
    //
    // The reasoning was sound — tailoring reads the master resume, so it should
    // read the tidy version rather than skills still written as sentences. What
    // was wrong was the moment: two model calls and some twenty-five serialised
    // database round trips, in front of somebody waiting on a job application.
    //
    // It runs when you press Done on /setup instead, where you have already
    // stopped. By the time you get here the resume is tidy and this is one call.
    // Narrowed by hasEnoughToTailor above, which requires a name.
    const structure = profileStructure!;

    const posting = record.posting;
    /*
     * The posting as written, used twice and defined once.
     *
     * The fitter scores skills lines against it and the honesty check reads it
     * for phrases a rewrite reached for. Both want the DESCRIPTION, not the
     * extracted requirement list, and for the same reason: the list is
     * normalised tool names, so it answers neither "how much of this line do
     * they care about" nor "did this bullet take its words from here".
     */
    const postingWords = [posting?.description ?? '', ((posting?.requirements as string[]) ?? []).join(' ')].join(' \n ');

    // Things they have told us that never made it onto the page. Offered as
    // material the tailor may use, never as licence to invent: each line is
    // something the person said in their own words, so working one in is
    // reporting rather than embellishing.
    /*
     * Every bullet and fact carries an id now, and the facts carry the entry
     * they were answered about.
     *
     * That last part was being thrown away: `getSupportingFacts` selects
     * `entryId` and this route mapped it to text alone, so a fact about one job
     * was evidence for every job. It is what makes "this bullet moved work in
     * from somewhere else" a thing code can see rather than a thing to argue
     * about in the prompt.
     */
    const { profile: annotated, index } = annotate(structure, supporting);

    const said = supporting.length
      ? 'Also true of this person, in their own words, from questions they have answered — the `facts` list above. These are NOT yet on the resume. Use any that the posting makes relevant, worked into an existing entry rather than added as a new one, and name its id in that bullet\'s "from". They are the only other thing you may draw on, and you may not extrapolate beyond what each one says.'
      : null;

    const content = [
      {
        type: 'text' as const,
        text: [
          'Their profile — the Resume Structure to edit. This is the resume of record; keep the same entries, dates, and section identities, and rewrite freely within them. Every entry and bullet carries an id: return each entry\'s id unchanged, and name in each bullet\'s "from" the bullet or fact ids it is a rewrite of.',
          '```json',
          // Minified. The two-space indent was about three hundred tokens of
          // pure whitespace re-sent on every tailor, and the model does not read
          // it any better for being pretty.
          JSON.stringify(annotated),
          '```',
          said,
          `Job posting — Company: ${posting?.company ?? '(not provided)'}, Role: ${posting?.role ?? '(not provided)'}\n${posting?.description ?? '(no description)'}`,
          said
            ? 'Produce the tailored resume now via submit_tailored_resume. The structure and the facts above are your only sources for what this person has done — tailor within them and invent nothing to fill gaps. A bullet you are leaving as it stands needs only its "from"; leave its text out.'
            : 'Produce the tailored resume now via submit_tailored_resume. The structure above is your only source for what this person has done, so tailor within it and invent nothing to fill gaps. A bullet you are leaving as it stands needs only its "from"; leave its text out.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ];

    at = 'model';
    const { toolInput } = await callClaude<TailorResult>({
      userId,
      kind: 'tailor',
      system: TAILOR_INVARIANT,
      systemSuffix: buildUserContext({
        displayName: structure.name || user?.displayName,
        locale: user?.locale,
        rules,
        stage: user?.stage,
        targetField: user?.targetField,
      }),
      content,
      // The summary field only exists when the profile has one. The guard drops
      // a summary a master resume does not have, so offering the field meant the
      // model wrote one, the guard binned it, and the change log still announced
      // "Added a summary…" on a resume with no summary on it.
      tool: tailorToolFor({ hasSummary: Boolean(structure.summary?.trim()) }),
      deadline,
    });

    // Checked before it is stored, because a tailored resume came back missing
    // a fifteen-month job and nothing noticed. The model's own change log had
    // sixteen entries and mentioned that role in none of them, and its warnings
    // were empty — three self-reports from one pass, all silent, which is why
    // this is arithmetic rather than another line of prompt.
    /*
     * Three passes, in this order, and the order is the point.
     *
     * `resolveTailored` turns each bullet back into a sentence and records the
     * profile bullet it named as its source. `checkBullets` compares what the
     * sentence claims against that source and nothing else — a posting's words
     * are not evidence, and neither is another entry's work. `applyFlags` puts
     * the person's own wording back where a claim was not earned.
     *
     * Only then does the guard run, so it is checking the resume that will
     * actually be saved: a bullet reverted here must still be counted when it
     * decides whether anything was dropped.
     */
    at = 'unreadable';
    const resolved = resolveTailored(toolInput.structure, index);

    /*
     * The same exposure as the edit path, and the same answer.
     *
     * A reply whose every changed bullet answers to nothing is one we failed to
     * read. Here it would be worse than on an edit: the guard would hand back
     * the profile's own bullets and save that as a tailored resume, for a
     * credit.
     */
    if (unreadable(resolved.bullets)) {
      await refundCredit(userId);
      await failed('unreadable', new Error('No changed bullet resolved to a source'), true);
      console.error('[Resumi9] Tailoring came back in a shape we could not read; refunded.');
      return errorResponse(
        {
          type: 'generic',
          message: 'That came back in a shape we could not read, so nothing was saved.',
          creditKept: true,
        },
        502,
      );
    }

    const flags = checkBullets(
      resolved.bullets,
      (posting?.requirements as string[]) ?? [],
      undefined,
      undefined,
      // The posting's own prose, for the echo check: the extracted list holds
      // tool names, and nothing on it says "flag anomalies".
      postingWords,
      // And their whole record as the other half of that comparison — a word
      // they use anywhere was not taken from the posting. See `lifted`.
      wholeRecord(structure, supporting.map((fact) => fact.text)),
    );
    /*
     * And the same question asked of the model, for what arithmetic cannot see.
     *
     * The lexical check above reads the posting's words appearing where the
     * source has nothing — six of the eleven inventions from one apply run.
     * The five it misses are claims built out of words the source already
     * contains, and nothing lexical reaches those. See claimCheck.ts for why
     * both halves of the answer are verified rather than trusted.
     *
     * Skipped without comment when there is no budget left: the resume is
     * finished and correct as far as the arithmetic can tell, and a person
     * waiting on a job application does not lose it to a second opinion. A
     * failure here is logged and dropped for the same reason.
     */
    let checked = flags;
    if (affords(deadline, CLAIM_CHECK_ESTIMATE_MS)) {
      const asking = claimCheckInput(resolved.bullets);
      if (asking.length) {
        try {
          const { toolInput: verdicts } = await callClaude<{ verdicts: ClaimVerdict[] }>({
            userId,
            kind: 'claim_check',
            system: CLAIM_CHECK_PROMPT,
            content: [{ type: 'text' as const, text: JSON.stringify(asking) }],
            tool: CLAIM_CHECK_TOOL,
            deadline,
          });
          const read = flagsFromVerdicts(verdicts?.verdicts ?? [], resolved.bullets);
          // Never twice for one bullet: the lexical reason is the more specific
          // of the two and it got there first.
          const already = new Set(flags.map((f) => f.text));
          checked = [...flags, ...read.flags.filter((f) => !already.has(f.text))];
          if (read.discarded) {
            console.error(`[Resumi9] The claim check returned ${read.discarded} verdict(s) that did not check out.`);
          }
        } catch (err) {
          console.error('[Resumi9] The claim check did not answer; the resume stands as checked:', err);
        }
      }
    }

    at = 'honesty_emptied';
    const honest = applyFlags(resolved.structure, checked);
    if (checked.length) {
      console.error(`[Resumi9] Tailoring made ${checked.length} claim(s) the profile does not support; put back.`);
    }

    at = 'guard_unusable';
    const guarded = validateTailored(structure, honest.structure, {
      // Their answered facts are part of their record, so a skill one of them
      // names is theirs to list. Figma was in the facts and in no skills line.
      alsoSaid: supporting.map((fact) => fact.text).join(' \n '),
      // So a skill the tailor left out can be judged on whether this posting
      // wanted it, instead of every omission being reversed on principle.
      posting: [posting?.description ?? '', ((posting?.requirements as string[]) ?? []).join(' ')].join(' \n '),
    });
    /*
     * The guard's reports about skills are left out, because the skills it
     * reported on are not the ones that print. The app chooses those below, from
     * the profile, and says what it chose — a line saying "put back 3 terms the
     * tailoring dropped" over a section the app then replaced would describe a
     * page nobody sees.
     */
    const surfaced = surfaceRepairs(guarded.repairs.filter((r) => r.kind !== 'skill'));

    /*
     * A tailor that restored everything is a failed tailor, not a finished one.
     *
     * This happened for real: the model wrote 3,315 output tokens, none of it
     * arrived in a shape the guard could read, and the profile was saved back
     * as a "tailored" resume — 28 of 28 bullets identical — with eleven
     * warnings and a credit gone. The person got their own resume with a new
     * filename and no way to know.
     */
    if (guarded.unusable) {
      await refundCredit(userId);
      await failed('guard_unusable', new Error('No entry matched the profile'), true);
      console.error('[Resumi9] Tailoring returned nothing that matched the profile; refunded.');
      return errorResponse(
        {
          type: 'generic',
          // The screen says the credit came back and offers the retry, so
          // neither belongs in the sentence as well.
          message: 'That came back unusable, so nothing was saved.',
          creditKept: true,
        },
        502,
      );
    }

    const restored = guarded.repairs.filter((r) => r.kind === 'entry').length;
    if (restored) {
      // Countable without a database query. An entry going missing is the
      // model breaking a rule it was given, and it should be visible that it
      // happens rather than only that it was caught.
      console.error(`[Resumi9] Tailoring dropped ${restored} entr${restored === 1 ? 'y' : 'ies'}; restored from the profile.`);
    }

    /*
     * How long it actually came out, and cutting it down if it runs over.
     *
     * Last, and optional, because of the rule that governs everything after the
     * model call: a finished resume is never thrown away for want of a number.
     * Every compile here asks the budget first, so a tailor that has already
     * eaten the clock degrades to "not measured" — a length nobody counted,
     * which reads as guidance rather than as a broken page rule.
     *
     * The cutting is the app's, never the model's. It ranked the bullets by how
     * little they matter for this posting; what that ranking is spent on is
     * decided against the compiler's own page count, and if spending all of it
     * still does not reach the target then none of it is spent.
     */
    /*
     * The skills, chosen by the app from their own list.
     *
     * The model was told to regroup freely and it did — 46 terms at the
     * median, 140 at worst, headings the person never wrote, and ChatGPT on
     * nearly half of them. So what the model returned for skills is set aside
     * and skillsFor picks: what this posting asks for first, then what this
     * resume backs up, then their own order, up to their cap, in their own
     * groups. Their Technical Skills are read, never written.
     */
    const cap = skillsCap(prefs);
    const carried = (lastVersion?.pins as Pin[]) ?? [];
    const rulePins = pinsFromRules(rules, structure);
    const edits = skillEdits(carried);
    const chosenSkills = skillsFor({
      groups: skillGroups,
      posting: postingWords,
      resumeText: backingText(guarded.structure),
      cap: { lines: cap.lines, terms: cap.terms },
      // What a rule or the change box asked to keep, whatever the cap says.
      keep: [...edits.keep, ...skillEdits(rulePins).keep],
      drop: edits.drop,
      lead: edits.lead,
    });
    const withSkills: ResumeStructure = { ...guarded.structure, skills: chosenSkills.skills };

    /*
     * Settings decide page length — a rule only until they have chosen there,
     * and the account page says which is in force. See lib/preferences.ts.
     */
    const limit = effectivePageLimit(
      prefs,
      rules.map((r) => ({ id: r.id, text: r.text, check: (r.check as RuleCheck) ?? null })),
    );
    at = 'fit';
    const fitted = await fitToPages(withSkills, {
      target: limit.target,
      targetFrom: limit.source === 'setting' ? 'setting' : 'rule',
      maxSkillLines: cap.lines,
      // Their first group's line, which skillsFor guaranteed and the page may
      // not take back. Only when there are two lines or more, as skillsFor.
      keepSkillLine: cap.lines >= 2 ? skillGroups[0]?.category : undefined,
      /*
       * Which they would rather have when the limit and the detail on the page
       * cannot both be had. Undefined is somebody who has never been asked, and
       * the fitter stops short of a page of one-line entries for them.
       */
      thinToFit: pageChoice === null ? undefined : pageChoice === 'thin',
      // So an over-long warning says "your rules ask for" only when they did.
      targetIsTheirs: limit.theirs,
      // For ranking the skills lines. The model ranks entries; a skills line
      // the app can score itself — by how many of its own tools this employer
      // actually mentions, read off the posting's whole text.
      posting: postingWords,
      /*
       * Their standing rules, then whatever this application was asked to keep.
       *
       * A rule reaches the fitter through its stored check — read once when
       * the rule was written, shown on the rules page — never through a regex
       * over its text. A per-application promise comes from the change box
       * and stays with the application: the rule is the standing one, and the
       * exception belongs to the job it was made for.
       */
      // Only pins that promise something stays. A skill they asked to keep
      // OFF is not a promise the fitter keeps — skillsFor already honoured it.
      pinned: presencePins([...rulePins, ...carried]),
      /*
       * The model's ranking, followed to the sentences that actually survived.
       *
       * Two passes have been over these bullets since it wrote them: the
       * honesty check put the person's own wording back wherever a rewrite
       * claimed more than its source, and the guard restored anything dropped.
       * Following an id to the model's text would name sentences that are no
       * longer on the page.
       */
      cuts: cutTargets(
        toolInput.cutOrder,
        resolved.bullets,
        index,
        new Map(flags.map((f) => [f.text, f.revertTo])),
      ),
      affords: () => affords(deadline, COMPILE_ESTIMATE_MS),
      measure: async (candidate) => {
        try {
          return (await compileWithMeta(renderResumeLatex(candidate))).pages;
        } catch (err) {
          // The resume is fine; only the measurement failed. It is not worth a
          // person's tailor, and the log is where this belongs.
          console.error('[Resumi9] Could not measure the tailored resume:', err);
          return null;
        }
      },
    });

    at = 'save';
    const resumeId = await saveResume(userId, params.id, {
      structure: fitted.structure,
      matchScore: toolInput.matchScore ?? null,
      /*
       * The model's list, plus any requirement a literal check cannot find on
       * the finished resume.
       *
       * Asked to report its own gaps, the model reports the ones it did not
       * paper over. One tailor wrote "analytics-driven prediction logic" into a
       * bullet and machine learning — named by that posting, absent from this
       * profile — simply stopped appearing here. A gap the person never sees is
       * a question they get asked in the interview instead.
       */
      missingRequirements: [
        ...(toolInput.missingRequirements ?? []),
        ...matchRequirements(fitted.structure, (posting?.requirements as string[]) ?? []).missing.filter(
          (gap) =>
            !(toolInput.missingRequirements ?? []).some((named) =>
              named.toLowerCase().includes(gap.toLowerCase()),
            ),
        ),
      ],
      // Guard lines lead. The point of a restore notice is lost at item
      // fourteen of sixteen.
      // Guard lines lead, then what was put back for being unsupported, then
      // the model's own account of what it did. The model's line comes last on
      // purpose: it is the only one of the three nobody verified.
      log: [
        ...surfaced.log,
        ...honest.log,
        ...chosenSkills.log,
        ...fitted.log,
        /*
         * Checked against the page that was actually saved, last of all.
         *
         * The model describes the structure it returned, and the fitter then
         * cuts entries out of that structure to reach the page limit. Both
         * accounts went into one list with nothing reconciling them, so a
         * tailor could log "Reworded WesternBell website bullet…" four lines
         * above "Dropped 1 role to fit one page: WesternBell International
         * Ltd." and leave somebody hunting for a bullet that is not there.
         */
        /*
         * A cited rule number becomes the rule's own words, or the line goes.
         *
         * "Removing Kudi goes against rule 4" is unanswerable as written —
         * the person would have to count their own rules to check it, and
         * that rule turned out to set a job title rather than require an
         * entry. The prompt has asked for the words instead of the number
         * since before that was observed.
         */
        ...withRulesQuoted(
          aboutWhatSurvived(
            // The model's account of what it did to the skills describes a
            // section the app replaced, so those lines go.
            withoutUndoneClaims(asLines(toolInput.log).filter((line) => !/\bskills?\b/i.test(line)), guarded.restored),
            entryNames(fitted.structure),
            fitted.dropped.map((d) => d.name ?? ''),
          ),
          rules,
        ),
      ],
      warnings: [
        ...surfaced.warnings,
        ...honest.warnings,
        ...fitted.warnings,
        ...withRulesQuoted(asLines(toolInput.warnings), rules),
      ],
      // The column exists and nothing has ever read it back, so the model is
      // no longer asked to produce a number for it. `pageCount` is the real
      // one, and the only one anything reads.
      estimatedPages: null,
      pageCount: fitted.pages,
      // What the fitter took off, so a later edit can see it and offer it back.
      dropped: fitted.dropped,
    });

    // Said out loud rather than done quietly: polishing regroups skills and
    // can reorder sections, and finding that out from a resume you already
    // sent is worse than being told now.
    await endAttempt(attempt, { ok: true, stage: 'done' });
    return NextResponse.json({
      resumeId,
      creditsLeft: remaining,
      /*
       * A decision the fitter could not make for them, when one came up.
       *
       * The limit was within reach and only by cutting every entry on the page
       * back to a line, so the app ran over instead and is asking. Sent to the
       * screen rather than stored: it is a standing preference, and once they
       * answer it never needs asking again.
       */
      choice: fitted.choice ?? null,
    });
  } catch (error) {
    // Nothing was produced, so the credit goes back.
    //
    // Every failure below lands here, and `saveResume` is the last thing before
    // the success return — so reaching this catch means there is no tailored
    // resume anywhere. Charging for that is charging for an outage.
    await refundCredit(userId);
    // Paired with the refund deliberately: a test fails the build if any
    // path does one without the other. `at` says which stage threw.
    await failed(at, error, true);

    // Our own budget ran out, not the network's. Distinguishable because the
    // SDK throws this only for a caller-supplied signal — a timeout throws
    // APIConnectionTimeoutError instead.
    if (error instanceof Anthropic.APIUserAbortError) {
      return errorResponse(
        {
          type: 'generic',
          message: 'That took longer than we allow and was stopped.',
          creditKept: true,
        },
        504,
      );
    }

    const refused = capacityResponse(error);
    if (refused) return refused;
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      return errorResponse(
        { type: 'auth', message: 'Your API key may be invalid or out of credits.', creditKept: true },
        401,
      );
    }
    // A timeout is not a dropped connection, and saying so sends people to
    // check a router that is working fine. APIConnectionTimeoutError EXTENDS
    // APIConnectionError in this SDK, so the branch below swallowed it — and it
    // only started firing once the client was given a real timeout, at which
    // point the slowest call in the app began blaming the person's internet.
    if (error instanceof Anthropic.APIConnectionTimeoutError) {
      return errorResponse(
        {
          type: 'network',
          // The refund above already ran; creditKept is how the screen knows to
          // say so, which is the difference between trying again and assuming
          // it cost something.
          message: 'That took longer than we allow and was stopped.',
          creditKept: true,
        },
        504,
      );
    }
    if (error instanceof Anthropic.APIConnectionError) {
      return errorResponse(
        { type: 'network', message: 'Your internet connection dropped.', creditKept: true },
        503,
      );
    }
    // Cut off part way through, so whatever arrived is half a resume. It used
    // to be handed to the guard, which restored the missing half from the
    // profile and saved the result as a finished tailor.
    if (error instanceof TruncatedError) {
      return errorResponse(
        {
          type: 'generic',
          message: 'That came back cut off, so nothing was saved.',
          creditKept: true,
        },
        502,
      );
    }
    if (error instanceof NoToolUseError) {
      return errorResponse({ type: 'generic', message: SERVICE_UNAVAILABLE, creditKept: true }, 502);
    }
    console.error('[Resumi9] Tailoring failed:', error);
    return errorResponse({ type: 'generic', message: SERVICE_UNAVAILABLE, creditKept: true }, 502);
  }
}
