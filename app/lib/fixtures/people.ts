import type { ResumeStructure } from '../types';

/**
 * Profiles that are not the author's.
 *
 * Every acceptance check the app had was written against one real account —
 * one student, one degree, one set of employers, a one-page rule — and the
 * checks named them: "Celestica B&P keeps Western Bell", "Intel lists Digital
 * Systems", `/Apr 2028/`. That suite cannot fail for anybody else, because
 * nobody else is in it, and a regression that only shows on a two-page senior
 * resume or a profile with no projects at all would pass every test and ship.
 *
 * So these exist. They are invented, deliberately varied along the axes the
 * pipeline actually branches on, and none of them is anybody real:
 *
 *   - how many entries there are, and whether a section is near its floor
 *   - whether there are projects at all, or a tech line to rank them by
 *   - how long the page rule is
 *   - whether the work is technical, so a posting's words are tool names, or
 *     not, so they are prose and nothing matches exactly
 *   - whether two entries answer to one name
 *   - how companies are spelled: suffixes, non-English places, punctuation
 *
 * Postings are stored beside each person rather than crossed with everybody,
 * because a posting is only a fair test against a profile that could plausibly
 * apply to it. Each person carries two, so every invariant is checked at least
 * twice per shape.
 */

export interface Person {
  /** Short id for test output. */
  readonly name: string;
  /** What this profile is here to exercise, in one line. */
  readonly tests: string;
  readonly profile: ResumeStructure;
  /** As `getActiveRules` returns them. */
  readonly rules: readonly { id: string; text: string; check: unknown }[];
  readonly postings: readonly { role: string; text: string }[];
}

const onePage = { id: 'r1', text: 'Keep the resume one page', check: { kind: 'max_pages', limit: 1 } };
const twoPages = { id: 'r1', text: 'Two pages is fine', check: { kind: 'max_pages', limit: 2 } };

export const PEOPLE: readonly Person[] = [
  {
    name: 'swe-student',
    tests: 'the common case: several projects with tech lines, one internship, a one-page rule',
    profile: {
      name: 'Priya Raman',
      contact: { email: 'p@example.com', phone: '555-0100' },
      education: [
        { school: 'University of Waterloo', location: 'Waterloo, ON', degree: 'BASc Computer Engineering', dates: 'Sep 2023 – Apr 2028 (Expected)', bullets: ['Relevant coursework: Data Structures, Operating Systems'] },
      ],
      experience: [
        { title: 'Software Engineering Intern', org: 'Northwind Systems', location: 'Toronto, ON', dates: 'May 2026 – Aug 2026', bullets: ['Shipped a caching layer that cut median response time from 400ms to 90ms', 'Wrote the migration that moved 2.1M rows without downtime', 'Added read-through caching behind a feature flag so it could be turned off under load', 'Documented the invalidation rules after a stale-cache incident in week three'] },
        { title: 'Teaching Assistant', org: 'University of Waterloo', location: 'Waterloo, ON', dates: 'Sep 2025 – Apr 2026', bullets: ['Ran weekly tutorials for 60 students in a first-year programming course', 'Marked 400+ assignments against a shared rubric', 'Rewrote two lab handouts after tracking where students got stuck', 'Held office hours that two thirds of the section used at least once'] },
        { title: 'Web Developer (Part-time)', org: 'Grand River Cycling', location: 'Kitchener, ON', dates: 'May 2025 – Aug 2025', bullets: ['Rebuilt the booking page and cut abandoned bookings by a fifth', 'Moved the site to static hosting, dropping the monthly bill to nothing', 'Set up uptime alerting after a silent outage went unnoticed for a day'] },
      ],
      projects: [
        { name: 'Tideline', tech: 'TypeScript, Next.js, PostgreSQL', dates: 'Jun 2026 – Present', bullets: ['Built a tide-prediction site serving 40 coastal stations', 'Cached station reads so a page costs one query instead of forty', 'Backfilled eleven years of readings without blocking live traffic', 'Published the station data as an open JSON feed with a documented schema'] },
        { name: 'Quorum', tech: 'Python, FastAPI, pytest', dates: 'Jan 2026 – Apr 2026', bullets: ['Compared three consensus algorithms under induced packet loss', 'Covered the state machine with a 40-test pytest suite', 'Wrote up where each algorithm failed and why', 'Ran each algorithm against the same recorded loss trace so results were comparable'] },
        { name: 'Blackbird', tech: 'Rust, WebAssembly', dates: 'Aug 2025', bullets: ['Ported an image filter to WebAssembly, 6x faster than the JS version', 'Traded 300KB of binary size for the speed and documented the choice'] },
        { name: 'Study Deck', tech: 'React Native, Expo', dates: '2025', bullets: ['Spaced-repetition flashcards with offline sync', 'Resolved edit conflicts by last-write-wins per card rather than per deck'] },
      ],
      skills: [
        { category: 'Languages', items: 'TypeScript, Python, Rust, SQL, C' },
        { category: 'Web', items: 'React, Next.js, Node.js, REST API Design' },
        { category: 'Data', items: 'PostgreSQL, Redis, Pandas' },
        { category: 'Tools', items: 'Git, Docker, pytest, GitHub Actions (CI/CD)' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'Backend Engineering Intern', text: 'Backend engineering internship. We work in Python and FastAPI, with PostgreSQL behind a REST API. You will write tests — pytest — and ship through GitHub Actions. Experience with caching and query performance is valued.' },
      { role: 'Frontend Engineering Intern', text: 'Frontend internship building customer-facing web applications in React and Next.js with TypeScript. You will care about page load time and accessibility.' },
    ],
  },

  {
    name: 'non-tech',
    tests: 'no projects section at all, and a posting whose words are prose rather than tool names',
    profile: {
      name: 'Daniel Okafor',
      contact: { email: 'd@example.com' },
      education: [
        { school: 'Carleton University', location: 'Ottawa, ON', degree: 'BA Communications', dates: 'Sep 2021 – Jun 2025', bullets: [] },
      ],
      experience: [
        { title: 'Marketing Coordinator', org: 'Harbour & Finch', location: 'Ottawa, ON', dates: 'Jul 2025 – Present', bullets: ['Grew the newsletter from 3,000 to 11,000 subscribers in ten months', 'Ran the editorial calendar across four channels', 'Briefed three freelance writers and edited their copy before publication'] },
        { title: 'Communications Assistant', org: 'Ottawa Food Bank', location: 'Ottawa, ON', dates: 'Sep 2024 – Jun 2025', bullets: ['Wrote 40+ donor updates and the annual impact report', 'Coordinated volunteer messaging for two seasonal campaigns', 'Kept the media list current through a change of leadership'] },
        { title: 'Barista', org: 'Second Cup', location: 'Ottawa, ON', dates: 'Jun 2023 – Aug 2024', bullets: ['Served a morning rush of 200+ customers with a two-person team', 'Trained four new staff on the opening routine', 'Cut waste by reworking how pastries were ordered midweek'] },
        { title: 'Student Newspaper Editor', org: 'The Charlatan', location: 'Ottawa, ON', dates: 'Sep 2022 – Apr 2024', bullets: ['Edited a weekly section across two years of print and web', 'Commissioned and scheduled work from twelve contributors', 'Introduced a style guide that cut repeat corrections'] },
      ],
      projects: [],
      skills: [
        { category: 'Communications', items: 'Copywriting, Editing, Press Releases, Internal Comms' },
        { category: 'Tools', items: 'Mailchimp, Canva, Google Analytics, Hootsuite' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'Communications Officer', text: 'You will own donor communications: newsletters, campaign messaging and the annual report. Strong writing and editing. Comfortable briefing freelancers and holding an editorial calendar.' },
      { role: 'Social Media Manager', text: 'Plan and publish across channels, measure what works, and grow the audience. Analytics literacy expected.' },
    ],
  },

  {
    name: 'career-changer',
    tests: 'old unrelated work above new relevant work, so recency and relevance disagree',
    profile: {
      name: 'Mariela Santos',
      contact: { email: 'm@example.com' },
      education: [
        { school: 'Seneca Polytechnic', location: 'Toronto, ON', degree: 'Certificate, Data Analytics', dates: 'Jan 2026 – Aug 2026', bullets: ['Capstone: hospital readmission modelling'] },
        { school: 'Universidad de Sevilla', location: 'Sevilla, Spain', degree: 'Diplomatura en Enfermería', dates: 'Sep 2012 – Jun 2015', bullets: [] },
      ],
      experience: [
        { title: 'Data Analyst (Contract)', org: 'Riverbend Health', location: 'Toronto, ON', dates: 'Sep 2026 – Present', bullets: ['Built the weekly bed-occupancy dashboard used by three unit managers', 'Cleaned and reconciled 18 months of admission records across two systems', 'Wrote the data dictionary the unit managers now check before asking'] },
        { title: 'Registered Nurse', org: 'Hospital Virgen del Rocío', location: 'Sevilla, Spain', dates: 'Aug 2015 – Nov 2025', bullets: ['Coordinated discharge planning for a 32-bed ward', 'Trained 14 incoming nurses on medication reconciliation', 'Kept medication records accurate across three daily handovers', 'Sat on the ward committee that rewrote the handover template', 'Audited six months of charts after a near-miss and reported the pattern'] },
      ],
      projects: [
        { name: 'Readmission Risk', tech: 'Python, pandas, scikit-learn', dates: 'Jun 2026 – Aug 2026', bullets: ['Modelled 30-day readmission on 9,000 anonymised records', 'Reported which features the model actually leaned on', 'Held out a full quarter rather than splitting at random, because admissions are seasonal'] },
        { name: 'Ward Rota', tech: 'SQL, Excel', dates: 'Mar 2026', bullets: ['Rebuilt a hand-kept staffing rota as a query over the shift table', 'Found 140 hours a year lost to double-booked handovers'] },
        { name: 'Triage Times', tech: 'Python, matplotlib', dates: 'Feb 2026', bullets: ['Charted waiting times by hour across four months of A&E data'] },
      ],
      skills: [
        { category: 'Analysis', items: 'SQL, Python, pandas, Excel' },
        { category: 'Clinical', items: 'Discharge Planning, Medication Reconciliation, Patient Education' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'Healthcare Data Analyst', text: 'Analyst role in a hospital network. SQL and Python. You will build dashboards for clinical managers and reconcile records across systems. Clinical background an asset.' },
      { role: 'Junior Business Analyst', text: 'Work with stakeholders to turn operational questions into reports. Excel and SQL. Attention to detail and clear written communication.' },
    ],
  },

  {
    name: 'senior-two-page',
    tests: 'a two-page rule, six jobs, and far more content than one page can hold',
    profile: {
      name: 'Thomas Ikeda',
      contact: { email: 't@example.com' },
      education: [
        { school: 'McGill University', location: 'Montréal, QC', degree: 'BEng Electrical Engineering', dates: 'Sep 2008 – May 2012', bullets: [] },
      ],
      experience: [
        { title: 'Principal Engineer', org: 'Lumen Grid', location: 'Montréal, QC', dates: 'Mar 2022 – Present', bullets: ['Led the replatforming of a metering service handling 4M readings a day', 'Set the on-call rotation and cut paging volume by 60%', 'Mentored six engineers through promotion', 'Ran the incident review process and published every write-up internally', 'Moved the service onto a schema that survives a meter firmware change', 'Held the error budget through two regional outages'] },
        { title: 'Staff Engineer', org: 'Vantage Power Systems', location: 'Toronto, ON', dates: 'Jan 2019 – Feb 2022', bullets: ['Designed the telemetry pipeline behind the fleet dashboard', 'Took the deploy from fortnightly to daily', 'Introduced contract tests between the pipeline and three downstream teams', 'Cut the nightly batch window from six hours to ninety minutes', 'Wrote the runbook that let the on-call rotation widen to eight people'] },
        { title: 'Senior Software Engineer', org: 'Corvus Analytics', location: 'Toronto, ON', dates: 'Jun 2016 – Dec 2018', bullets: ['Rewrote the batch scheduler, halving overnight run time', 'Introduced the first integration test suite', 'Migrated 40 cron jobs onto the scheduler and retired the crontab', 'Paid down the retry logic that had been silently dropping work'] },
        { title: 'Software Engineer', org: 'Marchetti & Sons Ltd.', location: 'Toronto, ON', dates: 'Aug 2014 – May 2016', bullets: ['Built the customer billing exports still in use', 'Reconciled two billing systems during an acquisition', 'Automated the month-end export that had been run by hand'] },
        { title: 'Embedded Developer', org: 'Northline Instruments', location: 'Ottawa, ON', dates: 'Jul 2012 – Jul 2014', bullets: ['Wrote firmware for a handheld field meter', 'Cut the calibration routine from twelve steps to four'] },
        { title: 'Engineering Intern', org: 'Hydro-Québec', location: 'Montréal, QC', dates: 'May 2011 – Aug 2011', bullets: ['Instrumented a substation test bench'] },
      ],
      projects: [
        { name: 'Ledgerline', tech: 'Go, Postgres', dates: '2024', bullets: ['Open-source double-entry ledger, 900 stars'] },
      ],
      skills: [
        { category: 'Languages', items: 'Go, Python, C++, SQL' },
        { category: 'Infrastructure', items: 'Kubernetes, Terraform, Prometheus, Kafka' },
        { category: 'Practices', items: 'On-call, Incident Review, Mentoring, Design Review' },
      ],
    },
    rules: [twoPages],
    postings: [
      { role: 'Engineering Manager, Platform', text: 'Lead a platform team. You have run on-call, mentored engineers and owned a service at scale. Go or Python. Kubernetes.' },
      { role: 'Staff Backend Engineer', text: 'Deep backend work on high-throughput data pipelines. Kafka, Postgres, Go. You will set technical direction.' },
    ],
  },

  {
    name: 'international',
    tests: 'company suffixes, non-English place names and punctuation in names',
    profile: {
      name: 'Chidera Nwosu-Bell',
      contact: { email: 'c@example.com' },
      education: [
        { school: 'University of Lagos', location: 'Lagos, Nigeria', degree: 'BSc Industrial Engineering', dates: 'Oct 2019 – Jul 2023', bullets: [] },
      ],
      experience: [
        { title: 'Operations Analyst', org: 'Grüner Logistik GmbH', location: 'München, Germany', dates: 'Feb 2025 – Present', bullets: ['Cut average dwell time at two depots from 41 to 26 hours', 'Rebuilt the weekly load plan around actual vehicle availability', 'Reconciled carrier invoices against the manifest and recovered a quarter of overbilling'] },
        { title: 'Supply Chain Officer', org: 'Adeyemi Holdings Ltd.', location: 'Port Harcourt, Nigeria', dates: 'Aug 2023 – Jan 2025', bullets: ['Tracked procurement and inventory for 200+ industrial units across partners', 'Kept stock records reconciled against supplier invoices monthly', 'Negotiated three framework agreements with local carriers', 'Cut emergency orders by a third by setting reorder points from real consumption', 'Ran the monthly stock count across two warehouses'] },
        { title: 'Intern, Plant Operations', org: 'Sunrise Foods Pvt Ltd', location: 'Pune, India', dates: 'Jun 2022 – Aug 2022', bullets: ['Timed the bottling line and found a 12-minute changeover saving'] },
      ],
      projects: [
        { name: 'Routeplan', tech: 'Python, OR-Tools', dates: '2024', bullets: ['Solved a 40-stop vehicle routing problem for a volunteer delivery group', 'Cut the modelled distance by 19% against the hand-drawn route'] },
        { name: 'Stockwatch', tech: 'Excel, Power Query', dates: '2023', bullets: ['Built a reorder-point model over two years of consumption data', 'Flagged eleven lines that had been reordered on habit rather than need'] },
        { name: 'Depot Times', tech: 'Power BI', dates: '2025', bullets: ['Dashboarded dwell time by depot, shift and carrier'] },
      ],
      skills: [
        { category: 'Supply Chain', items: 'Procurement, Inventory Control, Demand Planning, Vendor Management' },
        { category: 'Tools', items: 'SAP MM, Excel, Power BI, Python' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'Supply Chain Analyst', text: 'Analyst supporting procurement and inventory across a distribution network. SAP experience valued. You will reconcile stock records and work with vendors.' },
      { role: 'Logistics Coordinator', text: 'Coordinate carriers and depot schedules. Excel strong. Experience reducing dwell time or improving load planning.' },
    ],
  },

  {
    name: 'duplicate-venture',
    tests: 'one venture written up as both a job and a project, which is a real shape and not a bug',
    profile: {
      name: 'Rosa Lindqvist',
      contact: { email: 'r@example.com' },
      education: [
        { school: 'Toronto Metropolitan University', location: 'Toronto, ON', degree: 'BComm', dates: 'Sep 2022 – Apr 2026', bullets: [] },
      ],
      experience: [
        { title: 'Founder', org: 'Pepperbox', location: 'Toronto, ON', dates: 'Mar 2024 – Present', bullets: ['Took a spice subscription from nothing to 320 recurring customers', 'Ran fulfilment, support and the supplier relationships myself', 'Held churn under 4% a month through the second year'] },
        { title: 'Retail Supervisor', org: 'Harlow Goods', location: 'Toronto, ON', dates: 'May 2023 – Feb 2024', bullets: ['Supervised a four-person floor team through two holiday seasons', 'Cut stock discrepancies by recounting high-shrink lines weekly', 'Rebuilt the opening and closing checklists after a cash-handling error', 'Covered buying for two categories while the buyer was on leave'] },
        { title: 'Sales Associate', org: 'Birchway Outfitters', location: 'Barrie, ON', dates: 'Jun 2022 – Apr 2023', bullets: ['Hit 118% of quarterly target twice'] },
      ],
      projects: [
        { name: 'Pepperbox', tech: 'Shopify, Klaviyo, HTML/CSS', dates: '2024', bullets: ['Hand-built the storefront and the subscription checkout', 'Set up the lifecycle email flows that carry a third of reorders', 'Moved the subscription logic off a plugin that kept breaking on renewals'] },
        { name: 'Shelftalk', tech: 'Figma', dates: '2025', bullets: ['Designed in-store signage trialled across six independent grocers', 'Tested two layouts against till data over a fortnight'] },
        { name: 'Reorder', tech: 'Excel, Shopify API', dates: '2025', bullets: ['Pulled Shopify sales into a reorder sheet that replaced a weekly guess', 'Cut stockouts on the ten best-selling lines'] },
        { name: 'Cardstock', tech: 'Figma, Illustrator', dates: '2024', bullets: ['Designed the packaging run for a 320-subscriber launch'] },
      ],
      skills: [
        { category: 'Commerce', items: 'E-commerce, Subscription Retail, Inventory, Customer Support' },
        { category: 'Tools', items: 'Shopify, Klaviyo, Figma, Excel' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'E-commerce Coordinator', text: 'Own the storefront day to day: merchandising, lifecycle email, and the subscription flow. Shopify and Klaviyo.' },
      { role: 'Retail Operations Associate', text: 'Support store operations, inventory accuracy and the floor team. Experience reducing shrink is valued.' },
    ],
  },

  {
    name: 'sparse',
    tests: 'a profile already at every floor, where nothing may be cut at all',
    profile: {
      name: 'Owen Pratt',
      contact: { email: 'o@example.com' },
      education: [
        { school: 'Durham College', location: 'Oshawa, ON', degree: 'Diploma, Computer Programming', dates: 'Sep 2025 – Apr 2027', bullets: [] },
      ],
      experience: [
        { title: 'IT Support Assistant', org: 'Oshawa Public Library', location: 'Oshawa, ON', dates: 'Jan 2026 – Present', bullets: ['Reimaged 40 public terminals and wrote the runbook for it', 'Closed 300+ helpdesk tickets in the first six months'] },
      ],
      projects: [
        { name: 'Shiftly', tech: 'JavaScript, Firebase', dates: '2026', bullets: ['Shift-swap board for a 20-person retail team'] },
      ],
      skills: [{ category: 'Technical', items: 'JavaScript, HTML/CSS, Windows, Ticketing' }],
    },
    rules: [onePage],
    postings: [
      { role: 'IT Support Analyst', text: 'Frontline support for staff devices and printers. Windows imaging, ticketing, and clear written handovers.' },
      { role: 'Junior Developer', text: 'Entry-level development in JavaScript. You will work on internal tools.' },
    ],
  },

  {
    name: 'many-skills',
    tests: 'more skills lines than the cap allows, so the cap has to choose',
    profile: {
      name: 'Aisha Brahimi',
      contact: { email: 'a@example.com' },
      education: [
        { school: 'Concordia University', location: 'Montréal, QC', degree: 'BSc Computer Science', dates: 'Sep 2022 – Apr 2026', bullets: ['Relevant coursework: Machine Learning, Databases'] },
      ],
      experience: [
        { title: 'Machine Learning Intern', org: 'Perihelion Labs', location: 'Montréal, QC', dates: 'May 2026 – Aug 2026', bullets: ['Cut inference latency 3x by quantising the serving model', 'Built the evaluation harness the team still runs nightly', 'Found a label leak that had been flattering the baseline for months'] },
        { title: 'Research Assistant', org: 'Concordia University', location: 'Montréal, QC', dates: 'Sep 2025 – Apr 2026', bullets: ['Reproduced three published baselines and documented where they differed', 'Maintained the lab GPU scheduling scripts', 'Wrote the data loader the lab standardised on', 'Caught a preprocessing mismatch that explained a year of odd results'] },
      ],
      projects: [
        { name: 'Thresher', tech: 'PyTorch, CUDA', dates: '2026', bullets: ['Trained a small vision model end to end on one GPU', 'Cut training time in half by fixing a data loader that was starving the GPU', 'Logged every run so the best checkpoint could be traced to its config'] },
        { name: 'Corpusline', tech: 'Python, DuckDB', dates: '2025', bullets: ['Deduplicated a 4M-document corpus in under an hour', 'Chose MinHash over exact matching after measuring both on a sample'] },
        { name: 'Benchpress', tech: 'Python, Slurm', dates: '2025', bullets: ['Queued and collected 200 training runs across a shared cluster', 'Made every run reproducible from a single config hash'] },
      ],
      skills: [
        { category: 'Languages', items: 'Python, C++, SQL, Julia' },
        { category: 'ML', items: 'PyTorch, scikit-learn, Hugging Face, ONNX' },
        { category: 'Data', items: 'DuckDB, Parquet, Pandas, Polars' },
        { category: 'Infrastructure', items: 'Docker, Slurm, CUDA, Linux' },
        { category: 'Maths', items: 'Linear Algebra, Probability, Optimisation' },
        { category: 'Practices', items: 'Experiment Tracking, Reproducibility, Code Review' },
        { category: 'Writing', items: 'Technical Documentation, Literature Review' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'ML Engineering Intern', text: 'Serve models in production. PyTorch, ONNX, Docker. You will care about inference latency and evaluation.' },
      { role: 'Data Engineering Intern', text: 'Build data pipelines over large document corpora. Python, DuckDB, Parquet.' },
    ],
  },

  {
    name: 'over-a-page',
    tests: 'more content than its one-page rule can hold, with a QA line listed last',
    /*
     * The shape every acceptance check was missing.
     *
     * Run across the other eight profiles, the fitter reaches its page target
     * sixteen times out of sixteen: they start one page over and trimming is
     * enough. So nothing here ever reached the branch that decides what to do
     * when the target CANNOT be reached — which is where six real three-page
     * resumes came from. A suite whose every case succeeds cannot tell you
     * what failure does.
     *
     * Two things make this one genuinely unreachable, and both are ordinary:
     *
     *   - Two credentials, each with bullets. Education is never cut, so it is
     *     a fixed cost under every floor the cutter can reach. Every other
     *     fixture has exactly one degree, which is why none of them has this
     *     problem.
     *   - Bullets at the length people actually write them. Measured across
     *     the 26 real profiles in production, a bullet averages 90-219
     *     characters and runs to 296; across the eight fixtures it averaged
     *     51-65 and never passed 88. Not one fixture bullet was as long as the
     *     average real one, so every fixture resume cost about half the
     *     vertical space of a real one and no fixture could outgrow its own
     *     page rule.
     *
     * The QA posting is here for a second reason. Technical Skills carries six
     * groups, so the cap has to spend one, and the group that answers a
     * testing posting most directly is the one listed LAST — which is the
     * position a tie-break used to decide by.
     */
    profile: {
      name: 'Daniel Okonkwo',
      contact: { email: 'd@example.com', phone: '555-0177' },
      education: [
        { school: 'Toronto Metropolitan University', location: 'Toronto, ON', degree: 'BEng Software Engineering', dates: 'Sep 2022 – Apr 2027 (Expected)', bullets: ['Relevant coursework: Software Quality Assurance, Distributed Systems, Compilers, Database Design', 'Dean\u2019s list in three of four completed terms while working part-time through all of them'] },
        { school: 'Seneca Polytechnic', location: 'Toronto, ON', degree: 'Diploma, Computer Programming', dates: 'Sep 2020 – Apr 2022', bullets: ['Graduated with honours after transferring in with no prior programming background', 'Capstone built a load-testing harness still used by the program as a teaching example'] },
      ],
      experience: [
        { title: 'Software Developer Intern', org: 'Meridian Freight Systems', location: 'Mississauga, ON', dates: 'May 2026 – Dec 2026', bullets: ['Rebuilt the shipment-tracking ingestion path so a carrier feed that previously took eleven minutes to process completed in under forty seconds', 'Wrote the regression suite that now gates every release, covering the fourteen carrier formats the team had been testing by hand before each deploy', 'Traced an intermittent duplicate-shipment bug to a retry that did not check idempotency keys, and shipped the fix with a test that reproduced it first', 'Documented the ingestion contract after two downstream teams built against undocumented behaviour and both broke on the same release'] },
        { title: 'Quality Assurance Analyst (Co-op)', org: 'Halberd Medical Software', location: 'Toronto, ON', dates: 'Jan 2026 – Apr 2026', bullets: ['Built an automated test suite in Selenium and pytest covering the twelve clinical workflows that had previously been checked manually every sprint', 'Found and documented 63 defects across two releases, including a dosage-rounding error in a calculator that had been in production for nine months', 'Wrote the test plans the team now reuses for every regulated release, mapping each clinical requirement to the cases that exercise it', 'Set up nightly runs in CI so a broken workflow was reported the next morning rather than discovered during the release checklist'] },
        { title: 'Teaching Assistant, Software Testing', org: 'Toronto Metropolitan University', location: 'Toronto, ON', dates: 'Sep 2025 – Dec 2025', bullets: ['Ran weekly labs on unit testing and coverage for ninety students across three sections', 'Rewrote the mocking lab after tracking where students consistently got stuck, cutting the questions on it by about half the following term', 'Marked 300 assignments against a shared rubric and moderated the borderline cases with the instructor'] },
        { title: 'Junior Web Developer (Part-time)', org: 'Bluewater Dental Group', location: 'Oakville, ON', dates: 'Sep 2022 – Apr 2023', bullets: ['Rebuilt the appointment request form after tracking that two thirds of visitors abandoned it on the second screen, and cut abandonment to under a fifth', 'Moved the site to static hosting and set up uptime alerting after an outage went unnoticed over a long weekend', 'Trained the office manager to publish copy changes herself, which removed the developer from the loop for routine edits'] },
        { title: 'IT Support Assistant', org: 'Seneca Polytechnic', location: 'Toronto, ON', dates: 'May 2021 – Aug 2022', bullets: ['Handled around forty tickets a week across imaging, accounts and classroom hardware for a campus of eight thousand students', 'Wrote the runbook for lab reimaging that cut a two-hour job to twenty minutes and let a student assistant do it unsupervised'] },
      ],
      projects: [
        { name: 'Flakehunter', tech: 'Python, pytest, GitHub Actions', dates: 'Jun 2026 – Present', bullets: ['Built a tool that reruns a failing test suite under controlled seeds and reports which failures are genuinely flaky rather than genuinely broken', 'Ran it over three open-source repositories and identified nineteen flaky tests, eleven of which the maintainers confirmed and fixed', 'Published it with a documented API after two other students asked to use it on their own coursework repositories'] },
        { name: 'Parcelmap', tech: 'TypeScript, Next.js, PostgreSQL', dates: 'Jan 2026 – May 2026', bullets: ['Built a route-visualisation tool for small courier companies, serving live positions for up to two hundred vehicles on one map', 'Cut the initial map load from four seconds to under one by clustering server-side instead of shipping every point to the browser', 'Backfilled eighteen months of historical routes without blocking live traffic, using a batched writer that paused under load'] },
        { name: 'Ledgerproof', tech: 'Go, SQLite', dates: 'Aug 2025 – Nov 2025', bullets: ['Built a double-entry bookkeeping library that refuses to persist a transaction whose debits and credits do not balance', 'Covered the balance invariant with property-based tests that generate random transaction sets and assert the ledger never reconciles wrongly'] },
        { name: 'Coverglass', tech: 'Python, Coverage.py', dates: '2025', bullets: ['Built a coverage reporter that flags which uncovered lines are reachable from a public entry point and which are dead', 'Measured it against four repositories and found that about a third of reported gaps were unreachable code rather than untested code', 'Wrote it up after a maintainer told me the number had been quietly ignored for two years because nobody trusted it'] },
        { name: 'Queuelight', tech: 'Go, Redis', dates: '2024', bullets: ['Built a job queue that surfaces per-job latency percentiles rather than a single average, after an average hid a tail that was timing out', 'Load-tested it to twelve thousand jobs a minute on one machine and documented where it stops being the right tool'] },
        { name: 'Stacktrace Reader', tech: 'TypeScript', dates: '2024', bullets: ['Browser tool that collapses a stack trace to the frames inside your own code, which is usually three of forty', 'Built after watching four classmates scroll past the same framework frames on every assignment'] },
        { name: 'Shelfwise', tech: 'React Native, Expo', dates: '2025', bullets: ['Inventory scanner for independent bookshops with offline sync and conflict resolution per title rather than per shelf', 'Resolved edit conflicts by last-write-wins per record after measuring that per-shelf merging confused every one of six testers'] },
      ],
      skills: [
        { category: 'Languages', items: 'Python, TypeScript, Go, Java, SQL' },
        { category: 'Web', items: 'React, Next.js, Node.js, REST API Design' },
        { category: 'Data', items: 'PostgreSQL, SQLite, Redis' },
        { category: 'Cloud & DevOps', items: 'Docker, GitHub Actions (CI/CD), AWS' },
        { category: 'Practices', items: 'Code Review, Technical Documentation, Agile' },
        { category: 'Testing & QA', items: 'pytest, Selenium, JUnit, Test Planning, Regression Testing, Coverage Analysis' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'Quality Assurance Engineer (Intern)', text: 'Quality assurance internship on a regulated clinical product. You will own software testing for two squads: writing test plans, building regression coverage, and reporting defects against clinical requirements. We care about test automation, reproducible bug reports, and a candidate who has done manual testing and wants to automate it. Experience with CI and with the software development life cycle is valued.' },
      { role: 'Backend Developer (Intern)', text: 'Backend internship in Python and Go. You will work on data ingestion pipelines behind a REST API with PostgreSQL, and ship through Docker and GitHub Actions. We care about query performance and about services that fail loudly rather than quietly.' },
    ],
  },

  {
    name: 'huge-skills',
    tests: 'a skills section of 140 terms, with assistants, filler and the same thing spelled three ways',
    /*
     * Shaped like the profile that printed 105 skill terms on a trade desk
     * support posting. Across 27 real profiles the median is 21 terms and the
     * largest is 155; across the eight fixtures before this one the largest was
     * 24, so no test could ever see a skills section that was too long.
     *
     * It carries what the real ones carry: AI assistants listed as skills,
     * the office suite four ways, operating systems, soft skills, and spellings
     * of one thing side by side — the things a recruiter reads as padding.
     */
    profile: {
      name: 'Morgan Achebe',
      contact: { email: 'm@example.com', phone: '555-0190' },
      education: [
        { school: 'University of Toronto', location: 'Toronto, ON', degree: 'BASc Computer Engineering', dates: 'Sep 2022 – Apr 2027 (Expected)', bullets: ['Relevant coursework: Operating Systems, Databases, Machine Learning'] },
      ],
      experience: [
        { title: 'Software Engineering Intern', org: 'Lakeshore Logistics', location: 'Toronto, ON', dates: 'May 2026 – Aug 2026', bullets: ['Built a FastAPI service over PostgreSQL that replaced a nightly batch export with live shipment status', 'Containerised the service with Docker and deployed it on AWS ECS behind a load balancer', 'Wrote pytest coverage for the routing rules the operations team had been checking by hand'] },
        { title: 'Data Analyst Intern', org: 'Harbourfront Credit Union', location: 'Toronto, ON', dates: 'Sep 2025 – Dec 2025', bullets: ['Rebuilt the monthly member report in SQL and Power BI, cutting it from two days to an hour', 'Automated a reconciliation step in Python and pandas that had been done in Excel by hand'] },
        { title: 'Teaching Assistant', org: 'University of Toronto', location: 'Toronto, ON', dates: 'Jan 2025 – Apr 2025', bullets: ['Ran weekly labs on data structures for eighty students', 'Marked assignments against a shared rubric and held office hours'] },
      ],
      projects: [
        { name: 'Ledgerlight', tech: 'TypeScript, Next.js, PostgreSQL', dates: '2026', bullets: ['Built a budgeting app with per-category rollups and CSV import', 'Added row-level security so a household can share one ledger'] },
        { name: 'Docsearch', tech: 'Python, LangChain, pgvector', dates: '2025', bullets: ['Built retrieval over course notes with embeddings in pgvector', 'Measured answer quality against a hand-labelled set of fifty questions'] },
      ],
      skills: [
        { category: 'Languages', items: 'Python, TypeScript, JavaScript, JS, Java, C, C++, C#, Go, Rust, SQL, Bash, Kotlin, Swift, R, MATLAB, HTML, CSS' },
        { category: 'Frontend & Mobile', items: 'React, React.js, ReactJS, Next.js, Vue, Angular, Tailwind CSS, Redux, Vite, Webpack, React Native, Expo, Flutter, jQuery, Bootstrap, Figma, Storybook, Jest, Cypress, Playwright' },
        { category: 'Backend & Databases', items: 'Node.js, NodeJS, Express, FastAPI, Django, Flask, Spring Boot, PostgreSQL, Postgres, MySQL, SQLite, MongoDB, Redis, DynamoDB, Firebase, Supabase, Prisma, GraphQL, REST APIs, gRPC, Kafka, RabbitMQ' },
        { category: 'AI & Data', items: 'PyTorch, TensorFlow, scikit-learn, pandas, NumPy, Jupyter, LangChain, LlamaIndex, RAG, Embeddings, pgvector, Hugging Face, OpenAI API, Claude API, Prompt Engineering, Large Language Models (LLMs), LLMs, ChatGPT, Claude, Claude Code, Cursor, GitHub Copilot, Gemini, Power BI, Tableau, Excel, Data Visualization, Airflow, Spark' },
        { category: 'Cloud & DevOps', items: 'AWS, Amazon Web Services, Azure, GCP, Google Cloud, Docker, Kubernetes, K8s, Terraform, GitHub Actions, Jenkins, CI/CD, Vercel, Netlify, Cloudflare, Linux, Nginx, Prometheus, Grafana' },
        { category: 'Tools & Practices', items: 'Git, GitHub, GitLab, Jira, Confluence, Notion, Slack, Postman, VS Code, Visual Studio Code, IntelliJ, Agile, Scrum, Kanban, TDD, Code Review, Technical Documentation, Debugging, Microsoft Office, Microsoft 365, Microsoft Word, PowerPoint, Windows, macOS, Problem solving, Communication, Teamwork, Time management, Leadership, Attention to detail' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'Trade Desk Support Analyst', text: 'Support analyst on a trading desk. You will triage production issues, write SQL to investigate trade breaks, automate checks in Python, and keep runbooks current. Experience with Excel and Microsoft Office is expected. Strong communication with traders.' },
      { role: 'Backend Developer (Co-op)', text: 'Backend co-op. Python and FastAPI services over PostgreSQL, deployed with Docker to the cloud. You will write REST APIs and tests, and ship through CI/CD.' },
    ],
  },

  {
    name: 'procurement',
    tests: 'a non-technical profile whose skills are practices, systems and soft skills',
    /*
     * Not a developer, so a posting's words are practices rather than tool
     * names — and the filler rules matter most here, because soft skills and
     * the office suite are a large share of what non-technical people list.
     */
    profile: {
      name: 'Imani Okafor',
      contact: { email: 'i@example.com', phone: '555-0144' },
      education: [
        { school: 'York University', location: 'Toronto, ON', degree: 'BCom, Supply Chain Management', dates: 'Sep 2021 – Apr 2025', bullets: ['Relevant coursework: Procurement, Contract Law, Operations Research'] },
      ],
      experience: [
        { title: 'Procurement Analyst', org: 'Northline Health', location: 'Toronto, ON', dates: 'May 2025 – Present', bullets: ['Ran six competitive RFPs for clinical supplies and cut unit cost by eleven percent on the largest', 'Built a supplier scorecard in Excel and Power BI that the category team now reviews monthly', 'Moved purchase approvals into SAP Ariba, ending a paper sign-off that took a week'] },
        { title: 'Purchasing Assistant', org: 'Bayview Foods', location: 'Mississauga, ON', dates: 'Sep 2023 – Apr 2025', bullets: ['Reconciled purchase orders against invoices and cleared a two-month backlog', 'Kept the approved vendor list current and flagged lapsed insurance certificates'] },
      ],
      projects: [],
      skills: [
        { category: 'Procurement', items: 'Strategic sourcing, RFP management, Supplier evaluation, Contract negotiation, Spend analysis, Category management, Vendor management, Purchase order management, Cost reduction' },
        { category: 'Systems', items: 'SAP Ariba, Coupa, Oracle, Excel, Advanced Excel, Power BI, Microsoft Office, Microsoft 365, Microsoft Word, PowerPoint, Outlook, Windows' },
        { category: 'Strengths', items: 'Problem solving, Communication, Teamwork, Attention to detail, Leadership, Time management, Negotiation, Stakeholder management' },
      ],
    },
    rules: [onePage],
    postings: [
      { role: 'Procurement Analyst', text: 'Procurement analyst. Lead strategic sourcing and RFPs, evaluate suppliers, run spend analysis in Excel, and work in SAP Ariba. Stakeholder management across clinical departments.' },
      { role: 'Buyer', text: 'Buyer for a food distributor. Purchase order management, vendor management and negotiation. Coupa experience is an asset.' },
    ],
  },
];
