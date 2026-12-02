// Workflow definitions and pure engine helpers (no database, no network).
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import { VIDEO_WORKFLOW, WEB_BUILD_WORKFLOW, WEB_UPDATE_WORKFLOW, STORY_SERIES_WORKFLOW, STORY_EPISODE_WORKFLOW, SCHEMAS, stepDef, durationTarget } from '../server/workflows.mjs';
import { buildPublishPlan, parseLocal } from '../server/lib/engine.mjs';
import { cleanNarration, alignWords, spokenText, evenWords, hasCues, friendlyVoiceError, deliveryTags, mixArgs } from '../server/video/produce.mjs';
import { formatOutput, scriptCheckReport } from '../server/lib/format.mjs';
import { profileText } from '../server/lib/profiles.mjs';
import { slugify, uploadText } from '../server/lib/library.mjs';
import { alignmentToWords, narrationVoices, voiceNamedIn } from '../server/lib/ai.mjs';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('video: each role does its own step, gates where the Director decides', () => {
  assert.deepEqual(VIDEO_WORKFLOW.map((s) => [s.key, s.employeeId, s.executor]), [
    ['ideas', 'nadia', 'agent'], ['script', 'felix', 'agent'], ['script_check', 'daren', 'agent'], ['storyboard', 'ethan', 'agent'], ['audio_direction', 'maya', 'agent'],
    ['render_video', null, 'render'], ['qa_video', 'daren', 'qa'], ['distribution', 'olivier', 'agent'],
  ]);
  assert.deepEqual(VIDEO_WORKFLOW.filter((s) => s.gate).map((s) => s.gate), ['choose_idea', 'approve_script', 'video_review', 'publish']);
  assert.deepEqual(stepDef('animated_video', 'qa_video').revisable, ['script', 'storyboard', 'audio_direction', 'render_video']);
});
t('story series: Nadia ideas, Director approves the plan, every part reviewed and approved for posting', () => {
  assert.deepEqual(STORY_SERIES_WORKFLOW.map((s) => [s.key, s.employeeId, s.gate || null]), [['ideas', 'nadia', 'choose_idea'], ['series_plan', 'felix', 'approve_series'], ['character_design', 'ethan', null]]);
  assert.deepEqual(STORY_EPISODE_WORKFLOW.map((s) => s.key), ['script', 'script_check', 'storyboard', 'audio_direction', 'render_video', 'qa_video', 'distribution']);
  assert.deepEqual(STORY_EPISODE_WORKFLOW.filter((s) => s.gate).map((s) => s.gate), ['approve_script', 'video_review', 'publish']);
  assert.match(STORY_EPISODE_WORKFLOW[0].instruction, /cliffhanger/);
  assert.ok(SCHEMAS.STORYBOARD_SCHEMA.properties.template.enum.includes('story'));
});
t('web: plan approved before code, review before release, code only by devagent', () => {
  for (const wf of [WEB_BUILD_WORKFLOW, WEB_UPDATE_WORKFLOW]) {
    const keys = wf.map((s) => s.key);
    assert.ok(keys.indexOf('plan') < keys.indexOf('implement') && keys.indexOf('qa_web') < keys.indexOf('release'));
    assert.equal(wf.find((s) => s.key === 'plan').gate, 'approve_plan');
    assert.equal(wf.find((s) => s.key === 'qa_web').gate, 'web_review');
    assert.ok(wf.filter((s) => ['implement', 'qa_web', 'release'].includes(s.key)).every((s) => s.executor === 'devagent'));
  }
});
t('structured outputs use strict-compatible schemas', () => {
  const walk = (s) => {
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk); }
    if (s.type === 'array') { assert.equal(s.minItems, undefined); walk(s.items); }
  };
  Object.values(SCHEMAS).forEach(walk);
});
t('narration: stage notes are never read aloud', () => {
  assert.equal(cleanNarration('Adegan 2: "Arus terfokus ke benda kerja. (fakta: las basah)" [zoom]'), 'Arus terfokus ke benda kerja.');
  assert.equal(cleanNarration('Rumah itu kosong. Close up menunjukan tekstur dan noda.'), 'Rumah itu kosong.');
  assert.ok(hasCues('Close up menunjukan tekstur dan noda.'));
  assert.equal(spokenText('Suhu 4.000 °C', [{ written: '4.000 °C', spoken: 'empat ribu derajat celcius' }]), 'Suhu empat ribu derajat celcius');
});
t('captions keep the script spelling when word counts match', () => {
  const words = alignWords('Kenapa las 4.000°C?', [{ word: 'kenapa', start: 0, end: 0.4 }, { word: 'las', start: 0.4, end: 0.6 }, { word: '4000', start: 0.6, end: 1 }], 10);
  assert.deepEqual(words.map((w) => w.text), ['Kenapa', 'las', '4.000°C?']);
  assert.equal(words[0].start, 10);
  const even = evenWords('satu dua tiga', 0, 3);
  assert.equal(even.length, 3);
  assert.ok(even[2].end <= 3);
});
t('publish plan: Director overrides, future time, affiliate CTA once', () => {
  const pkg = { posts: [{ platform: 'tiktok', title: 'T', caption: 'Halo', hashtags: ['fyp', '#edukasi'] }, { platform: 'instagram', title: 'I', caption: 'Hai', hashtags: [] }], recommended_time: '2020-01-01 19:00', affiliate_cta: 'Cek keranjang kuning!' };
  assert.ok(!buildPublishPlan(pkg, {}, {}).posts[0].caption.includes('keranjang'), 'no affiliate CTA without an affiliate product');
  const plan = buildPublishPlan(pkg, { platforms: ['tiktok'] }, { affiliate: { product: 'x' } });
  assert.deepEqual(plan.posts.map((p) => p.platform), ['tiktok']);
  assert.ok(new Date(plan.scheduledAt).getTime() > Date.now());
  assert.ok(plan.posts[0].caption.endsWith('Cek keranjang kuning!'));
  assert.deepEqual(plan.posts[0].hashtags, ['#fyp', '#edukasi']);
  const edited = buildPublishPlan(pkg, { posts: [{ platform: 'instagram', caption: 'Caption baru' }] });
  assert.equal(edited.posts.find((p) => p.platform === 'instagram').caption, 'Caption baru');
  assert.equal(parseLocal('2026-12-01 19:30').toISOString(), '2026-12-01T12:30:00.000Z');
});
t('ElevenLabs character timing becomes word timing', () => {
  const text = 'Gaji Dina habis, cuma lima puluh ribu.';
  const c = [...text];
  const words = alignmentToWords({ characters: c, character_start_times_seconds: c.map((_, i) => i * 0.05), character_end_times_seconds: c.map((_, i) => i * 0.05 + 0.05) });
  assert.deepEqual(words.map((w) => w.word), ['Gaji', 'Dina', 'habis,', 'cuma', 'lima', 'puluh', 'ribu.']);
  assert.ok(words.every((w, i) => w.end > w.start && (i === 0 || w.start >= words[i - 1].end)));
});
t('duration choice drives words and scenes', () => {
  assert.equal(durationTarget('animated_video', {}).min, 1);
  assert.equal(durationTarget('story_episode', {}).min, 2);
  const three = durationTarget('story_episode', { durationMin: 3 });
  assert.deepEqual([three.min, three.words, three.scenes], [3, [315, 435], [14, 22]]);
  assert.equal(durationTarget('story_episode', { durationMin: 9 }).min, 2);
  assert.ok(STORY_EPISODE_WORKFLOW[0].instruction.includes('TARGET DURASI'));
});
t('emotion tags shape the voice but never reach captions', () => {
  assert.equal(deliveryTags('[whispers] pelan [sad][slowly] <x> [a] [b] [c]'), '[whispers] [sad] [slowly]');
  const text = '[whispers] Lewat tengah malam. [nervous] Pelan.';
  const c = [...text];
  const words = alignmentToWords({ characters: c, character_start_times_seconds: c.map((_, i) => i * 0.05), character_end_times_seconds: c.map((_, i) => i * 0.05 + 0.05) });
  assert.deepEqual(words.map((w) => w.word), ['Lewat', 'tengah', 'malam.', 'Pelan.']);
});
t('soundtrack mix: music ducked under the voice, ambience and effects placed in time', () => {
  const args = mixArgs({ narration: 'n.mp3', music: 'm.mp3', ambience: [{ file: 'a.mp3', start: 2, dur: 5 }], sfx: [{ file: 's.mp3', at: 3.15 }], total: 30, out: 'o.mp3' });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /sidechaincompress/);
  assert.match(graph, /adelay=2000\|2000/);
  assert.match(graph, /adelay=3150\|3150/);
  assert.match(graph, /amix=inputs=4/);
  assert.ok(!mixArgs({ narration: 'n.mp3', music: null, ambience: [], sfx: [], total: 5, out: 'o.mp3' }).join(' ').includes('sidechain'));
});
t('voice errors are explained in Indonesian', () => {
  assert.match(friendlyVoiceError(new Error('ElevenLabs: Free users cannot use library voices via the API.'), 'Indah'), /Upgrade paket ElevenLabs/);
});
t('a revision that names a voice switches to it', () => {
  const v = [{ id: '1', name: 'Indah - Expressive, Clean' }, { id: '2', name: 'Yudo - Soft, Soothing and Calm' }];
  assert.equal(voiceNamedIn('ganti suaranya ke Yudo ya, lebih pelan', v).id, '2');
  assert.equal(voiceNamedIn('suara kurang hangat', v), null);
});
t('Indonesian voices are preferred for narration', () => {
  const v = [{ name: 'Bella', labels: { language: 'en' } }, { name: 'Putra', labels: { language: 'id' } }, { name: 'Indah', labels: { locale: 'id-ID' } }];
  assert.deepEqual(narrationVoices(v).map((x) => x.name), ['Putra', 'Indah']);
  assert.equal(narrationVoices([v[0]]).length, 1);
});
t('outputs are readable for the Director', () => {
  const text = formatOutput('ideas', { ideas: [{ title: 'A', hook: 'H', angle: 'X', format: 'cards', why_it_works: 'W', key_facts: ['f'], sources: [{ title: 's', url: 'https://x' }], affiliate_fit: '-' }], recommendation: 'A' });
  assert.match(text, /IDE 1 · A \[motion cards\]/);
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = (await runnerImport(path.join(root, 'remotion/captions.ts'), { root, configFile: false, cacheDir: path.join(os.tmpdir(), 'kantor-vite'), logLevel: 'error' })).module;
t('captions: short chunks, keyword highlighted, no gaps', () => {
  const w = 'Kenapa las bawah air tidak menyetrum penyelamnya? Ternyata jawabannya gelembung.'.split(' ').map((x, i) => ({ text: x, start: i * 0.4, end: i * 0.4 + 0.35 }));
  const chunks = C.chunkWords(w, 2);
  assert.ok(chunks.every((c) => c.words.length >= 1 && c.words.length <= 3));
  assert.ok(chunks.some((c) => c.words.includes('penyelamnya')));
  const hit = chunks.find((c) => c.words.includes('menyetrum'));
  assert.equal(hit.words[hit.highlight], 'menyetrum');
  for (let i = 0; i < chunks.length - 1; i++) assert.ok(chunks[i].end <= chunks[i + 1].start + 1e-9);
});
t('script check sits between script and production, with its own gate', () => {
  for (const wf of [VIDEO_WORKFLOW, STORY_EPISODE_WORKFLOW]) {
    const keys = wf.map((x) => x.key);
    assert.equal(keys.indexOf('script_check'), keys.indexOf('script') + 1);
    assert.ok(keys.indexOf('script_check') < keys.indexOf('storyboard'));
    const c = wf.find((x) => x.key === 'script_check');
    assert.equal(c.gate, 'approve_script');
    assert.deepEqual(c.revisable, ['script']);
    assert.ok(SCHEMAS[c.schema]);
  }
  const text = scriptCheckReport({ lolos: false, skor: 5, catatan: 'Hook lemah.', diperbaiki_felix: true, masalah: [{ adegan: 1, jenis: 'hook', wajib: true, masalah: 'basa-basi', saran: 'langsung ke konflik' }] }, { title: 'T', scenes: [{ spoken: 'Kalimat satu.' }] });
  assert.match(text, /Belum lolos/);
  assert.match(text, /\[WAJIB\] Adegan 1/);
  assert.match(text, /1\. Kalimat satu\./);
});
t('account profile text lists only what is filled', () => {
  const p = profileText({ name: 'Cerita Kita', handle: 'ceritakita', topic: 'drama keluarga', audience: '', tone: 'santai', forbidden: 'janji penghasilan', notes: '' });
  assert.match(p, /PROFIL AKUN/);
  assert.match(p, /@ceritakita/);
  assert.match(p, /Dilarang: janji penghasilan/);
  assert.doesNotMatch(p, /Penonton/);
  assert.equal(profileText(null), '');
});
t('manual upload: caption + missing hashtags, readable file names', () => {
  assert.equal(uploadText({ caption: 'Part 2 sudah tayang! #cerita', hashtags: ['#cerita', 'drama', '#fyp'] }), 'Part 2 sudah tayang! #cerita\n\n#drama #fyp');
  assert.equal(uploadText({ caption: 'Tanpa tag', hashtags: [] }), 'Tanpa tag');
  assert.equal(slugify('Pamali Jam 3: Lampu Minyak — Part 1'), 'pamali-jam-3-lampu-minyak-part-1');
});
const S = await import('../server/lib/social.mjs');
t('social: whereIs follows the personal schedule (WIB)', () => {
  const p = { schedule: { arrive: '07:52', leave: '16:58', sleep: '22:10', wake: '04:40' } };
  const at = (iso) => S.whereIs(p, new Date(iso));
  assert.equal(at('2026-11-26T03:00:00Z'), 'kantor'); // Thu 10:00 WIB
  assert.equal(at('2026-11-26T12:00:00Z'), 'mess'); // Thu 19:00 WIB
  assert.equal(at('2026-11-26T16:00:00Z'), 'tidur'); // Thu 23:00 WIB
  assert.equal(at('2026-11-28T03:00:00Z'), 'mess'); // Sat 10:00 WIB
  assert.equal(S.whereIs({}, new Date()), 'kantor');
});
console.log(n + ' workflow tests passed');
