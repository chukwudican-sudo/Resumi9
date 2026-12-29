import assert from 'node:assert/strict';
import test from 'node:test';
import { splitTerms } from './names';
import { skillChanges, skillsFor, type SkillGroup } from './skillsFor';

/**
 * The skills a tailored resume prints, and the rules that choose them.
 *
 * Every assertion is a rule that holds for everybody. No account is named and
 * no posting is anybody's; the profiles are shaped like the ones that broke —
 * a huge list, a short one, a non-technical one.
 */

const CAP = { lines: 4, terms: 24 };
const terms = (skills: SkillGroup[]) => skills.flatMap((g) => splitTerms(g.items));
const run = (groups: SkillGroup[], posting = '', extra: Partial<Parameters<typeof skillsFor>[0]> = {}) =>
  skillsFor({ groups, posting, resumeText: '', cap: CAP, ...extra });

const HUGE: SkillGroup[] = [
  { category: 'Languages', items: 'Python, TypeScript, JavaScript, JS, SQL, Java, C++, Go, Rust, Bash' },
  { category: 'Frontend', items: 'React, React.js, Next.js, Tailwind, HTML, CSS, Redux, Vite' },
  { category: 'Backend & Databases', items: 'Node.js, NodeJS, FastAPI, Express, PostgreSQL, Postgres, Redis, MongoDB, REST APIs, GraphQL' },
  { category: 'AI & Data', items: 'PyTorch, LangChain, RAG, Embeddings, Claude, ChatGPT, Cursor, GitHub Copilot, Claude Code, Claude API, OpenAI API, pandas, NumPy' },
  { category: 'Cloud & DevOps', items: 'AWS, Docker, Kubernetes, GitHub Actions, Terraform, Vercel, Linux' },
  { category: 'Tools & Practices', items: 'Git, Jira, Agile, Problem solving, Microsoft Office, Microsoft 365, Windows, macOS, Communication, Technical Documentation' },
];

test('the profile is never touched', () => {
  const before = JSON.stringify(HUGE);
  run(HUGE, 'Backend role. Python, PostgreSQL, Docker.');
  assert.equal(JSON.stringify(HUGE), before, 'skillsFor changed the profile it was handed');
});

test('a huge list is cut to the cap, in their own groups', () => {
  const choice = run(HUGE, 'Backend engineer. Python, FastAPI, PostgreSQL, Docker, AWS. REST APIs.');
  assert.ok(choice.skills.length <= CAP.lines, `${choice.skills.length} lines`);
  assert.ok(terms(choice.skills).length <= CAP.terms, `${terms(choice.skills).length} terms`);
  const theirs = new Set(HUGE.map((g) => g.category));
  for (const g of choice.skills) assert.ok(theirs.has(g.category), `"${g.category}" is not one of their headings`);
  for (const g of choice.skills) assert.ok(g.items.trim(), 'an empty group was printed');
});

test('every printed term is one of theirs', () => {
  const theirs = new Set(HUGE.flatMap((g) => splitTerms(g.items)));
  for (const t of terms(run(HUGE, 'Anything. Kubernetes, Go, Scala, Spark.').skills)) {
    assert.ok(theirs.has(t), `"${t}" is not in their profile`);
  }
});

test('what the posting asks for comes first', () => {
  const choice = run(HUGE, 'We need Rust and Terraform experience. Bash scripting a plus.');
  const printed = terms(choice.skills);
  for (const wanted of ['Rust', 'Terraform', 'Bash']) assert.ok(printed.includes(wanted), `${wanted} was asked for and left out`);
  // Asked-for terms lead their own line.
  const languages = choice.skills.find((g) => g.category === 'Languages');
  assert.ok(languages, 'the Languages line was dropped');
  assert.match(languages!.items, /^(Rust|Bash)/, `asked-for terms should lead: ${languages!.items}`);
});

test('AI coding assistants stay off unless the posting names them', () => {
  const plain = terms(run(HUGE, 'Backend engineer. Python, PostgreSQL.').skills);
  for (const tool of ['Claude', 'ChatGPT', 'Cursor', 'GitHub Copilot', 'Claude Code']) {
    assert.ok(!plain.includes(tool), `${tool} printed on a posting that never mentions it`);
  }
  // An API is an engineering skill, not an assistant.
  const ai = terms(run(HUGE, 'AI engineer. Claude API and OpenAI API integration, RAG, embeddings.').skills);
  assert.ok(ai.includes('Claude API') && ai.includes('OpenAI API'), `APIs left out: ${ai.join(', ')}`);

  const asks = terms(run(HUGE, 'You will use GitHub Copilot and Cursor daily.').skills);
  assert.ok(asks.includes('GitHub Copilot') && asks.includes('Cursor'), 'a posting that names them keeps them');
});

test('vague filler stays off unless the posting names it', () => {
  const plain = terms(run(HUGE, 'Backend engineer. Python, PostgreSQL.').skills);
  for (const filler of ['Problem solving', 'Microsoft Office', 'Microsoft 365', 'Windows', 'macOS', 'Communication']) {
    assert.ok(!plain.includes(filler), `${filler} printed as a skill`);
  }
  const it = terms(run(HUGE, 'IT support. Windows and macOS administration, Microsoft Office.').skills);
  assert.ok(it.includes('Windows') && it.includes('macOS'), `IT support asks for these: ${it.join(', ')}`);
});

test('one spelling of each thing, the first they listed', () => {
  const printed = terms(run(HUGE, 'Full stack. JavaScript, React, Node.js, PostgreSQL.').skills);
  const has = (t: string) => printed.includes(t);
  assert.ok(has('JavaScript') && !has('JS'), 'JS and JavaScript both printed');
  assert.ok(has('React') && !has('React.js'), 'React and React.js both printed');
  assert.ok(has('Node.js') && !has('NodeJS'), 'Node.js and NodeJS both printed');
  assert.ok(has('PostgreSQL') && !has('Postgres'), 'PostgreSQL and Postgres both printed');
});

test('different things with similar names are not merged', () => {
  const printed = terms(
    run(
      [{ category: 'Frontend', items: 'Angular, AngularJS, Java, JavaScript, Google Cloud, Cloud Computing' }],
      'Angular, AngularJS, Java, JavaScript, Google Cloud, cloud computing.',
    ).skills,
  );
  for (const t of ['Angular', 'AngularJS', 'Java', 'JavaScript', 'Google Cloud', 'Cloud Computing']) {
    assert.ok(printed.includes(t), `${t} was merged into something it is not`);
  }
});

test('a posting saying "cloud" counts for the cloud platforms', () => {
  // Literal matching ranked AWS as unasked on a posting that only said cloud.
  const groups: SkillGroup[] = [
    { category: 'Tools', items: 'Figma, Notion, Trello, Slack, Miro, Zapier, Airtable, Canva' },
    { category: 'Cloud', items: 'AWS, Azure' },
  ];
  const choice = run(groups, 'Experience deploying to the cloud is required.', { cap: { lines: 1, terms: 4 } });
  assert.deepEqual(choice.skills.map((g) => g.category), ['Cloud'], 'the one line printed should be the cloud one');
});

test('what the resume backs up is preferred over what it does not', () => {
  const groups: SkillGroup[] = [{ category: 'Tools', items: 'Alpha, Beta, Gamma, Delta, Epsilon' }];
  const choice = skillsFor({
    groups,
    posting: '',
    resumeText: 'Built the Delta pipeline and migrated it to Epsilon.',
    cap: { lines: 1, terms: 2 },
  });
  assert.deepEqual(terms(choice.skills), ['Delta', 'Epsilon']);
});

test('with nothing to go on, their own order decides', () => {
  const groups: SkillGroup[] = [{ category: 'Tools', items: 'Alpha, Beta, Gamma, Delta, Epsilon' }];
  const choice = skillsFor({ groups, posting: '', resumeText: '', cap: { lines: 1, terms: 3 } });
  assert.deepEqual(terms(choice.skills), ['Alpha', 'Beta', 'Gamma'], 'listed first is treated as strongest');
});

test('a short list is printed whole', () => {
  const short: SkillGroup[] = [
    { category: 'Languages', items: 'Python, SQL' },
    { category: 'Tools', items: 'Git, Excel' },
  ];
  const choice = run(short, 'Data analyst. SQL and Excel.');
  assert.equal(terms(choice.skills).length, 4, 'nothing should be left out of a list under the cap');
  assert.deepEqual(choice.log, [], 'and nothing claims to have been left out');
});

test('a non-technical profile keeps what the posting asks for and drops the filler', () => {
  const procurement: SkillGroup[] = [
    { category: 'Procurement', items: 'Strategic sourcing, RFP management, Supplier evaluation, Contract negotiation, Spend analysis, Category management' },
    { category: 'Systems', items: 'SAP Ariba, Coupa, Oracle, Excel, Microsoft Office, Power BI' },
    { category: 'Strengths', items: 'Problem solving, Communication, Teamwork, Attention to detail, Leadership' },
  ];
  const choice = run(procurement, 'Procurement analyst. Strategic sourcing, RFPs, SAP Ariba, Excel, spend analysis.');
  const printed = terms(choice.skills);
  for (const wanted of ['Strategic sourcing', 'SAP Ariba', 'Excel', 'Spend analysis']) {
    assert.ok(printed.includes(wanted), `${wanted} was asked for`);
  }
  for (const filler of ['Problem solving', 'Communication', 'Teamwork', 'Attention to detail', 'Microsoft Office']) {
    assert.ok(!printed.includes(filler), `${filler} printed`);
  }
  assert.ok(!choice.skills.some((g) => g.category === 'Strengths'), 'a group left empty was still printed');
});

test('a sentence typed into the skills box is not printed as a skill', () => {
  const choice = run([{ category: 'Skills', items: 'Python, Used Python and SQL to automate weekly reporting for the team' }], '');
  assert.deepEqual(terms(choice.skills), ['Python']);
  assert.match(choice.log.join(' '), /written as a sentence/);
});

test('the change box can add, remove and reorder, and the cap does not undo it', () => {
  const choice = run(HUGE, 'Backend engineer. Python, PostgreSQL.', {
    keep: ['ChatGPT', 'Jira'],
    drop: ['Python'],
    lead: ['Go'],
    cap: { lines: 2, terms: 3 },
  });
  const printed = terms(choice.skills);
  assert.ok(printed.includes('ChatGPT'), 'an assistant they asked for by name goes on');
  assert.ok(printed.includes('Jira'), 'a term they asked for goes on even past the cap');
  assert.ok(!printed.includes('Python'), 'a term they took off stays off, even when the posting asks for it');
  const languages = choice.skills.find((g) => g.category === 'Languages');
  assert.ok(languages && languages.items.startsWith('Go'), `Go should lead: ${languages?.items}`);
});

test('the cap is theirs to change', () => {
  const wide = run(HUGE, 'Backend engineer. Python.', { cap: { lines: 6, terms: 50 } });
  const tight = run(HUGE, 'Backend engineer. Python.', { cap: { lines: 2, terms: 8 } });
  assert.ok(terms(wide.skills).length > terms(tight.skills).length);
  assert.ok(tight.skills.length <= 2 && terms(tight.skills).length <= 8);
});

test('the log says what was left out and how to get it back', () => {
  const choice = run(HUGE, 'Backend engineer. Python.');
  const log = choice.log.join(' ');
  assert.match(log, /of your \d+ skills/);
  assert.match(log, /AI assistants/);
  assert.match(log, /change box/);
});

test('no profile skills is no skills section, and nothing throws', () => {
  assert.deepEqual(run([], 'Anything.').skills, []);
  assert.deepEqual(run([{ category: 'Empty', items: '' }], 'Anything.').skills, []);
});

test('the rest of a group the posting asked about fills before a group it did not', () => {
  /*
   * Filling by their order alone, a backend posting got the whole Frontend
   * line — listed second — while Kubernetes and Terraform went for lack of
   * room. Once the posting asks for something in a group, the rest of that
   * group is the likeliest place for whatever else it cares about.
   */
  const choice = run(HUGE, 'Backend engineer. Python, FastAPI, PostgreSQL, Docker, AWS. REST APIs.');
  const printed = terms(choice.skills);
  for (const t of ['Kubernetes', 'Terraform', 'GitHub Actions', 'Redis']) {
    assert.ok(printed.includes(t), `${t} sits in a group the posting asked about and was left out`);
  }
  const frontend = choice.skills.find((g) => g.category === 'Frontend');
  assert.ok(!frontend || splitTerms(frontend.items).length <= 2, `Frontend took ${frontend?.items}`);
});

test('no single line swallows the cap', () => {
  // "Four lines" is four printed lines. A cap spent on one group is a heading
  // over three wrapped lines of tools.
  const wide: SkillGroup[] = [
    { category: 'Everything', items: Array.from({ length: 40 }, (_, i) => `Tool${i + 1}`).join(', ') },
    { category: 'Languages', items: 'Python, Go, Rust' },
  ];
  const choice = run(wide, '');
  const everything = choice.skills.find((g) => g.category === 'Everything');
  assert.ok(everything && splitTerms(everything.items).length <= 8, `${everything && splitTerms(everything.items).length} on one line`);
  assert.ok(choice.skills.some((g) => g.category === 'Languages'), 'the room went to one line instead of the others');
});

test('a line they asked to keep by its heading is kept', () => {
  // A rule pins "the Testing & QA line" by its heading, not by any one term.
  const groups: SkillGroup[] = [
    { category: 'Languages', items: 'Python, Go, Rust, Java, C++' },
    { category: 'Web', items: 'React, Next.js, Vue' },
    { category: 'Testing & QA', items: 'pytest, Selenium, JUnit' },
  ];
  const choice = run(groups, 'Backend. Python, Go, React.', { keep: ['Testing & QA'], cap: { lines: 2, terms: 6 } });
  const qa = choice.skills.find((g) => g.category === 'Testing & QA');
  assert.ok(qa, 'the kept line was left off');
  assert.ok(splitTerms(qa!.items).length >= 1);
});

/*
 * ---------------------------------------------------------------------------
 * What a change-box edit did to the skills, recorded only where it was asked.
 * ---------------------------------------------------------------------------
 */

const PAGE: SkillGroup[] = [
  { category: 'Languages', items: 'Python, Go, Java' },
  { category: 'Frontend & Mobile', items: 'React, Vue' },
];

test('a skill they named and took off is recorded as taken off', () => {
  const after: SkillGroup[] = [{ category: 'Languages', items: 'Go, Java' }, PAGE[1]];
  assert.deepEqual(skillChanges(PAGE, after, 'Take Python off my skills'), { keep: [], drop: ['Python'], lead: [] });
});

test('replacing one line with another records both, by heading', () => {
  const after: SkillGroup[] = [PAGE[0], { category: 'Testing & QA', items: 'pytest, Selenium' }];
  const change = skillChanges(PAGE, after, 'Replace the Frontend & Mobile line with my Testing & QA line');
  assert.deepEqual(change.drop.sort(), ['React', 'Vue']);
  assert.deepEqual(change.keep.sort(), ['Selenium', 'pytest']);
});

test('what the app trimmed, or the model moved unasked, is not recorded as theirs', () => {
  /*
   * Recording those would have the next tailor keep a skill off forever
   * because a line was trimmed once to make room. Here the sentence names
   * Kubernetes; Java going is a side effect and must not be remembered.
   */
  const after: SkillGroup[] = [{ category: 'Languages', items: 'Python, Go, Kubernetes' }, PAGE[1]];
  assert.deepEqual(skillChanges(PAGE, after, 'Add Kubernetes'), { keep: ['Kubernetes'], drop: [], lead: [] });
});

test('order is recorded only when the sentence asks about order', () => {
  const reordered: SkillGroup[] = [{ category: 'Languages', items: 'Go, Python, Java' }, PAGE[1]];
  assert.deepEqual(skillChanges(PAGE, reordered, 'Put Go first in my languages').lead, ['Go']);
  assert.deepEqual(skillChanges(PAGE, reordered, 'Mention Go in the Stripe bullet').lead, []);
});

test('an edit that changed no skills records nothing', () => {
  assert.deepEqual(skillChanges(PAGE, PAGE, 'Shorten my first bullet'), { keep: [], drop: [], lead: [] });
});

test('no line is opened for a single skill nobody asked for', () => {
  // A heading over one unasked term spends a printed line to say almost nothing.
  const groups: SkillGroup[] = [
    { category: 'Languages', items: 'Python, SQL, Go, Rust, Java' },
    { category: 'Data', items: 'pandas, NumPy, Airflow' },
    { category: 'Frontend', items: 'Angular' },
  ];
  const choice = run(groups, 'Python and SQL.', { cap: { lines: 3, terms: 9 } });
  assert.ok(!choice.skills.some((g) => g.category === 'Frontend'), `a one-term unasked line was printed: ${JSON.stringify(choice.skills)}`);
  // But a single term the posting asked for still gets its line.
  const asked = run(groups, 'Python, SQL and Angular.', { cap: { lines: 3, terms: 9 } });
  assert.ok(asked.skills.some((g) => g.category === 'Frontend'));
});
