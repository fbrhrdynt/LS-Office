import { useState } from 'react';
import { api, fmtTime, STATUS_LABEL, type PubJob } from './api';

/** Approved video + the exact caption per platform, for uploading by hand while accounts are not connected. */
const PLATFORM: Record<string, string> = { tiktok: '🎵 TikTok', instagram: '📸 Instagram', youtube: '▶️ YouTube Shorts', facebook: '📘 Facebook' };

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}

export function PostCard({ j, onChanged }: { j: PubJob; onChanged: () => void }) {
  const [copied, setCopied] = useState('');
  const [marking, setMarking] = useState(false);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const text = j.text ?? j.caption ?? '';
  const done = j.status === 'published';
  const call = async (path: string, json: unknown = {}) => {
    setError('');
    try { await api('/publications/' + j.id + '/' + path, { json }); setMarking(false); onChanged(); } catch (e) { setError((e as Error).message); }
  };
  const doCopy = async (what: string, value: string) => { if (await copy(value)) { setCopied(what); window.setTimeout(() => setCopied(''), 1800); } };
  return (
    <div className="lc-kit-post" data-done={done || undefined}>
      <div className="lc-row between">
        <b>{PLATFORM[j.platform] ?? j.platform}</b>
        <span className="lc-chip sm" data-s={j.status}>{done ? (j.manual ? 'Sudah diupload manual' : 'Tayang') : j.status === 'awaiting_connection' ? 'Upload manual' : STATUS_LABEL[j.status] || j.status}</span>
      </div>
      <small className="lc-muted">{done ? 'Diupload ' + fmtTime(j.published_at) : 'Jadwal yang disetujui: ' + fmtTime(j.scheduled_at) + ' WIB'}</small>
      {j.title && j.platform === 'youtube' && <div className="lc-kit-line"><span>Judul: <b>{j.title}</b></span><button type="button" className="sm" onClick={() => void doCopy('title', j.title!)}>{copied === 'title' ? '✓ Tersalin' : '📋 Salin judul'}</button></div>}
      <textarea readOnly rows={Math.min(10, Math.max(4, text.split('\n').length + 1))} value={text} onFocus={(e) => e.currentTarget.select()} />
      <div className="lc-row">
        <button type="button" className={done ? '' : 'lc-primary'} onClick={() => void doCopy('caption', text)}>{copied === 'caption' ? '✓ Caption tersalin' : '📋 Salin caption + hashtag'}</button>
        {!done && !marking && <button type="button" onClick={() => setMarking(true)}>✅ Sudah saya upload</button>}
        {done && j.post_url && <a className="lc-btn" href={j.post_url} target="_blank" rel="noreferrer">Lihat postingan ↗</a>}
        {done && j.manual && <button type="button" className="sm" onClick={() => void call('undo')}>Batalkan tanda</button>}
        {j.status === 'failed' && <button type="button" onClick={() => void call('retry')}>Ulangi otomatis</button>}
        {j.status === 'scheduled' && <button type="button" className="sm" onClick={() => void call('now')}>Posting otomatis sekarang</button>}
        {['scheduled', 'awaiting_connection', 'failed'].includes(j.status) && <button type="button" className="sm lc-danger" onClick={() => { if (confirm('Batalkan posting ' + j.platform + '?')) void call('cancel'); }}>Batal posting</button>}
      </div>
      {marking && (
        <div className="lc-row">
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link postingan (opsional), https://…" />
          <button type="button" className="lc-primary" onClick={() => void call('manual', { url: link })}>Simpan</button>
          <button type="button" onClick={() => setMarking(false)}>Batal</button>
        </div>
      )}
      {error && <p className="lc-error sm">{error}</p>}
    </div>
  );
}

export default function UploadKit({ taskId, jobs, fileName, onChanged }: { taskId: string; jobs: PubJob[]; fileName?: string | null; onChanged: () => void }) {
  const open = jobs.filter((j) => j.status !== 'published').length;
  return (
    <section className="lc-section lc-kit">
      <h4>📦 Video & caption final</h4>
      <p className="lc-muted">{open ? 'Akun sosial belum terhubung? Download videonya, salin caption per platform, upload sendiri, lalu tandai "Sudah saya upload".' : 'Semua platform sudah diupload. Video & caption tetap tersimpan di sini.'}</p>
      <video className="lc-video" src={'/api/tasks/' + taskId + '/video'} controls playsInline preload="metadata" />
      <a className="lc-btn lc-primary" href={'/api/tasks/' + taskId + '/video?download=1'}>⬇ Download MP4{fileName ? ' · ' + fileName : ''}</a>
      {jobs.map((j) => <PostCard key={j.id} j={j} onChanged={onChanged} />)}
    </section>
  );
}
