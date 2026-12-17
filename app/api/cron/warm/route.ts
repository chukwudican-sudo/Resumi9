import { NextRequest, NextResponse } from 'next/server';
import { countFeedbackAcrossUsers } from '../../../server/db/repository';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * A heartbeat, so the database is never asleep when somebody arrives.
 *
 * The free tier pauses a project after about a week with no activity. On
 * 2026-12-17 that is exactly what happened: thirteen days quiet, and the
 * owner's own sign-in was what woke it — `pg_postmaster_start_time()` showed
 * the server had been up for seven minutes. He saw the app's error page and
 * tried again. The next person to meet that page will be a stranger, and
 * strangers do not try again.
 *
 * So: one query a day, which is activity, which is all the pause needs.
 *
 * **Open unless a secret is configured, deliberately.** Vercel only sends the
 * `Authorization: Bearer $CRON_SECRET` header when CRON_SECRET is set, so a
 * route that always demanded it would answer 401 to the very cron meant to
 * keep the database awake — and fail silently, which for this feature is the
 * same as not existing. Unset, it runs for anybody; set, only for the holder.
 * What it costs an attacker is one cheap query, which the landing page also
 * makes, so the open state is not worth guarding harder than this.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  const began = Date.now();
  try {
    // A real read of a real table, not `select 1`: the point is to be
    // activity, and it doubles as proof the app can reach its own data.
    const feedback = await countFeedbackAcrossUsers(60 * 24 * 365 * 20);
    return NextResponse.json({
      ok: true,
      ms: Date.now() - began,
      feedback,
      guarded: Boolean(secret),
      at: new Date().toISOString(),
    });
  } catch (error) {
    // Loud, because a heartbeat that fails quietly is worse than none: it
    // would leave the project paused AND look like it was being kept awake.
    console.error('[Resumi9] Warm-up query failed; the database may be down.', error);
    return NextResponse.json(
      { ok: false, ms: Date.now() - began, at: new Date().toISOString() },
      { status: 503 },
    );
  }
}
