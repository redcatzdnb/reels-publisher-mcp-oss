import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const [videoFile, coverFile, captionFile, publishAt, feed, approval] = process.argv.slice(2);
if (!publishAt || !/(Z|[+-]\d\d:\d\d)$/.test(publishAt) || !Number.isFinite(Date.parse(publishAt)) ||
    !['true', 'false'].includes(feed) || approval !== '--approved') {
  console.error('node prepare.mjs VIDEO.mp4 COVER.jpg CAPTION.txt ISO-8601 true|false --approved');
  process.exit(1);
}

function readMedia(path, maxBytes) {
  const info = statSync(path);
  if (!info.isFile() || info.size <= 0 || info.size > maxBytes) {
    throw new Error('Файл отсутствует или выходит за предел размера ' + maxBytes);
  }
  const bytes = readFileSync(path);
  return { bytes, size: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') };
}

function probe(path) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format',
    '-of', 'json', path], {encoding: 'utf8'}));
}

const video = readMedia(videoFile, 45000000);
const cover = readMedia(coverFile, 8000000);
const caption = readFileSync(captionFile, 'utf8').trim();
const { streams, format } = probe(videoFile);
const picture = streams.find(stream => stream.codec_type === 'video');
const sound = streams.find(stream => stream.codec_type === 'audio');
const [frames, seconds] = (picture?.avg_frame_rate || '0/1').split('/').map(Number);
const fps = frames / seconds;
if (video.bytes.toString('ascii', 4, 8) !== 'ftyp' || !picture ||
    !['h264', 'hevc'].includes(picture.codec_name) || !['yuv420p', 'yuvj420p', 'yuv420p10le'].includes(picture.pix_fmt) ||
    picture.width > 1920 || fps < 23 || fps > 60 ||
    !(Number(format.duration) >= 3 && Number(format.duration) <= 900) ||
    Number(picture.bit_rate) > 25000000 ||
    (sound && (sound.codec_name !== 'aac' || Number(sound.sample_rate) > 48000 || sound.channels > 2))) {
  throw new Error('MP4 не прошёл локальную проверку формата Meta');
}
if (cover.bytes.subarray(0, 3).toString('hex') !== 'ffd8ff' ||
    probe(coverFile).streams[0]?.codec_name !== 'mjpeg' || caption.length > 2200) {
  throw new Error('Обложка должна быть JPEG, подпись до 2200 символов');
}

const root = dirname(fileURLToPath(import.meta.url));
const staging = join(root, 'public', 'reels', video.hash);
mkdirSync(staging, {recursive: true});
copyFileSync(videoFile, join(staging, 'video.mp4'));
copyFileSync(coverFile, join(staging, cover.hash + '.jpg'));
console.log(JSON.stringify({videoHash: video.hash, coverHash: cover.hash, videoSize: video.size,
  coverSize: cover.size, caption, publishAt, shareToFeed: feed === 'true'}));
