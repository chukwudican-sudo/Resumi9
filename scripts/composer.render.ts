import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

/**
 * The change box and the download button, driven in a real browser.
 *
 * Two of the four "Change something" bugs live in component state, not in a
 * pure function, and neither could be caught by the suite:
 *
 *   - The fix button's prefill — "Cut it down to 1 page." — stayed in the box
 *     after it failed. The next instruction was typed onto the end of it
 *     ("…1 page.In the LedgerFlow project…") and both ran as one sentence.
 *   - A new version cleared the prefetched PDF, the compile that followed was
 *     refused, nothing retried, and the button said "Preparing…" until the
 *     page was reloaded.
 *
 * `buttonLabel` and the readers have unit tests; the WIRING does not, and the
 * wiring is where both bugs were. So the real ApplicationView is bundled with
 * the real providers and mounted in headless Chrome, and the checks below
 * press the real buttons. Confirmed to fail on the previous code and pass on
 * this one — the only evidence worth having for a fix to a component.
 *
 * Same shape as inbox.render.ts, including its output-directory guard, for the
 * same reason: the `rmSync` below is the call that destroyed this machine's
 * node installation once.
 *
 *     npx tsx scripts/composer.render.ts            # check, then exit
 *     npx tsx scripts/composer.render.ts --serve    # leave it up to look at
 */

const MARKER = '.resumi9-render';

/** argv[0] is the interpreter and argv[1] is the script. See inbox.render.ts. */
function outputDirectory(): string {
  const given = process.argv.slice(2).find((arg) => !arg.startsWith('-'));
  return path.resolve(given ?? '/tmp/resumi9-composer');
}

/** An empty output directory, or a refusal. Both conditions, always. */
function resetDirectory(out: string): void {
  const allowed = ['/tmp/', '/private/tmp/', `${process.cwd()}/`];
  if (!allowed.some((root) => out.startsWith(root))) {
    throw new Error(
      `Refusing to write to ${out}: an output directory must be under /tmp or the working directory.`,
    );
  }
  if (fs.existsSync(out)) {
    if (!fs.statSync(out).isDirectory()) {
      throw new Error(`Refusing to delete ${out}: it is a file, not a directory this script made.`);
    }
    if (!fs.existsSync(path.join(out, MARKER))) {
      throw new Error(`Refusing to delete ${out}: no ${MARKER} in it, so this script did not create it.`);
    }
    fs.rmSync(out, { recursive: true, force: true });
  }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, MARKER), 'Written by scripts/composer.render.ts. Safe to delete.\n');
}

/** The real component, bundled for a browser. */
async function bundle(into: string): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(into, 'build-'));
  /*
   * Server actions cannot run in a browser and the composer never calls them.
   * Stubbed by module path rather than by faking the whole module graph, the
   * same way inbox.render.ts does it.
   */
  const stub = path.join(tmp, 'actions.ts');
  fs.writeFileSync(
    stub,
    'export const polishMasterResume = async () => {};\n' +
      'export const restoreResumeVersion = async () => {};\n' +
      'export const setApplicationStatus = async () => {};\n' +
      'export const deleteApplication = async () => {};\n' +
      'export const strengthenBullet = async () => ({});\n',
  );

  const entry = path.join(tmp, 'entry.tsx');
  const app = process.cwd();
  fs.writeFileSync(
    entry,
    `import { createRoot } from 'react-dom/client';\n` +
      `import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';\n` +
      `import ApplicationView from '${path.join(app, 'app/components/applications/ApplicationView')}';\n` +
      `import ConfirmProvider from '${path.join(app, 'app/components/undo/ConfirmProvider')}';\n` +
      `import UndoProvider from '${path.join(app, 'app/components/undo/UndoProvider')}';\n` +
      `const props = JSON.parse(document.getElementById('props')!.textContent!);\n` +
      `const router = { push(){}, replace(){}, refresh(){}, back(){}, forward(){}, prefetch(){} };\n` +
      `createRoot(document.getElementById('root')!).render(\n` +
      `  <AppRouterContext.Provider value={router as never}>\n` +
      `    <UndoProvider><ConfirmProvider><ApplicationView {...props} /></ConfirmProvider></UndoProvider>\n` +
      `  </AppRouterContext.Provider>,\n` +
      `);\n`,
  );

  try {
    await esbuild.build({
      entryPoints: [entry],
      outfile: path.join(into, 'app.js'),
      bundle: true,
      format: 'iife',
      // The entry is written beside the OUTPUT, which has no node_modules above it.
      absWorkingDir: app,
      nodePaths: [path.join(app, 'node_modules')],
      jsx: 'automatic',
      loader: { '.ts': 'ts', '.tsx': 'tsx' },
      define: { 'process.env.NODE_ENV': '"production"' },
      /*
       * next/link reads `process.env` at module scope, so the global has to
       * exist before any module body runs — a `define` for one key does not
       * cover the others it reads, and the page threw before React mounted.
       */
      banner: { js: 'window.process = window.process || { env: { NODE_ENV: "production" } };' },
      logLevel: 'warning',
      plugins: [
        {
          name: 'stub-server-actions',
          setup(build: esbuild.PluginBuild) {
            build.onResolve({ filter: /server\/actions$/ }, () => ({ path: stub }));
          },
        },
      ],
    });
  } catch (error) {
    for (const problem of (error as { errors?: { text: string; location?: { file: string; line: number } }[] }).errors ?? []) {
      console.error(`   esbuild: ${problem.text}${problem.location ? `  (${problem.location.file}:${problem.location.line})` : ''}`);
    }
    throw error;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

/**
 * A resume whose page rule FAILS, which is what draws the fix button.
 *
 * Invented, not anybody's: this script must run for any developer, and nothing
 * here touches the database at all.
 */
const PROPS = {
  applicationId: 'app_rendercheck',
  isLatest: true,
  startTailor: false,
  editsSinceTailor: 0,
  requirementMatch: { have: ['TypeScript'], missing: ['Kubernetes'] },
  ruleResults: [
    {
      ruleId: 'r1',
      text: 'My resume must fit on one page',
      verdict: 'fail',
      evidence: 'This version runs to 2 pages.',
      // Written by ruleCheck.ts. fitRequest.test.ts keeps the two in step.
      fix: 'Cut it down to 1 page.',
    },
  ],
  status: 'draft',
  posting: {
    company: 'An Employer',
    role: 'Software Engineer Intern',
    location: 'Toronto, ON',
    description: 'We want TypeScript and Kubernetes.',
    sourceUrl: null,
    requirements: ['TypeScript', 'Kubernetes'],
  },
  resume: {
    structure: {
      name: 'A Person',
      contact: { email: 'a@example.invalid' },
      education: [{ school: 'A University', location: 'Oshawa, ON', degree: 'BEng', dates: '2023 – 2028', bullets: [] }],
      experience: [{ title: 'Engineer', org: 'Droady', location: 'SF', dates: '2025 – 2026', bullets: ['shipped a thing', 'and another'] }],
      projects: [{ name: 'LedgerFlow', tech: 'Java, Kafka', dates: '2026', bullets: ['a ledger', 'chaos mode'] }],
      skills: [{ category: 'Languages', items: 'Java, TypeScript' }],
    },
    matchScore: 62,
    missingRequirements: ['Kubernetes'],
    log: ['You asked: "shorten the Droady bullets"'],
    warnings: [],
    version: 2,
  },
  versions: [{ id: 'res_1', version: 2, createdAt: new Date().toISOString(), mode: 'instructed' }],
};

/** The app's own stylesheet, so nothing is hidden by a class that never shipped. */
function stylesheet(): string {
  try {
    return execSync('npx tailwindcss -i ./app/globals.css --minify', {
      cwd: process.cwd(),
      encoding: 'utf-8',
      maxBuffer: 20_000_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
}

function writePage(out: string): void {
  fs.writeFileSync(
    path.join(out, 'index.html'),
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>Resumi9 change box</title><style>${stylesheet()}</style></head><body>` +
      `<div id="root"></div>` +
      `<script id="props" type="application/json">${JSON.stringify(PROPS).replace(/</g, '\\u003c')}</script>` +
      `<script src="/app.js"></script></body></html>`,
  );
}

function serve(from: string, port: number): http.Server {
  return http
    .createServer((request, response) => {
      const asked = decodeURIComponent((request.url ?? '/').split('?')[0]);
      const file = path.join(from, asked === '/' ? 'index.html' : asked);
      if (!file.startsWith(from) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        response.writeHead(404).end('not found');
        return;
      }
      response
        .writeHead(200, {
          'content-type': file.endsWith('.js') ? 'text/javascript' : 'text/html',
          // Never a stale bundle: the whole point is to drive THIS build.
          'cache-control': 'no-store',
        })
        .end(fs.readFileSync(file));
    })
    .listen(port);
}

const CHROME =
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/` +
  `Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;

async function main() {
  const out = outputDirectory();
  resetDirectory(out);
  await bundle(out);
  writePage(out);
  console.log(`wrote ${path.join(out, 'index.html')}`);

  /*
   * A port per process. A run that threw used to leave Chrome alive holding a
   * fixed debugging port, and the NEXT run attached to that stale browser and
   * reported on a page built by the previous build — which is how this script
   * first "passed" against a 404.
   */
  const port = 4190 + (process.pid % 300);
  const debugPort = 9400 + (process.pid % 300);
  const server = serve(out, port);

  if (process.argv.includes('--serve')) {
    console.log(`\nserving http://127.0.0.1:${port}  (ctrl-c to stop)\n`);
    await new Promise(() => {});
  }

  if (!fs.existsSync(CHROME)) {
    console.log(`\nNo headless Chrome at ${CHROME}`);
    console.log('Open the page above by hand, or install one, and run again.');
    server.close();
    return;
  }

  const profile = fs.mkdtempSync(path.join(out, 'profile-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      `http://127.0.0.1:${port}/`,
    ],
    { stdio: 'ignore' },
  );

  const done = (code: number) => {
    chrome.kill();
    server.close();
    process.exit(code);
  };

  try {
    let target: string | undefined;
    for (let i = 0; i < 60 && !target; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        const list = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()) as {
          type: string;
          url: string;
          webSocketDebuggerUrl?: string;
        }[];
        target = list.find((t) => t.type === 'page' && t.url.includes(String(port)))?.webSocketDebuggerUrl;
      } catch {
        /* not up yet */
      }
    }
    if (!target) throw new Error('Chrome did not come up.');

    const ws = new WebSocket(target);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let id = 0;
    const send = (method: string, params: unknown = {}): Promise<Record<string, any>> =>
      new Promise((resolve, reject) => {
        const mine = ++id;
        const onMessage = (event: MessageEvent) => {
          const message = JSON.parse(String(event.data));
          if (message.id !== mine) return;
          ws.removeEventListener('message', onMessage);
          message.error ? reject(new Error(message.error.message)) : resolve(message.result);
        };
        ws.addEventListener('message', onMessage);
        ws.send(JSON.stringify({ id: mine, method, params }));
      });

    const evaluate = async (expression: string) => {
      const got = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (got.exceptionDetails) {
        throw new Error(got.exceptionDetails.exception?.description ?? 'the page threw');
      }
      return got.result.value;
    };

    ws.addEventListener('message', (event: MessageEvent) => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Runtime.exceptionThrown') {
        const detail = message.params.exceptionDetails;
        console.error(`   page error: ${detail.exception?.description ?? detail.text}`);
      }
    });
    await send('Runtime.enable');

    for (let i = 0; i < 40; i++) {
      if (await evaluate(`!!document.querySelector('textarea')`)) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    const results: [string, boolean, string][] = [];
    const check = (name: string, pass: boolean, detail = '') => results.push([name, pass, detail]);

    check('the composer mounted', await evaluate(`!!document.querySelector('textarea')`));
    check(
      'the failing page rule offers "Ask it to fix this — free"',
      await evaluate(`!![...document.querySelectorAll('button')].find(b => b.textContent.includes('Ask it to fix this'))`),
    );

    await evaluate(
      `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Ask it to fix this')).click(); true`,
    );
    await new Promise((r) => setTimeout(r, 150));
    const prefilled = await evaluate(`document.querySelector('textarea').value`);
    check('pressing it prefills the box', prefilled === 'Cut it down to 1 page.', `box: "${prefilled}"`);

    // Every apply from here fails, which is the state the bug lived in.
    await evaluate(`
      window.__calls = [];
      window.fetch = async (url, init) => {
        window.__calls.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ error: { message: 'That edit came back unusable.' } }),
          { status: 502, headers: { 'content-type': 'application/json' } });
      };
      true`);

    const apply = `
      (() => {
        const b = [...document.querySelectorAll('button')].find(x => /^Apply/.test(x.textContent.trim()));
        if (!b) return 'no apply button';
        b.click();
        return 'clicked';
      })()`;
    check('found the Apply button', (await evaluate(apply)) === 'clicked');
    await new Promise((r) => setTimeout(r, 400));

    const afterFail = await evaluate(`document.querySelector('textarea').value`);
    check('a FAILED prefill does not stay in the box', afterFail === '', `box: "${afterFail}"`);
    const sent = await evaluate(`window.__calls`);
    check('and exactly one instruction was sent', Array.isArray(sent) && sent.length === 1, JSON.stringify(sent));

    // The half that must NOT regress: their own sentence is kept, to reword.
    const type = (text: string) => evaluate(`
      (() => {
        const t = document.querySelector('textarea');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(t, ${JSON.stringify(text)});
        t.dispatchEvent(new Event('input', { bubbles: true }));
        return t.value;
      })()`);
    await type('In the LedgerFlow project, mention Kafka');
    await new Promise((r) => setTimeout(r, 120));
    await evaluate(apply);
    await new Promise((r) => setTimeout(r, 400));
    check(
      'a failed sentence THEY typed is kept, to reword',
      (await evaluate(`document.querySelector('textarea').value`)) === 'In the LedgerFlow project, mention Kafka',
    );

    // And the glueing itself: prefill, fail, and nothing is left to type onto.
    await type('');
    await evaluate(
      `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Ask it to fix this')).click(); true`,
    );
    await new Promise((r) => setTimeout(r, 150));
    await evaluate(apply);
    await new Promise((r) => setTimeout(r, 400));
    const boxNow = await evaluate(`document.querySelector('textarea').value`);
    check('after a failed prefill the box is empty, so nothing can be glued on', boxNow === '', `box: "${boxNow}"`);

    /*
     * The download button. Its prefetch 404s here exactly as it does when a
     * compile is refused live, so this is the stuck state verbatim.
     */
    const label = () =>
      evaluate(`(() => { const b = [...document.querySelectorAll('button')]
          .find(x => /Preparing|Download PDF|Building/.test(x.textContent));
        return b ? b.textContent.trim() : 'no download button'; })()`);
    check('the download button starts out preparing', String(await label()).includes('Preparing'), String(await label()));

    let settled = '';
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      settled = String(await label());
      if (!settled.includes('Preparing')) break;
    }
    check(
      'a prefetch that keeps failing recovers to a usable button, with no reload',
      settled.includes('Download PDF'),
      `after waiting, the button says "${settled}"`,
    );

    console.log('');
    for (const [name, pass, detail] of results) {
      console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${name}${pass || !detail ? '' : `\n          ${detail}`}`);
    }
    const bad = results.filter(([, pass]) => !pass).length;
    console.log(`\n${bad === 0 ? 'ALL CHECKS PASSED' : `${bad} CHECK(S) FAILED`}`);
    ws.close();
    done(bad === 0 ? 0 : 1);
  } catch (error) {
    console.error(error);
    done(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
