import assert from 'node:assert/strict';
import test from 'node:test';
import { cappedSkills, DEPTH_KEPT, fitToPages } from './fit';
import type { CutTarget } from './provenance';
import type { ResumeStructure } from './types';

/**
 * Measurement is faked throughout, which is the point of passing it in.
 *
 * A real compile is a second and a half each and these cases need dozens, but
 * more than that: the interesting behaviour is what the loop does with the
 * numbers it gets back, including the ones a real compiler will not hand you on
 * demand — a measurement that fails, a resume that will not shrink however much
 * goes.
 *
 * Entries carry four bullets because trimming stops at two. Sized for the old
 * floor of one, every entry here sat at or under the new one and nothing could
 * be trimmed at all — so the tests passed on the wrong behaviour. MealApp keeps
 * its single bullet on purpose: the floor stops trimming, it does not pad.
 * Twenty-one lines in total, at two per heading.
 */
const RESUME: ResumeStructure = {
  name: 'Chukwudi Alex',
  contact: { email: 'a@example.com' },
  education: [
    { school: 'Ontario Tech University', location: 'Oshawa, ON', degree: 'BEng', dates: 'Sep 2023 – 2028', bullets: ['Relevant coursework: Data Structures'] },
  ],
  experience: [
    { title: 'Software Engineer', org: 'Droady', location: 'San Francisco, CA', dates: 'Nov 2025 – May 2026', bullets: ['job one', 'job two', 'job three', 'job four'] },
    { title: 'Server', org: 'Kudi Kitchen', location: 'Oshawa, ON', dates: 'Jan 2024 – Aug 2024', bullets: ['kudi one', 'kudi two', 'kudi three', 'kudi four'] },
  ],
  projects: [
    { name: 'FraudWatch', tech: 'Java', dates: 'Aug 2026', bullets: ['project one', 'project two', 'project three', 'project four'] },
    { name: 'MealApp', tech: 'React', dates: 'Feb 2025', bullets: ['meal one'] },
  ],
  skills: [{ category: 'Languages', items: 'Java, TypeScript' }],
};

const cut = (text: string): CutTarget => ({ kind: 'bullet', text });
const drop = (section: 'experience' | 'projects', name: string, dates: string): CutTarget => ({
  kind: 'entry',
  section,
  name,
  dates,
});

const bulletsOf = (structure: ResumeStructure) => [
  ...structure.experience.flatMap((e) => e.bullets),
  ...structure.projects.flatMap((p) => p.bullets),
];

/**
 * A page per N lines, where an entry costs two lines before any of its bullets.
 *
 * The heading cost is what makes this worth faking rather than counting
 * bullets: it is the whole reason trimming alone cannot reach one page on a
 * resume with ten entries, and therefore the reason entries can be dropped.
 */
const byLines = (perPage: number) => {
  const seen: number[] = [];
  return {
    seen,
    measure: async (structure: ResumeStructure) => {
      const lines = [...structure.experience, ...structure.projects].reduce(
        (n, entry) => n + 2 + (entry.bullets ?? []).length,
        0,
      );
      seen.push(lines);
      return Math.max(1, Math.ceil(lines / perPage));
    },
  };
};

const always = () => true;

test('a resume already within target is measured once and left alone', async () => {
  const meter = byLines(100);
  const result = await fitToPages(RESUME, {
    target: 2,
    cuts: [cut('job three')],
    measure: meter.measure,
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.equal(meter.seen.length, 1);
  assert.deepEqual(result.log, []);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(bulletsOf(result.structure), bulletsOf(RESUME));
});

test('an over-long resume loses the fewest bullets that reach the target', async () => {
  // 21 lines at 19 a page is two pages; dropping two bullets reaches 19.
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('meal one'), cut('kudi four'), cut('project four'), cut('job four')],
    measure: byLines(19).measure,
    affords: always,
  });

  assert.equal(result.pages, 1);
  // "meal one" is MealApp's only bullet, so it is skipped rather than cut.
  assert.deepEqual(result.structure.projects[1].bullets, ['meal one']);
  assert.match(result.log[0], /^Cut 2 bullets to fit one page/);
  assert.deepEqual(result.warnings, []);
});

test('a whole project is dropped when bullets alone cannot get there', async () => {
  // The case measured on the real profile: a heading cost that trimming can
  // never recover. Three projects locally, because two is the floor and a
  // section at its floor has nothing to give.
  const threeProjects: ResumeStructure = {
    ...RESUME,
    projects: [...RESUME.projects, { name: 'Rate Limit Lab', tech: 'Python', dates: 'Mar 2026', bullets: ['rate one', 'rate two'] }],
  };

  const result = await fitToPages(threeProjects, {
    target: 1,
    cuts: [
      drop('projects', 'MealApp', 'Feb 2025'),
      cut('project four'),
      cut('job four'),
      cut('job three'),
      cut('kudi four'),
    ],
    // 25 lines. Every trim the floor allows reaches 19 — still two pages at 18
    // a page — so the entry has to go for this to fit at all.
    measure: byLines(18).measure,
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.deepEqual(result.structure.projects.map((p) => p.name), ['FraudWatch', 'Rate Limit Lab']);
  assert.equal(bulletsOf(result.structure).includes('meal one'), false, 'its bullets go with it');
  assert.match(result.log[0], /^Dropped 1 project to fit one page: MealApp\./);
});

test('a resume is never cut below two jobs', async () => {
  /*
   * One was the floor, and one is what a real resume came back with: four jobs
   * in, three dropped to reach a page. The person's words for it — "just one
   * experience is crazy, it makes me look like I don't have any experience in
   * a workplace in life" — are the argument. A recruiter sees ONE JOB before
   * reading which job it was.
   *
   * The ranking cannot know that. It scores entries against a posting and says
   * nothing about how the page reads. Relevance picks which go; this picks how
   * few may be left.
   */
  const fourJobs: ResumeStructure = {
    ...RESUME,
    experience: Array.from({ length: 4 }, (_, i) => ({
      title: `Role ${i + 1}`,
      org: `Employer ${i + 1}`,
      location: 'Oshawa, ON',
      dates: '2024 – 2025',
      bullets: ['one', 'two'],
    })),
    projects: [],
  };

  // Every job offered, weakest last, and a page so small nothing can satisfy it.
  const result = await fitToPages(fourJobs, {
    target: 1,
    cuts: fourJobs.experience.map((e) => drop('experience', e.org, e.dates)),
    measure: byLines(4).measure,
    affords: always,
  });

  assert.ok(
    result.structure.experience.length >= 2,
    `left ${result.structure.experience.length} job(s) — two is the floor`,
  );
});

test('somebody with one job keeps it, and the floor invents nothing', async () => {
  const oneJob: ResumeStructure = {
    ...RESUME,
    experience: [{ ...RESUME.experience[0] }],
    projects: [],
  };

  const result = await fitToPages(oneJob, {
    target: 1,
    cuts: [drop('experience', oneJob.experience[0].org, oneJob.experience[0].dates)],
    measure: byLines(3).measure,
    affords: always,
  });

  assert.equal(result.structure.experience.length, 1, 'the floor stops cutting, it does not pad');
});

test('an entry that is not on the resume is skipped', async () => {
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [drop('projects', 'A project they deleted', '2019'), cut('project four'), cut('job four')],
    measure: byLines(19).measure,
    affords: always,
  });

  assert.equal(result.structure.projects.length, 2);
  assert.match(result.log[0], /^Cut 2 bullets/);
});

test('cuts that never reach the target are all put back, and said so', async () => {
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [drop('projects', 'MealApp', 'Feb 2025'), cut('job three')],
    measure: async () => 2,
    affords: always,
  });

  assert.equal(result.pages, 2);
  assert.equal(result.structure.projects.length, 2, 'the full resume is what saves');
  assert.deepEqual(bulletsOf(result.structure), bulletsOf(RESUME));
  assert.deepEqual(result.log, []);
  assert.match(result.warnings[0], /will not fit/);
  // The length it would take, from the measurement, rather than a hardcoded
  // "Two pages" that was only ever right for a one-page rule.
  assert.match(result.warnings[0], /Allow 2 pages, or take something off yourself/);

  /*
   * And the limit is attributed to whoever set it.
   *
   * Every sentence that reported a limit said "your rules ask for", including
   * for the majority who have written no rule about length — the app supplied
   * the default and then put it in their mouth.
   */
  assert.match(result.warnings[0], /runs to 2 pages and Resumi keeps resumes to one page/);

  const theirs = await fitToPages(RESUME, {
    target: 1,
    targetIsTheirs: true,
    cuts: [drop('projects', 'MealApp', 'Feb 2025'), cut('job three')],
    measure: async () => 2,
    affords: always,
  });
  assert.match(theirs.warnings[0], /runs to 2 pages and your rules ask for one page/);
});

test('an entry is never trimmed below two bullets', async () => {
  // Every bullet is offered and no entry is. One bullet apiece fits more
  // resumes — measured, it was the only thing that fitted one real resume in
  // ten — but it leaves a page where nothing has any depth.
  //
  // 21 lines; the six trims the floor allows reach 15, which fits at 15 a page.
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: bulletsOf(RESUME).map(cut),
    measure: byLines(15).measure,
    affords: always,
  });

  assert.equal(result.pages, 1);
  // Which two survive is the ranking's business and is covered by the next
  // test; here every entry that started above the floor must land on it.
  for (const entry of [...result.structure.experience, result.structure.projects[0]]) {
    assert.equal(entry.bullets.length, 2, `${JSON.stringify(entry.bullets)} should be two bullets`);
  }
  assert.deepEqual(
    result.structure.projects[1].bullets,
    ['meal one'],
    'the floor stops trimming, it does not pad an entry that arrived with fewer',
  );
});

test('the bullets an entry keeps are its most relevant ones', async () => {
  // Falls out of spending the ranking in order rather than being enforced: the
  // cuts are least-relevant-first, so what survives the floor is what the
  // ranking would have reached last.
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('job four'), cut('job three'), cut('job two'), cut('job one')],
    // 21 lines; Droady's two allowed trims reach 19, which fits at 19 a page.
    measure: byLines(19).measure,
    affords: always,
  });

  assert.deepEqual(result.structure.experience[0].bullets, ['job one', 'job two']);
});

test('education and skills are never cut, even when named', async () => {
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('Relevant coursework: Data Structures'), cut('project four'), cut('job four')],
    measure: byLines(19).measure,
    affords: always,
  });

  assert.deepEqual(result.structure.education[0].bullets, ['Relevant coursework: Data Structures']);
  assert.deepEqual(result.structure.skills, RESUME.skills);
});

test('a bullet that is no longer on the resume is skipped, not counted as a cut', async () => {
  // The ranking names what the model wrote. The honesty check may have put the
  // person's own sentence back in its place since.
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('a sentence that was reverted'), cut('project four'), cut('job four')],
    measure: byLines(19).measure,
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.match(result.log[0], /^Cut 2 bullets/);
});

test('nothing is measured or cut when the budget is already gone', async () => {
  let compiles = 0;
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('job three')],
    measure: async () => {
      compiles += 1;
      return 2;
    },
    affords: () => false,
  });

  assert.equal(compiles, 0);
  assert.equal(result.pages, null, 'not measured, rather than assumed to pass');
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(bulletsOf(result.structure), bulletsOf(RESUME));
});

test('budget running out mid-search still saves a version that fits', async () => {
  // Three measurements allowed: the original, the whole ranking, one probe.
  // 21 lines; the six trims the floor allows reach 15, which fits at 15 a page.
  let allowed = 3;
  const meter = byLines(15);
  const result = await fitToPages(RESUME, {
    target: 1,
    // Bullets only: what is under test is the budget running out mid-search,
    // and the fixture's two projects are already at the floor.
    cuts: [cut('job four'), cut('kudi four'), cut('project four'), cut('job three'), cut('kudi three'), cut('project three')],
    measure: async (s) => {
      allowed -= 1;
      return meter.measure(s);
    },
    affords: () => allowed > 0,
  });

  assert.ok(result.pages !== null && result.pages <= 1, 'what saves is what fits');
  assert.ok(result.log.length > 0);
});

test('a resume that cannot be measured at all is left exactly as it is', async () => {
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('job three')],
    measure: async () => null,
    affords: always,
  });

  assert.equal(result.pages, null);
  assert.deepEqual(bulletsOf(result.structure), bulletsOf(RESUME));
  assert.deepEqual(result.warnings, []);
});

test('an over-long resume with nothing safe to cut says so', async () => {
  const oneJob: ResumeStructure = {
    ...RESUME,
    experience: [{ ...RESUME.experience[0], bullets: ['the only one'] }],
    projects: [],
  };

  const result = await fitToPages(oneJob, {
    target: 1,
    cuts: [cut('the only one'), drop('experience', 'Droady', 'Nov 2025 – May 2026')],
    measure: async () => 2,
    affords: always,
  });

  assert.deepEqual(result.structure.experience[0].bullets, ['the only one']);
  assert.match(result.warnings[0], /nothing safe to cut/);
});

test('a resume of one job and one project is never cut into something broken', async () => {
  /*
   * The shape a first user is most likely to have, and the one the floors bind
   * on immediately: the single job may not go, and the single project may not
   * go either while it is the only thing holding its section up.
   *
   * Measured separately on a real compile, this shape needs roughly 38 bullets
   * across the two entries before it even reaches a second page — so in
   * practice it never arrives here at all. It is written down because "it
   * cannot happen" is exactly the assumption worth a test.
   */
  const minimal: ResumeStructure = {
    ...RESUME,
    experience: [{ ...RESUME.experience[0], bullets: ['job one', 'job two', 'job three', 'job four'] }],
    projects: [{ ...RESUME.projects[0], bullets: ['project one', 'project two', 'project three', 'project four'] }],
  };

  const result = await fitToPages(minimal, {
    target: 1,
    cuts: [
      drop('experience', 'Droady', 'Nov 2025 – May 2026'),
      drop('projects', 'FraudWatch', 'Aug 2026'),
      ...bulletsOf(minimal).map(cut),
    ],
    // Nothing the floors allow can reach one page here.
    measure: async () => 2,
    affords: always,
  });

  assert.equal(result.structure.experience.length, 1, 'the only job stays');
  assert.equal(result.structure.projects.length, 1, 'the only project stays');
  assert.deepEqual(bulletsOf(result.structure), bulletsOf(minimal), 'and nothing is trimmed off either');
  assert.deepEqual(result.log, []);
  assert.match(result.warnings[0], /will not fit/);
});

test('a section is never left as a heading over an entry with nothing under it', async () => {
  // The floor that had to be stated: trimming stops at two bullets, and the
  // last entry holding a section up may not be dropped — so there is no path
  // to a Projects heading printing one bare title line.
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [
      drop('projects', 'MealApp', 'Feb 2025'),
      drop('projects', 'FraudWatch', 'Aug 2026'),
      ...bulletsOf(RESUME).map(cut),
    ],
    measure: byLines(9).measure,
    affords: always,
  });

  assert.ok(result.structure.projects.length >= 1, 'the section survives');
  assert.ok(
    result.structure.projects.some((p) => (p.bullets ?? []).length > 0),
    'and something under it still says what it was',
  );
});

test('one section is never emptied while the other keeps everything', async () => {
  /*
   * The bug a real resume surfaced. Four jobs and six projects came back with
   * ONE job and five projects, because the candidate list was built section by
   * section — every experience drop sat ahead of every project drop, and the
   * search takes a prefix. The person read their own resume and asked why the
   * app thought they had one job.
   */
  const lopsided: ResumeStructure = {
    ...RESUME,
    experience: Array.from({ length: 4 }, (_, i) => ({
      title: `Role ${i + 1}`,
      org: `Employer ${i + 1}`,
      location: 'Oshawa, ON',
      dates: '2024 – 2025',
      bullets: ['one', 'two'],
    })),
    projects: Array.from({ length: 6 }, (_, i) => ({
      name: `Project ${i + 1}`,
      tech: 'TypeScript',
      dates: '2025',
      bullets: ['one', 'two'],
    })),
  };

  // 40 lines; four entries have to go to reach 24.
  const result = await fitToPages(lopsided, {
    target: 1,
    cuts: [],
    measure: byLines(24).measure,
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.ok(
    result.structure.experience.length >= 3,
    `kept ${result.structure.experience.length} of 4 jobs — the fuller section should give first`,
  );
  assert.ok(result.structure.projects.length <= 3, 'and projects should be the ones shrinking');
});

test('the fuller section gives first, whichever one that is', async () => {
  // The mirror image: plenty of jobs, one project. The project must survive.
  const manyJobs: ResumeStructure = {
    ...RESUME,
    experience: Array.from({ length: 6 }, (_, i) => ({
      title: `Role ${i + 1}`,
      org: `Employer ${i + 1}`,
      location: 'Oshawa, ON',
      dates: '2024 – 2025',
      bullets: ['one', 'two'],
    })),
    projects: [{ name: 'The only project', tech: 'TypeScript', dates: '2025', bullets: ['one', 'two'] }],
  };

  const result = await fitToPages(manyJobs, {
    target: 1,
    cuts: [],
    measure: byLines(20).measure,
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.deepEqual(
    result.structure.projects.map((p) => p.name),
    ['The only project'],
    'the section with one entry is not the one raided',
  );
  assert.ok(result.structure.experience.length < 6, 'the fuller one gave');
});

test('a ranking that runs short is said out loud, not covered up', async () => {
  // Past the end of the ranking the app chooses with no idea what the posting
  // wants. That is how one job and five projects happened. It still happens
  // when the model under-ranks — it is just no longer silent.
  const said: string[] = [];
  const realError = console.error;
  console.error = (...parts: unknown[]) => said.push(parts.join(' '));
  try {
    await fitToPages(RESUME, {
      target: 1,
      // One cut offered on a resume that needs several.
      cuts: [cut('job four')],
      measure: byLines(15).measure,
      affords: always,
    });
  } finally {
    console.error = realError;
  }

  assert.equal(said.length, 1, 'exactly one line, not one per cut');
  assert.match(said[0], /ranking covered 1 of the \d+ cuts needed/);
});

test('a ranking that covers the job stays quiet', async () => {
  const said: string[] = [];
  const realError = console.error;
  console.error = (...parts: unknown[]) => said.push(parts.join(' '));
  try {
    await fitToPages(RESUME, {
      target: 1,
      cuts: [cut('kudi four'), cut('project four'), cut('job four'), cut('job three')],
      measure: byLines(19).measure,
      affords: always,
    });
  } finally {
    console.error = realError;
  }

  assert.deepEqual(said, [], 'the posting decided every cut, so there is nothing to report');
});

test('a resume is never cut below two projects either', async () => {
  /*
   * A Projects heading with one entry under it has the problem Experience had
   * with one job: it reads as an afterthought rather than a section. For a
   * student it is worse — projects are where somebody shows they build things
   * unasked, and one of them suggests they do not.
   *
   * Written as a floor rather than a target shape on purpose. "Aim for three
   * jobs and two projects" would override the ranking with a layout and drop
   * a better entry for a worse one whenever a posting favours the jobs.
   */
  const many: ResumeStructure = {
    ...RESUME,
    experience: Array.from({ length: 4 }, (_, i) => ({
      title: `Role ${i + 1}`, org: `Employer ${i + 1}`, location: 'Oshawa, ON', dates: '2024 – 2025', bullets: ['one', 'two'],
    })),
    projects: Array.from({ length: 5 }, (_, i) => ({
      name: `Project ${i + 1}`, tech: 'TypeScript', dates: '2025', bullets: ['one', 'two'],
    })),
  };

  // Every entry offered, and a page too small for any of it to satisfy.
  const result = await fitToPages(many, {
    target: 1,
    cuts: [
      ...many.projects.map((p) => drop('projects', p.name, p.dates)),
      ...many.experience.map((e) => drop('experience', e.org, e.dates)),
    ],
    measure: byLines(4).measure,
    affords: always,
  });

  assert.ok(result.structure.projects.length >= 2, `left ${result.structure.projects.length} project(s) — two is the floor`);
  assert.ok(result.structure.experience.length >= 2, `left ${result.structure.experience.length} job(s)`);
});

test('somebody with one project keeps it, and the floor invents nothing', async () => {
  const onlyOne: ResumeStructure = {
    ...RESUME,
    projects: [{ name: 'The only one', tech: 'Python', dates: '2025', bullets: ['one', 'two'] }],
  };

  const result = await fitToPages(onlyOne, {
    target: 1,
    cuts: [drop('projects', 'The only one', '2025')],
    measure: byLines(3).measure,
    affords: always,
  });

  assert.equal(result.structure.projects.length, 1, 'the floor stops cutting, it does not pad');
});

// ── skills lines ───────────────────────────────────────────────────────────
//
// Measured on a real profile: four jobs and two projects run to two pages with
// five skill lines and fit on one with four. A line of comma-separated tools
// costs a JOB — and the fitter could not touch it, so it dropped the job
// instead, on all eleven resumes of one apply run.
//
// These need their own meter. `byLines` counts entry headings and bullets,
// which is all the rest of this file cares about; a skills line is a line on
// the page too, and a measurement that ignores it cannot show a skills cut
// doing anything.

const andSkills = (perPage: number) => async (structure: ResumeStructure) => {
  const entries = [...structure.experience, ...structure.projects].reduce(
    (n, entry) => n + 2 + (entry.bullets ?? []).length,
    0,
  );
  return Math.max(1, Math.ceil((entries + (structure.skills ?? []).length) / perPage));
};

const linesOf = (categories: string[]) =>
  categories.map((category) => ({ category, items: `${category} one, ${category} two` }));

const FIVE: ResumeStructure = {
  ...RESUME,
  skills: [
    { category: 'Languages', items: 'Python, TypeScript' },
    { category: 'Frontend', items: 'React, Tailwind' },
    { category: 'AI & Data', items: 'LLM API Integration, Prompt Engineering' },
    { category: 'Office', items: 'Excel, PowerPoint' },
    { category: 'Tools', items: 'Git, Docker' },
  ],
};

/*
 * Twenty-six lines: twenty-one of entries and five of skills. Trimming every
 * bullet down to the floor reaches twenty, one over, so one page is only
 * reachable if a skills line can go — which is the whole question.
 */
test('a skills line goes before any entry does', async () => {
  const result = await fitToPages(FIVE, {
    target: 1,
    cuts: [],
    posting: 'We are looking for a Python engineer with React experience.',
    measure: andSkills(19),
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.equal(result.structure.experience.length, 2, 'both jobs stay');
  assert.equal(result.structure.projects.length, 2, 'and both projects');
  assert.equal((result.structure.skills ?? []).length, 4, 'a skills line gave instead');
});

test('the line the employer never mentions is the one that goes', async () => {
  const result = await fitToPages(FIVE, {
    target: 1,
    cuts: [],
    posting: 'Python, TypeScript, React, Tailwind, LLM API Integration, Prompt Engineering, Git, Docker.',
    measure: andSkills(19),
    affords: always,
  });
  const kept = (result.structure.skills ?? []).map((g) => g.category);
  assert.deepEqual(kept, ['Languages', 'Frontend', 'AI & Data', 'Tools'], 'Office named nothing they asked for');
});

test('a line is judged on its own items, not on a keyword list', async () => {
  /*
   * The mistake this replaced, caught before it shipped. One Applied AI
   * Engineer posting extracted to python, fastapi, aws, sagemaker, eks, ecr,
   * s3, kinesis, terraform — infrastructure names, all of them — so scoring
   * the line against that list scored AI & Data at zero, and the fitter took
   * the AI line off an AI job first. The posting's own words say AI twice in
   * the first sentence.
   */
  const result = await fitToPages(FIVE, {
    target: 1,
    cuts: [],
    posting:
      'You will work on LLM API Integration and Prompt Engineering for our AI products. Stack: AWS, SageMaker, Terraform.',
    measure: andSkills(19),
    affords: always,
  });
  assert.ok(
    (result.structure.skills ?? []).some((g) => g.category === 'AI & Data'),
    `the AI line survives an AI posting; kept ${(result.structure.skills ?? []).map((g) => g.category).join(', ')}`,
  );
});

test('skills never fall below three lines', async () => {
  // Eight lines, twenty-nine lines in all. Eighteen is every bullet and every
  // sheddable skills line exactly — so the floor is what stops it, not the fit.
  const eight: ResumeStructure = { ...RESUME, skills: linesOf(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) };
  const result = await fitToPages(eight, {
    target: 1,
    cuts: [],
    posting: 'Nothing here matches anything on the resume.',
    measure: andSkills(18),
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.equal((result.structure.skills ?? []).length, 3, 'five went, three stayed');
  assert.equal(result.structure.experience.length, 2, 'and no entry was touched');
});

test('a resume already at three skills lines keeps all three', async () => {
  const lean: ResumeStructure = { ...RESUME, skills: linesOf(['a', 'b', 'c']) };
  const result = await fitToPages(lean, {
    target: 1,
    cuts: [],
    posting: 'Nothing matches.',
    measure: andSkills(19),
    affords: always,
  });
  assert.equal((result.structure.skills ?? []).length, 3, 'the floor stops cutting, it does not pad');
});

test('dropped skills lines are named in the log', async () => {
  const result = await fitToPages(FIVE, {
    target: 1,
    cuts: [],
    posting: 'Python and React only.',
    measure: andSkills(19),
    affords: always,
  });
  assert.ok(
    result.log.some((l) => /skills line/.test(l) && /Office|Tools/.test(l)),
    `log was ${JSON.stringify(result.log)}`,
  );
});

// ── pins ───────────────────────────────────────────────────────────────────
//
// What the person said to keep. Everything this file cuts it chose itself, so
// before pins a job could be dropped, asked for back in the change box, and
// dropped again by the next fit — the second time after they had said not to.

const PINNED: ResumeStructure = {
  ...RESUME,
  skills: [
    { category: 'Languages', items: 'Java, TypeScript' },
    { category: 'Frontend', items: 'React, Figma' },
    { category: 'AI & Data', items: 'Prompt Engineering' },
    { category: 'Office', items: 'Excel, PowerPoint' },
    { category: 'Tools', items: 'Git, Docker' },
  ],
};

test('a pinned job is not dropped, and something else goes instead', async () => {
  const result = await fitToPages(PINNED, {
    target: 1,
    // Kudi Kitchen is the last job, so it is what the fallback would take.
    cuts: [drop('experience', 'Kudi Kitchen', 'Jan 2024 – Aug 2024')],
    pinned: [{ place: 'experience', text: 'Kudi Kitchen', label: 'Kudi Kitchen' }],
    posting: 'Nothing matches.',
    measure: andSkills(19),
    affords: always,
  });

  assert.ok(
    result.structure.experience.some((e) => e.org === 'Kudi Kitchen'),
    'the job they asked to keep is still there',
  );
  assert.equal(result.pages, 1, 'and it still fits, because a skills line went');
});

test('a pinned skills line is not the one that goes', async () => {
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: [],
    // Office answers nothing in the posting, so it is first in line to go.
    pinned: [{ place: 'skills', text: 'Office', label: 'the Office line' }],
    posting: 'Java and React.',
    measure: andSkills(19),
    affords: always,
  });
  const kept = (result.structure.skills ?? []).map((g) => g.category);
  assert.ok(kept.includes('Office'), `Office was pinned; kept ${kept.join(', ')}`);
});

test('a pinned tool keeps the line it sits on', async () => {
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: [],
    pinned: [{ place: 'skills', text: 'Docker', label: 'Docker' }],
    posting: 'Java, TypeScript, React, Figma, Prompt Engineering.',
    measure: andSkills(19),
    affords: always,
  });
  assert.ok(
    (result.structure.skills ?? []).some((g) => /Docker/.test(g.items)),
    'the line holding the pinned tool survives',
  );
});

test('a pinned bullet is not trimmed', async () => {
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: [cut('job four')],
    pinned: [{ place: 'bullet', text: 'job four', label: 'that bullet' }],
    posting: 'Nothing matches.',
    measure: andSkills(19),
    affords: always,
  });
  assert.ok(bulletsOf(result.structure).includes('job four'), 'the pinned sentence is still on the page');
});

test('a page that cannot be reached is cut as far as it goes, not abandoned', async () => {
  /*
   * Everything pinned and the meter set so trimming and skills together are
   * not enough — and the pins turn out not to be the reason.
   *
   * This test used to assert the opposite of both halves: that nothing was
   * cut, and that the warning named the pins. Both were wrong, and together
   * they are the bug six real three-page resumes shipped with.
   *
   * Nothing is droppable here because this profile HAS two jobs and two
   * projects and the floors are two of each — the pins block nothing, and
   * removing them changes no page count. So the warning may not blame them.
   * And the trims that are available take it from four pages to three, so
   * they are worth taking: the person is handed the shortest resume the app
   * could reach, not the longest.
   */
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: [],
    pinned: [
      { place: 'experience', text: 'Droady', label: 'Droady' },
      { place: 'experience', text: 'Kudi Kitchen', label: 'Kudi Kitchen' },
      { place: 'projects', text: 'FraudWatch', label: 'FraudWatch' },
      { place: 'projects', text: 'MealApp', label: 'MealApp' },
    ],
    posting: 'Nothing matches.',
    measure: andSkills(8),
    affords: always,
  });

  assert.equal(result.structure.experience.length, 2, 'nothing pinned was dropped');
  assert.equal(result.structure.projects.length, 2);
  /*
   * Four pages down to three, and no further.
   *
   * Trimming to the floors reaches three, and those cuts are kept because
   * they bought a page. Going on to two would mean taking every entry down to
   * a single bullet — and one page is out of reach either way, because no
   * entry here is droppable at all. A floor gives to MEET the rule, not to
   * approach it: spending the depth of every entry on a resume that is still
   * over the limit takes the cost and leaves the rule broken anyway.
   */
  assert.equal(result.pages, 3);
  assert.ok(result.log.length > 0, 'and what came off is on the record');
  assert.doesNotMatch(result.log.join(' '), /single bullet/, 'nothing was stripped for a rule it cannot meet');
  for (const entry of [...result.structure.experience, ...result.structure.projects]) {
    assert.ok((entry.bullets ?? []).length >= 1, 'and no entry is empty');
  }
  assert.match(result.warnings[0] ?? '', /came down from 4 pages to 3 pages/);
  assert.doesNotMatch(
    result.warnings[0] ?? '',
    /You asked to keep/,
    'the pins blocked no cut here, so they may not be blamed for the page',
  );
});

test('a pin for something already gone is ignored', async () => {
  /*
   * Pins are kept with the application and the resume is rebuilt from the
   * profile every time, so a pin outlives what it named: a bullet since
   * reworded, a skill taken out of the profile, a job deleted. Treated as
   * breakable, it would report the page rule as unmeetable on every later
   * tailor over a sentence nothing could satisfy.
   */
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: [],
    pinned: [{ place: 'experience', text: 'A job they deleted', label: 'A job they deleted' }],
    posting: 'Java and React.',
    measure: andSkills(19),
    affords: always,
  });
  assert.equal(result.pages, 1);
  assert.equal(result.warnings.length, 0, 'no warning about a pin nothing could keep');
  assert.ok(result.log.length > 0, 'and the fit went ahead as usual');
});

test('no pins at all behaves exactly as before', async () => {
  const withNone = await fitToPages(PINNED, {
    target: 1, cuts: [], posting: 'Java and React.', measure: andSkills(19), affords: always,
  });
  const withEmpty = await fitToPages(PINNED, {
    target: 1, cuts: [], pinned: [], posting: 'Java and React.', measure: andSkills(19), affords: always,
  });
  assert.deepEqual(withEmpty.log, withNone.log);
  assert.deepEqual((withEmpty.structure.skills ?? []).map((g) => g.category), (withNone.structure.skills ?? []).map((g) => g.category));
});

test('a pinned entry is never dropped', async () => {
  /*
   * The law, stated once and tested generally.
   *
   * It replaces two checks that named a particular employer, from a bug
   * report about one person's resume. "Aegon must be on every resume" is a
   * fact about one account; "a pinned entry is never dropped" is the rule the
   * app actually owes everybody, and the account is one instance of it.
   *
   * Every entry is pinned here and the meter is set so the page cannot be
   * reached, which is the hardest case: the fitter has nothing it is allowed
   * to spend and must say so rather than spend one anyway.
   */
  const everything = [
    ...PINNED.experience.map((e) => ({ place: 'experience' as const, text: e.org, label: e.org })),
    ...PINNED.projects.map((p) => ({ place: 'projects' as const, text: p.name, label: p.name })),
  ];
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: PINNED.experience.map((e) => drop('experience', e.org, e.dates)),
    pinned: everything,
    posting: 'Nothing matches anything.',
    measure: andSkills(6),
    affords: always,
  });

  assert.deepEqual(
    result.structure.experience.map((e) => e.org),
    PINNED.experience.map((e) => e.org),
    'every pinned job is still there',
  );
  assert.deepEqual(
    result.structure.projects.map((p) => p.name),
    PINNED.projects.map((p) => p.name),
    'and every pinned project',
  );
  /*
   * And the reason given is the true one. Every entry is pinned, but every
   * entry is also under its floor — two jobs against a floor of two, two
   * projects against a floor of two — so not one cut was blocked by a pin.
   * Blaming the pins here sends somebody off to unpin a job that was never
   * the problem.
   */
  assert.doesNotMatch(result.warnings[0] ?? '', /You asked to keep/);
  assert.match(result.warnings[0] ?? '', /shortest it reaches/);
});

test('a pinned entry is never dropped, whatever the model ranked first', async () => {
  // The ranking is the model's and the pin is the person's. Measured on a
  // real run: a model ranked a wealth-management job last for a robotics
  // posting — defensible relevance, and not its call to make.
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: [drop('experience', 'Kudi Kitchen', 'Jan 2024 – Aug 2024')],
    pinned: [{ place: 'experience', text: 'Kudi Kitchen', label: 'Kudi Kitchen' }],
    posting: 'Nothing matches.',
    measure: andSkills(19),
    affords: always,
  });
  assert.ok(result.structure.experience.some((e) => e.org === 'Kudi Kitchen'));
  assert.equal(result.pages, 1, 'and it still fits, because something unpinned gave');
});

// ── the cap ────────────────────────────────────────────────────────────────
//
// Measured across eleven real resumes: the ones that ran long had skills
// trimmed to three, and the ones that fitted kept whatever the model returned
// — five or six, the same items reordered under new headings. The longest
// section on the page was sized by whether something ELSE ran over.

const SIX: ResumeStructure = {
  ...RESUME,
  skills: [
    { category: 'Languages', items: 'Java, TypeScript' },
    { category: 'Frontend', items: 'React, Figma' },
    { category: 'AI & Data', items: 'Prompt Engineering' },
    { category: 'Office', items: 'Excel, PowerPoint' },
    { category: 'Tools', items: 'Git, Docker' },
    { category: 'Other', items: 'Scrum, SDLC' },
  ],
};

test('six skills lines are capped at five on a resume that already fits', async () => {
  const meter = byLines(100);
  const result = await fitToPages(SIX, {
    target: 1,
    cuts: [],
    posting: 'Java, TypeScript, React, Figma, Prompt Engineering, Git, Docker.',
    measure: meter.measure,
    affords: always,
  });

  assert.equal(result.pages, 1, 'it was never over the limit');
  assert.equal((result.structure.skills ?? []).length, 5);
  const kept = (result.structure.skills ?? []).map((g) => g.category);
  assert.equal(kept.includes('Other'), false, `the line the posting never mentions goes; kept ${kept.join(', ')}`);
  assert.match(result.log[0] ?? '', /Technical Skills was 6 lines/);
});

test('five lines are left alone', async () => {
  const result = await fitToPages(PINNED, {
    target: 1,
    cuts: [],
    posting: 'Nothing matches.',
    measure: byLines(100).measure,
    affords: always,
  });
  assert.equal((result.structure.skills ?? []).length, 5);
  assert.deepEqual(result.log, [], 'and nothing is claimed about them');
});

test('a pinned line beats the cap', async () => {
  // They asked. The cap is the app's own judgement and loses to theirs.
  const result = await fitToPages(SIX, {
    target: 1,
    cuts: [],
    pinned: [
      { place: 'skills', text: 'Other', label: 'the Other line' },
      { place: 'skills', text: 'Office', label: 'the Office line' },
    ],
    posting: 'Java and React only.',
    measure: byLines(100).measure,
    affords: always,
  });
  const kept = (result.structure.skills ?? []).map((g) => g.category);
  assert.ok(kept.includes('Other') && kept.includes('Office'), `kept ${kept.join(', ')}`);
  assert.equal(kept.length, 5, 'the cap still takes the one unpinned line it can');
});

test('the cap applies before the page is measured, not after', async () => {
  // The whole point: it is not a page decision. The meter here would never
  // ask for a cut, and the cap happens anyway.
  const meter = byLines(100);
  await fitToPages(SIX, {
    target: 2, cuts: [], posting: 'Java.', measure: meter.measure, affords: always,
  });
  assert.equal(meter.seen.length, 1, 'measured once, on the capped resume');
});

test('a resume that is also over the page keeps both accounts', async () => {
  const result = await fitToPages(SIX, {
    target: 1,
    cuts: [],
    posting: 'Java, TypeScript, React.',
    measure: andSkills(19),
    affords: always,
  });
  assert.match(result.log[0] ?? '', /Technical Skills was 6 lines/);
  assert.ok(result.log.some((l) => /to fit one page/.test(l)), `log was ${JSON.stringify(result.log)}`);
});

// ── which project gives first ─────────────────────────────────────────────

test('the project whose tech the posting does not ask for goes first', async () => {
  /*
   * Measured on fourteen real applications: the only Python project was
   * taken off NINE of the eleven postings that ask for Python, because it
   * finished in August while the others say Present — so it sat nearer the
   * end of a date-ordered list and the fitter reached it first.
   */
  const threeProjects: ResumeStructure = {
    ...RESUME,
    projects: [
      { name: 'Resumi', tech: 'Next.js, TypeScript', dates: 'Jun 2026 – Present', bullets: ['a', 'b'] },
      { name: 'MealApp', tech: 'React Native, Expo', dates: 'May 2026 – Present', bullets: ['c', 'd'] },
      { name: 'Rate Limit Lab', tech: 'Python, FastAPI, pytest', dates: 'Jul 2026 – Aug 2026', bullets: ['e', 'f'] },
    ],
  };
  // 24 lines; trimming to the bullet floor reaches 20, and one page is 16 —
  // so exactly one project has to go, which is the choice under test.
  const meter = byLines(16);
  const result = await fitToPages(threeProjects, {
    target: 1,
    cuts: [],
    posting: 'Backend engineer. Python and FastAPI. pytest for testing.',
    measure: meter.measure,
    affords: always,
  });
  const names = result.structure.projects.map((p) => p.name);
  assert.ok(names.includes('Rate Limit Lab'), `the Python project should survive a Python posting: kept ${names.join(', ')}`);
});

test('with nothing to judge on, the date order still decides', async () => {
  // No posting, so there is no relevance signal and the old behaviour stands.
  const meter = byLines(16);
  const result = await fitToPages(
    { ...RESUME, projects: [
      { name: 'Newest', tech: 'Go', dates: 'Jun 2026 – Present', bullets: ['a', 'b'] },
      { name: 'Middle', tech: 'Rust', dates: 'May 2026', bullets: ['c', 'd'] },
      { name: 'Oldest', tech: 'C', dates: 'Jan 2024', bullets: ['e', 'f'] },
    ] },
    { target: 1, cuts: [], posting: '', measure: meter.measure, affords: always },
  );
  const names = result.structure.projects.map((p) => p.name);
  assert.ok(!names.includes('Oldest'), `the oldest gives first when nothing else is known: kept ${names.join(', ')}`);
});

// ── one venture written up twice ──────────────────────────────────────────

test('a project duplicating a job gives before an unrelated project', async () => {
  /*
   * A real resume carried "Kudi Kitchen" under Experience with two bullets
   * and under Technical Projects with three, while four other projects had
   * been cut to fit. Neither copy is deleted by default — but when something
   * has to go, the second write-up of a venture already on the page costs
   * the reader least.
   */
  const twice: ResumeStructure = {
    ...RESUME,
    projects: [
      { name: 'Kudi Kitchen', tech: 'HTML, CSS', dates: '2026', bullets: ['a', 'b'] },
      { name: 'FraudWatch', tech: 'Java', dates: 'Aug 2026', bullets: ['c', 'd'] },
      { name: 'MealApp', tech: 'React', dates: 'Feb 2025', bullets: ['e', 'f'] },
    ],
  };
  const meter = byLines(16);
  const result = await fitToPages(twice, {
    target: 1,
    cuts: [],
    posting: 'Frontend work in HTML and CSS.',
    measure: meter.measure,
    affords: always,
  });
  const names = result.structure.projects.map((p) => p.name);
  assert.ok(
    !names.includes('Kudi Kitchen'),
    `the duplicate should give first even though the posting names its tech: kept ${names.join(', ')}`,
  );
  assert.ok(
    result.structure.experience.some((e) => e.org === 'Kudi Kitchen'),
    'and the job itself is untouched — the venture is still on the page',
  );
});

/*
 * ---------------------------------------------------------------------------
 * Reaching the page rule, and what to save when it cannot be reached.
 *
 * Six real tailors saved THREE-page resumes against a one-page rule in three
 * weeks, every one of them carrying a warning that blamed two pinned jobs.
 * Replayed through the real fitter and the real compiler, with no budget
 * pressure and no failed compiles, the production warning reproduced word for
 * word — and so did the thing it was hiding: the fitter had a two-page version
 * in its hand and saved the three-page original instead, because two was not
 * one. Removing the pins changed nothing, so the sentence was also false.
 *
 * These are that case, as small as it will go.
 * ---------------------------------------------------------------------------
 */

/** Three pages untouched, two once anything at all comes off, and never one. */
const threeThenTwo = (original: ResumeStructure) => async (s: ResumeStructure) =>
  bulletsOf(s).length === bulletsOf(original).length &&
  (s.skills ?? []).length === (original.skills ?? []).length &&
  s.experience.length === original.experience.length &&
  s.projects.length === original.projects.length
    ? 3
    : 2;

test('a shorter resume beats a longer one that breaks the same rule', async () => {
  const result = await fitToPages(RESUME, {
    target: 1,
    targetIsTheirs: true,
    cuts: [cut('job four'), cut('kudi four'), cut('project four')],
    measure: threeThenTwo(RESUME),
    affords: always,
  });

  assert.equal(result.pages, 2, 'the two-page version is what saves, not the three-page original');
  assert.ok(
    bulletsOf(result.structure).length < bulletsOf(RESUME).length,
    'and it is genuinely shorter than what came in',
  );
  assert.ok(result.log.length > 0, 'with what came off on the record');
  assert.match(result.warnings[0] ?? '', /came down from 3 pages to 2 pages/);
  assert.match(result.warnings[0] ?? '', /your rules ask for one page/);
});

test('cuts that buy no page at all are still put back', async () => {
  /*
   * The other half of the same rule, and the reason it is "a page" rather
   * than "the target". A resume that gave up ten sentences and is still the
   * same length is strictly worse than the one it started as — the person
   * paid and got nothing. That case is unchanged.
   */
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('job four'), cut('kudi four')],
    measure: async () => 2,
    affords: always,
  });

  assert.equal(result.pages, 2);
  assert.deepEqual(bulletsOf(result.structure), bulletsOf(RESUME), 'nothing was spent for nothing');
  assert.deepEqual(result.log, []);
});

/**
 * The floors, at exactly the shape production reached them in.
 *
 * Three jobs, two projects, two bullets apiece, five skills lines: the app's
 * own floors with nothing left that the cutter is allowed to take. Measured
 * with tectonic on a real profile, that shape is TWO pages, and the same
 * shape at one bullet an entry is ONE. So a one-page rule was reachable the
 * whole time and the fitter reported it as impossible.
 */
const AT_THE_FLOOR: ResumeStructure = {
  name: 'Priya Raman',
  contact: { email: 'p@example.com' },
  education: [{ school: 'A university', location: 'Toronto, ON', degree: 'BASc', dates: '2023 – 2028', bullets: ['Coursework'] }],
  experience: [
    { title: 'Engineer', org: 'One', location: 'Toronto, ON', dates: '2026', bullets: ['one a', 'one b'] },
    { title: 'Assistant', org: 'Two', location: 'Toronto, ON', dates: '2025', bullets: ['two a', 'two b'] },
    { title: 'Developer', org: 'Three', location: 'Toronto, ON', dates: '2024', bullets: ['three a', 'three b'] },
  ],
  projects: [
    { name: 'Alpha', tech: 'Rust', dates: '2026', bullets: ['alpha a', 'alpha b'] },
    { name: 'Beta', tech: 'Go', dates: '2025', bullets: ['beta a', 'beta b'] },
  ],
  skills: [
    { category: 'Languages', items: 'Rust, Go' },
    { category: 'Web', items: 'React, Next.js' },
    { category: 'Data', items: 'PostgreSQL, Redis' },
    { category: 'Cloud', items: 'AWS, Docker' },
    { category: 'Tools', items: 'Git, Make' },
  ],
};

test('a page reachable only by stripping every entry is offered, not taken', async () => {
  /*
   * Eighteen lines to a page: at the floor this is 25 and runs to two, and
   * there is nothing left to drop — three jobs against a floor of three, two
   * projects against a floor of two, and no entry above two bullets. The only
   * way to one page is through the bullet floor.
   */
  const at = (thinToFit?: boolean) =>
    fitToPages(AT_THE_FLOOR, {
      target: 1,
      targetIsTheirs: true,
      cuts: [],
      posting: 'Rust, Go, React, PostgreSQL, AWS.',
      // 18 lines is partial thinning and still two pages here; only 15 — one
      // bullet on every entry — is one.
      measure: andSkills(16),
      affords: always,
      thinToFit,
    });

  /*
   * Nobody has been asked, so nobody is handed a page of one-line entries.
   * One page IS reachable here and the app knows it — it compiled that version
   * to find out — and holding the limit costs every entry on the page. Which
   * of those two somebody wants depends on whether "one page" was a hard
   * constraint or a preference for brevity, and the app cannot tell.
   */
  const unasked = await at(undefined);
  assert.equal(unasked.pages, 2, 'it runs over rather than stripping the page unasked');
  assert.equal(unasked.choice, 'limit_or_depth', 'and the screen is told there is a choice');
  assert.match(unasked.warnings.join(' '), /only by cutting every entry on it back to a single line/);
  assert.doesNotMatch(unasked.log.join(' '), /single bullet/, 'nothing was stripped');

  // And with the answer, it does what they asked.
  const held = await at(true);
  assert.equal(held.pages, 1, 'the limit is held');
  assert.equal(held.choice, null, 'nothing left to ask');
  assert.deepEqual(
    held.structure.experience.map((e) => e.org),
    ['One', 'Two', 'Three'],
    'and no job was dropped to get there — the job floor is on no rung',
  );
  // The project floor and the bullet floor have both given by this point.
  assert.equal(held.structure.projects.length, 1);
  for (const entry of [...held.structure.experience, ...held.structure.projects]) {
    assert.ok((entry.bullets ?? []).length > 0, `${JSON.stringify(entry)} kept no bullets`);
  }
  assert.match(held.log.join(' '), /down to a single bullet/, 'and the thinning is said out loud');

  // The other answer is the one the app takes on its own, and says why.
  const deep = await at(false);
  assert.equal(deep.pages, 2);
  assert.equal(deep.choice, 'limit_or_depth');
});

test('the bullet floor holds whenever the page can be reached without it', async () => {
  // Same resume, a page that fits at the ordinary floor. Nothing is thinned.
  const result = await fitToPages(AT_THE_FLOOR, {
    target: 1,
    cuts: [],
    posting: 'Rust, Go, React, PostgreSQL, AWS.',
    measure: andSkills(23),
    affords: always,
  });

  assert.equal(result.pages, 1);
  for (const entry of [...result.structure.experience, ...result.structure.projects]) {
    assert.equal((entry.bullets ?? []).length, 2, 'two bullets an entry, as the floor asks');
  }
  assert.doesNotMatch(result.log.join(' '), /single bullet/);
});

test('running out of time before any cut is tried is said, not swallowed', async () => {
  /*
   * This returned the full over-length resume with an empty warnings array, so
   * a tailor that ate its clock saved three pages against a one-page rule and
   * reported nothing. Five real tailors in three weeks came out of this branch.
   */
  let left = 1;
  const result = await fitToPages(RESUME, {
    target: 1,
    targetIsTheirs: true,
    cuts: [cut('job four')],
    measure: async () => 3,
    affords: () => left-- > 0,
  });

  assert.equal(result.pages, 3);
  assert.deepEqual(bulletsOf(result.structure), bulletsOf(RESUME), 'nothing was cut');
  assert.match(result.warnings[0] ?? '', /not enough time left/);
  assert.match(result.warnings[0] ?? '', /runs to 3 pages and your rules ask for one page/);
});

/** Four projects, so the project floor is not what stops a drop. */
const FOUR_PROJECTS: ResumeStructure = {
  ...RESUME,
  projects: [
    { name: 'FraudWatch', tech: 'Java', dates: 'Aug 2026', bullets: ['project one', 'project two'] },
    { name: 'MealApp', tech: 'React', dates: 'Feb 2025', bullets: ['meal one', 'meal two'] },
    { name: 'LedgerFlow', tech: 'Go', dates: 'Jan 2025', bullets: ['ledger one', 'ledger two'] },
    { name: 'Hangarwise', tech: 'Python', dates: 'Jun 2024', bullets: ['hangar one', 'hangar two'] },
  ],
};

test('a pin is blamed for the page only when removing it would have fitted', async () => {
  /*
   * The sentence that was wrong six times in production, now earned.
   *
   * One page is reachable here and exactly one thing stands in the way: a
   * project the person asked to keep. That is measured rather than assumed —
   * everything including what the pins protect is applied and compiled, and
   * only because THAT reaches the rule does the warning name the pin.
   */
  const onlyWithout = async (s: ResumeStructure) =>
    (s.projects ?? []).some((p) => p.name === 'FraudWatch') ? 2 : 1;

  const result = await fitToPages(FOUR_PROJECTS, {
    target: 1,
    targetIsTheirs: true,
    cuts: [drop('projects', 'FraudWatch', 'Aug 2026')],
    pinned: [{ place: 'projects', text: 'FraudWatch', label: 'FraudWatch' }],
    measure: onlyWithout,
    affords: always,
  });

  assert.ok(
    result.structure.projects.some((p) => p.name === 'FraudWatch'),
    'the pin is kept',
  );
  assert.equal(result.pages, 2, 'and the page rule is what gives');
  assert.match(result.warnings[0] ?? '', /You asked to keep FraudWatch/);
  assert.match(result.warnings[0] ?? '', /the page rule is the one that gives/);
});

test('a pin that blocks no cut is never blamed for the page', async () => {
  /*
   * The same resume, the same pin, and a length no cut can fix. The pin is
   * still kept and still irrelevant to why this is long, so naming it would
   * send somebody off to unpin a project that was never the problem.
   */
  const result = await fitToPages(FOUR_PROJECTS, {
    target: 1,
    cuts: [drop('projects', 'FraudWatch', 'Aug 2026')],
    pinned: [{ place: 'projects', text: 'FraudWatch', label: 'FraudWatch' }],
    measure: async () => 2,
    affords: always,
  });

  assert.doesNotMatch(result.warnings[0] ?? '', /You asked to keep/);
  assert.match(result.warnings[0] ?? '', /will not fit/);
});

test('the line a testing posting asks for is not the one the cap drops', async () => {
  /*
   * Measured across fourteen real postings, the Testing & QA line was the one
   * the cap spent on ELEVEN of them — including, worst of all, a Quality
   * Assurance / Test posting. The cause was not the floor and not the cap: it
   * was that a skills line is scored on how many of its terms the posting
   * mentions, and a QA posting names the practice rather than the tools. It
   * says "software testing", "test plans", "quality assurance"; the line says
   * pytest, Selenium, JUnit. Nothing matched, so the most on-point line on the
   * page scored zero — and the heading that would have said so was offered to
   * the scorer as the single literal term "Testing & QA", which no posting
   * contains either.
   */
  const sixLines: ResumeStructure = {
    ...RESUME,
    skills: [
      { category: 'Languages', items: 'Python, TypeScript, Go' },
      { category: 'Web', items: 'React, Next.js' },
      { category: 'Data', items: 'PostgreSQL, Redis' },
      { category: 'Cloud & DevOps', items: 'Docker, AWS' },
      { category: 'Practices', items: 'Code Review, Agile' },
      // Listed last, which is where the tie-break used to send it.
      { category: 'Testing & QA', items: 'pytest, Selenium, JUnit' },
    ],
  };
  const qaPosting =
    'Quality assurance internship. You will own software testing for two squads: writing test plans, ' +
    'building regression coverage and reporting defects. We care about test automation.';

  const result = await fitToPages(sixLines, {
    target: 1,
    cuts: [],
    posting: qaPosting,
    measure: async () => 1,
    affords: always,
  });

  const kept = (result.structure.skills ?? []).map((g) => g.category);
  assert.equal(kept.length, 5, 'six lines are still capped to five');
  assert.ok(kept.includes('Testing & QA'), `a QA posting dropped the QA line: kept ${kept.join(', ')}`);
});

test('a two-word heading is not worth more than a tool the employer named', async () => {
  /*
   * Counting the heading per word quietly outweighed the items. On a real
   * posting that named no tool at all, a fifty-item "AI & Data" line matching
   * NONE of its items scored two — one each for "AI" and "Data", words almost
   * every technical posting contains — and outranked an eight-item Languages
   * line. The heading says what the line is about; it does not say the
   * employer asked for any of it.
   */
  const twoLines: ResumeStructure = {
    ...RESUME,
    skills: [
      { category: 'AI & Data', items: 'Nothing, They, Asked, For' },
      { category: 'Languages', items: 'Python, Go' },
      { category: 'Spare', items: 'Filler one, Filler two' },
      { category: 'Spare two', items: 'Filler three' },
      { category: 'Spare three', items: 'Filler four' },
      { category: 'Spare four', items: 'Filler five' },
    ],
  };
  // Says AI and says data, and names exactly one real tool: Python.
  const posting = 'We work on AI over large data sets. You will write Python.';

  const result = await fitToPages(twoLines, {
    target: 1,
    cuts: [],
    posting,
    measure: async () => 1,
    affords: always,
  });

  const kept = (result.structure.skills ?? []).map((g) => g.category);
  assert.ok(kept.includes('Languages'), `dropped the line naming the one tool they asked for: ${kept.join(', ')}`);
});

test('a whole project goes before every entry is stripped to one line', async () => {
  /*
   * The order the floors break in, which matters more than either floor.
   *
   * Compiled on a real profile, the two ways out of a floor that cannot reach
   * one page:
   *
   *     3 jobs, 2 projects, 2 bullets each   10 bullets   2 pages
   *     3 jobs, 2 projects, 1 bullet each     5 bullets   1 page
   *     3 jobs, 1 project,  2 bullets each    8 bullets   1 page
   *
   * Both reach the page. One keeps eight bullets and leaves every surviving
   * entry readable; the other keeps five and leaves nothing on the page with
   * any depth. `MIN_BULLETS` is two because depth is what a reader learns
   * from, so the same argument decides the order in which it breaks: a whole
   * entry before the depth of all of them.
   *
   * Here 23 lines is two pages and 19 is one, so dropping the project is
   * enough and nothing should be thinned.
   */
  const result = await fitToPages(AT_THE_FLOOR, {
    target: 1,
    targetIsTheirs: true,
    cuts: [],
    posting: 'Rust, Go, React, PostgreSQL, AWS.',
    measure: andSkills(19),
    affords: always,
  });

  assert.equal(result.pages, 1, 'the page rule is met');
  assert.equal(result.structure.projects.length, 1, 'one project went');
  assert.equal(result.structure.experience.length, 3, 'and no job did');
  for (const entry of [...result.structure.experience, ...result.structure.projects]) {
    assert.equal((entry.bullets ?? []).length, 2, 'every entry left is still readable');
  }
  assert.doesNotMatch(result.log.join(' '), /single bullet/);
  assert.match(result.log.join(' '), /Dropped 1 project/);
});

test('and the bullet floor still gives when dropping one is not enough', async () => {
  // 19 lines is still two pages here; only 18 — one bullet an entry — is one.
  const result = await fitToPages(AT_THE_FLOOR, {
    target: 1,
    targetIsTheirs: true,
    cuts: [],
    posting: 'Rust, Go, React, PostgreSQL, AWS.',
    measure: andSkills(18),
    affords: always,
    thinToFit: true,
  });

  assert.equal(result.pages, 1, 'the page rule is still met');
  assert.match(result.log.join(' '), /single bullet/, 'and the thinning is said out loud');
});

test('the project floor holds when the page can be reached without it', async () => {
  const result = await fitToPages(AT_THE_FLOOR, {
    target: 1,
    cuts: [],
    posting: 'Rust, Go, React, PostgreSQL, AWS.',
    measure: andSkills(23),
    affords: always,
  });

  assert.equal(result.pages, 1);
  assert.equal(result.structure.projects.length, 2, 'two projects, as the floor asks');
  assert.equal(result.structure.experience.length, 3);
});

test('the job floor is on no rung of the ladder', async () => {
  /*
   * Deliberately not a knob, and the measurement above is why it does not
   * need to be: one page was reachable with all three jobs. Asked for once,
   * the answer was *"just one experience is crazy, it makes me look like I
   * don't have any experience in a workplace in life"* — so however far the
   * page rule is out of reach, three jobs stay where there are three to keep.
   */
  const result = await fitToPages(AT_THE_FLOOR, {
    target: 1,
    cuts: [],
    posting: 'Rust, Go, React, PostgreSQL, AWS.',
    // No page is reachable at all, so every rung is tried and refused.
    measure: andSkills(4),
    affords: always,
  });

  assert.equal(result.structure.experience.length, 3, 'all three jobs stay');
});

test('a promise kept at the cost of the whole page says so', async () => {
  /*
   * The worst version of this is the one that warns about nothing.
   *
   * `pinsDecide` was only consulted on the way out of a failure — the rule was
   * missed, who is to blame. But the rule can be MET and still have cost
   * everything: measured on a real profile and posting, two pinned jobs make
   * one page reachable only by stripping all seven surviving entries to a
   * single bullet, where the same resume with those two unpinned fits on one
   * page at full depth with nothing dropped and nothing thinned. Nothing
   * warned, because the rule was met — so the only way to learn it was to
   * delete a rule and tailor again to see what changed.
   */
  /*
   * Four jobs, so the floor of three leaves exactly one droppable — and the
   * pin is on it. With two jobs, as RESUME has, the floor protects Droady by
   * itself, the pin blocks no cut at all, and the app is right to say nothing.
   */
  const fourJobs: ResumeStructure = {
    ...RESUME,
    /*
     * Droady is the OLDEST, which is the one the fallback takes first — so the
     * pin genuinely blocks a cut the app wanted to make. Pinned anywhere else
     * it blocks nothing (the app would have dropped a different job), the
     * promise costs the page nothing, and the app is right to say nothing.
     */
    experience: [
      { title: 'Engineer', org: 'Northwind', location: 'Oshawa, ON', dates: '2026', bullets: ['n one', 'n two', 'n three'] },
      { title: 'Analyst', org: 'Grand River', location: 'Oshawa, ON', dates: '2025', bullets: ['g one', 'g two', 'g three'] },
      { title: 'Developer', org: 'Kudi Kitchen', location: 'Oshawa, ON', dates: '2024', bullets: ['k one', 'k two', 'k three'] },
      { title: 'Server', org: 'Droady', location: 'Oshawa, ON', dates: '2023', bullets: ['d one', 'd two', 'd three'] },
    ],
    projects: [
      { name: 'FraudWatch', tech: 'Java', dates: '2026', bullets: ['p one', 'p two', 'p three'] },
      { name: 'MealApp', tech: 'React', dates: '2025', bullets: ['m one', 'm two', 'm three'] },
    ],
    skills: [
      { category: 'Languages', items: 'Java, TypeScript' },
      { category: 'Frontend', items: 'React, Figma' },
      { category: 'Data', items: 'PostgreSQL' },
      { category: 'Office', items: 'Excel' },
      { category: 'Tools', items: 'Git' },
    ],
  };

  const onlyWithout = async (s: ResumeStructure) => {
    const bullets = bulletsOf(s).length;
    // Without the pinned job it fits at full depth; with it, only once thinned.
    if (!s.experience.some((e) => e.org === 'Droady')) return 1;
    return bullets <= 6 ? 1 : 2;
  };

  const result = await fitToPages(fourJobs, {
    target: 1,
    targetIsTheirs: true,
    cuts: [],
    pinned: [{ place: 'experience', text: 'Droady', label: 'Droady' }],
    measure: onlyWithout,
    affords: always,
    // They have said they would rather hold the limit, so the page is thinned
    // — and what the promise cost in order to do it is what this reports.
    thinToFit: true,
  });

  assert.equal(result.pages, 1, 'the rule is met');
  assert.ok(
    result.structure.experience.some((e) => e.org === 'Droady'),
    'and the promise is kept',
  );
  assert.match(result.warnings.join(' '), /what keeping Droady costs/);
  assert.match(result.warnings.join(' '), /fits with everything on it/);
});

test('a pin that costs the page nothing is still not mentioned', async () => {
  // The same sentence is worthless if it fires on every pinned resume. It is
  // measured: removing the pins has to actually change the outcome.
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [],
    pinned: [{ place: 'experience', text: 'Droady', label: 'Droady' }],
    measure: async () => 1,
    affords: always,
  });

  assert.deepEqual(result.warnings, []);
});

test('the strongest entries keep their detail when the rest are thinned', async () => {
  /*
   * The middle rung, and the reason there is one.
   *
   * A page of one-line entries is not what the bullet floor is for — the floor
   * is there because a reader learns more from detail on what stayed. That
   * argument does not stop applying when the limit is tight; it stops applying
   * to every entry equally. So the entries this employer asked for most keep
   * what they say and the rest become a line each.
   *
   * Eighteen lines a page is where that rung is the one that fits: the floors
   * are 23, dropping the weakest project reaches 19, and thinning all but the
   * strongest three reaches 18.
   */
  const result = await fitToPages(AT_THE_FLOOR, {
    target: 1,
    targetIsTheirs: true,
    cuts: [],
    posting: 'Rust, Go, React, PostgreSQL, AWS.',
    measure: andSkills(18),
    affords: always,
  });

  assert.equal(result.pages, 1, 'the limit is met');
  assert.equal(result.choice, null, 'and without asking them anything');
  const entries = [...result.structure.experience, ...result.structure.projects];
  /*
   * A floor on how many keep their detail, not a quota. The walk-back looks
   * for the fewest cuts that reach the page, so where thinning one entry is
   * enough, four keep theirs — `DEPTH_KEPT` is the guarantee, not the target.
   */
  const deep = entries.filter((e) => (e.bullets ?? []).length >= 2).length;
  assert.ok(deep >= DEPTH_KEPT, `only ${deep} entries kept their detail, expected at least ${DEPTH_KEPT}`);
  assert.ok(
    entries.some((e) => (e.bullets ?? []).length === 1),
    'and the rest are a line each',
  );
  // Never an empty heading, whatever the limit costs.
  for (const entry of entries) assert.ok((entry.bullets ?? []).length > 0);
});

test('an offer is only made when holding the limit is actually possible', async () => {
  /*
   * "It can be made to fit" is not a sentence to write on a resume that
   * cannot. The gated rung is compiled either way — measuring costs a compile
   * and changes nothing, and it is the whole difference between an offer and
   * a guess. Here nothing fits at any depth, so there is nothing to offer and
   * the honest failure wording stands.
   */
  const result = await fitToPages(RESUME, {
    target: 1,
    cuts: [cut('job four'), cut('kudi four')],
    measure: async () => 2,
    affords: always,
  });

  assert.equal(result.choice, null, 'no choice was available, so none is offered');
  assert.doesNotMatch(result.warnings.join(' '), /can be made to fit/);
  assert.match(result.warnings.join(' '), /will not fit/);
});

test('a two-page limit is honoured as that person set it', async () => {
  /*
   * The limit is whatever their own rules say and the app never assumes one.
   * Same resume, same meter, three different people: one with a one-page rule,
   * one with two, one with none at all — who gets Resumi's own default and is
   * told so in those words rather than being quoted a rule they never wrote.
   */
  const at = (target: number, theirs: boolean) =>
    fitToPages(AT_THE_FLOOR, {
      target,
      targetIsTheirs: theirs,
      cuts: [],
      posting: 'Rust, Go, React, PostgreSQL, AWS.',
      measure: andSkills(13),
      affords: always,
    });

  const onePage = await at(1, true);
  const twoPages = await at(2, true);
  assert.ok(onePage.pages !== null && twoPages.pages !== null);
  assert.ok(
    twoPages.pages <= 2 && (onePage.pages ?? 0) >= (twoPages.pages ?? 0),
    `one-page rule reached ${onePage.pages}, two-page rule reached ${twoPages.pages}`,
  );
  // A two-page person keeps more of their resume than a one-page person.
  assert.ok(
    bulletsOf(twoPages.structure).length >= bulletsOf(onePage.structure).length,
    'the tighter limit should not keep more',
  );

  const theirs = await at(1, true);
  const ours = await at(1, false);
  assert.match(theirs.warnings.concat(theirs.log).join(' '), /your rules/);
  assert.doesNotMatch(ours.warnings.concat(ours.log).join(' '), /your rules/);
});

/*
 * ---------------------------------------------------------------------------
 * Their first skills line survives the page.
 *
 * skillsFor guarantees a person's first group a line. On a real re-tailor the
 * fitter then needed one line back and dropped the line that answered the
 * posting least — Languages, the guaranteed one. "Dropped 1 skills line to fit
 * one page: Languages", one step after it was promised.
 * ---------------------------------------------------------------------------
 */

const FOUR_LINES: ResumeStructure = {
  ...AT_THE_FLOOR,
  skills: [
    { category: 'Languages', items: 'Python, SQL, Go, Rust' },
    { category: 'Databases', items: 'PostgreSQL, Database Design, Data Modeling, Indexing, Replication, Backups' },
    { category: 'Data', items: 'Data Pipelines, Data Integration, Airflow, dbt, Spark, Kafka' },
    { category: 'Tools', items: 'Data Governance, Git, Docker, Jira, Linux, Postman' },
  ],
};
const DB_POSTING = 'Database analyst. Database design, data modeling, data integration, data pipelines, data governance.';

test('the protected skills line is never the one dropped', async () => {
  // One line has to go. Unprotected, it is Languages — the line the posting
  // names nothing from.
  const unprotected = await fitToPages(FOUR_LINES, {
    target: 1, cuts: [], posting: DB_POSTING, measure: andSkills(23), affords: always,
  });
  assert.ok(!(unprotected.structure.skills ?? []).some((g) => g.category === 'Languages'), 'the test needs Languages to be the weakest line');

  const kept = await fitToPages(FOUR_LINES, {
    target: 1, cuts: [], posting: DB_POSTING, measure: andSkills(23), affords: always, keepSkillLine: 'Languages',
  });
  const lines = (kept.structure.skills ?? []).map((g) => g.category);
  assert.ok(lines.includes('Languages'), `Languages was dropped: ${lines.join(', ')}`);
  assert.equal(kept.pages, 1, 'and the page is still met — another line gave instead');
});

test('the cap never drops the protected line either', () => {
  // The extra line answers the posting once; Languages answers it not at all,
  // so without protection Languages is the one the cap takes.
  const five = { ...FOUR_LINES, skills: [...(FOUR_LINES.skills ?? []), { category: 'Governance', items: 'Data Governance' }] };
  const unprotected = cappedSkills(five, DB_POSTING, [], 4);
  assert.ok(!(unprotected.structure.skills ?? []).some((g) => g.category === 'Languages'), 'the test needs Languages to be the weakest');
  const capped = cappedSkills(five, DB_POSTING, [], 4, 'Languages');
  assert.ok((capped.structure.skills ?? []).some((g) => g.category === 'Languages'));
  assert.equal((capped.structure.skills ?? []).length, 4);
});

test('no skill term is cut on its own to make room — a whole unprotected line goes instead', async () => {
  /*
   * Term-by-term shortening was tried and taken out: the search keeps the
   * shortest prefix of cuts, so early cuts ride along with every later one,
   * and on a real re-tailor it stripped PostgreSQL and SQL off a Database
   * Analyst resume to make room for dropping two jobs. What survives on the
   * page is whole lines, the protected one always among them.
   */
  const result = await fitToPages(FOUR_LINES, {
    target: 1, cuts: [], posting: DB_POSTING, measure: andSkills(23), affords: always, keepSkillLine: 'Languages',
  });
  for (const line of result.structure.skills ?? []) {
    const before = (FOUR_LINES.skills ?? []).find((g) => g.category === line.category)!;
    assert.equal(line.items, before.items, `${line.category} was shortened term by term`);
  }
  assert.doesNotMatch(result.log.join(' '), /off Technical Skills to fit/);
});
