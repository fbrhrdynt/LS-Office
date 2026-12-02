/**
 * Approved videos are kept for good: when the Director approves posting, the final MP4 is linked into
 * media/approved/ under a readable name and remembered on the task, together with the captions in publication_jobs.
 * Without a connected social account the Director uploads by hand from this "upload kit" and marks each platform done.
 */
import path from 'node:path';
import { copyFile, link, mkdir } from 'node:fs/promises';
import { config } from './config.mjs';

export const slugify = (s) => String(s || 'video').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'video';

/** Keeps a permanent copy (hard link, else copy) of the approved MP4. Returns { path, name } or null. */
export async function keepApprovedVideo(task) {
  if (!task?.artifact_path) return null;
  const dir = path.join(config.mediaRoot, 'approved');
  const day = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const name = day + '-' + slugify(task.title) + '-' + String(task.id).slice(0, 8) + '.mp4';
  const dest = path.join(dir, name);
  try {
    await mkdir(dir, { recursive: true });
    await link(task.artifact_path, dest).catch(async (e) => { if (e.code !== 'EEXIST') await copyFile(task.artifact_path, dest); });
    return { path: dest, name };
  } catch (e) {
    console.error('keep approved video', task.id, e.message);
    return null;
  }
}

/**
 * Worker loop: the API is read-only on media (systemd sandbox), so the worker keeps approved videos.
 * Picks up every task whose posting was approved (it has publication jobs) and has no kept copy yet.
 */
export async function keepPendingApproved(pool) {
  const r = await pool.query("SELECT t.id,t.title,t.artifact_path FROM tasks t WHERE t.artifact_path IS NOT NULL AND NOT (t.meta ? 'approvedVideo') AND EXISTS (SELECT 1 FROM publication_jobs j WHERE j.task_id=t.id) ORDER BY t.updated_at LIMIT 5");
  for (const t of r.rows) {
    const kept = await keepApprovedVideo(t);
    await pool.query("UPDATE tasks SET meta=meta||jsonb_build_object('approvedVideo',$2::jsonb) WHERE id=$1", [t.id, JSON.stringify(kept ? { ...kept, at: new Date().toISOString() } : { error: true, at: new Date().toISOString() })]);
  }
  return false;
}

/** Full text to paste when uploading by hand: caption, then hashtags that are not already in it. */
export function uploadText(job) {
  const caption = String(job.caption || '').trim();
  const tags = (job.hashtags || []).map((h) => '#' + String(h).replace(/^#/, '')).filter((h) => !caption.toLowerCase().includes(h.toLowerCase()));
  return [caption, tags.join(' ')].filter(Boolean).join('\n\n');
}

/** Every approved video (newest first) with its posts, for the Studio upload list. */
export async function approvedVideos(pool, limit = 60) {
  const r = await pool.query(
    `SELECT t.id,t.title,t.task_type,t.status,t.part_no,t.meta->'approvedVideo' AS approved,t.updated_at,
            (SELECT json_agg(json_build_object('id',j.id,'platform',j.platform,'status',j.status,'manual',j.manual,'caption',j.caption,'hashtags',j.hashtags,'title',j.title,'scheduled_at',j.scheduled_at,'published_at',j.published_at,'post_url',j.post_url) ORDER BY j.platform)
               FROM publication_jobs j WHERE j.task_id=t.id) AS posts
     FROM tasks t
     WHERE t.artifact_path IS NOT NULL AND EXISTS (SELECT 1 FROM publication_jobs j WHERE j.task_id=t.id)
     ORDER BY COALESCE((t.meta->'approvedVideo'->>'at')::timestamptz, t.updated_at) DESC LIMIT $1`, [limit]);
  return r.rows.map((x) => ({ ...x, posts: (x.posts || []).map((p) => ({ ...p, text: uploadText(p) })) }));
}
