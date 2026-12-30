import { STRINGS, getLang, setLang } from './i18n.js';

const $ = (sel) => document.querySelector(sel);
let lang = getLang();
let state = null;
let lastSig = '';
let selected = null;
let selectedMeta = null;
let selectedMetaKey = '';
let metaFetchId = 0;
let sideTab = 'inspector';
let viewerRel = null;
let viewerZoomed = false;

const t = (key) => STRINGS[lang][key] ?? STRINGS.en[key] ?? key;

const IMAGE = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg', 'heic', 'heif', 'tif', 'tiff']);
const RAW = new Set(['cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2', 'dng', 'pef', 'srw']);
const VIDEO = new Set(['mp4', 'webm', 'mov', 'm4v']);
const AUDIO = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus']);
const READABLE = new Set(['docx', 'txt', 'md', 'csv', 'json', 'xml', 'html', 'rtf']);
const isVisual = (f) => IMAGE.has(f.ext) || RAW.has(f.ext);

const fmtBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(lang === 'id' ? 'id-ID' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDateTime = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'id' ? 'id-ID' : 'en-GB', { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
};
const fmtDuration = (sec) => {
  if (!Number.isFinite(sec)) return null;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')} (${sec}s)`;
};

const fileUrl = (rel) => `/api/file?path=${encodeURIComponent(rel)}`;
const downloadUrl = (rel) => `/api/file?path=${encodeURIComponent(rel)}&download=1`;
const thumbUrl = (rel) => `/api/thumb?path=${encodeURIComponent(rel)}&size=320`;
const previewUrl = (rel, size = 1200) => `/api/preview?path=${encodeURIComponent(rel)}&size=${size}`;
const metaUrl = (rel) => `/api/meta?path=${encodeURIComponent(rel)}`;

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids) if (kid != null && kid !== false) n.append(kid);
  return n;
}

function svgIcon(pathD) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', pathD);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.7');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  s.append(p);
  return s;
}

const EYE_PATH = 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Zm9.5 2.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5Z';
const DL_PATH = 'M12 4v11m0 0-4-4m4 4 4-4M5 18v1a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-1';
const FULL_PATH = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5';

function toast(msg) {
  const box = $('#toast');
  box.textContent = msg;
  box.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('show'), 2600);
}

function allEntries() {
  if (!state) return [];
  const list = [];
  for (const f of state.inbox) list.push({ file: f, rel: f.name, lane: null });
  for (const lane of state.laneOrder) {
    for (const f of state.lanes[lane] ?? []) list.push({ file: f, rel: `${lane}/${f.name}`, lane });
  }
  return list;
}

function findEntry(rel) {
  return allEntries().find((e) => e.rel === rel) ?? null;
}

function setSideTab(tab) {
  sideTab = tab;
  const isInsp = tab === 'inspector';
  $('#tab-inspector').setAttribute('aria-selected', String(isInsp));
  $('#tab-activity').setAttribute('aria-selected', String(!isInsp));
  $('#pane-inspector').hidden = !isInsp;
  $('#pane-activity').hidden = isInsp;
}
$('#tab-inspector').addEventListener('click', () => setSideTab('inspector'));
$('#tab-activity').addEventListener('click', () => setSideTab('activity'));

function card(file, rel) {
  const thumb = el('div', { class: 'thumb' });
  const fallbackText = () => {
    thumb.replaceChildren(file.ext || file.kind.slice(0, 3));
  };
  if (isVisual(file)) {
    const img = el('img', { src: thumbUrl(rel), alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', fallbackText, { once: true });
    thumb.append(img);
  } else if (VIDEO.has(file.ext)) {
    thumb.append(el('video', { src: `${fileUrl(rel)}#t=0.5`, preload: 'metadata', muted: '', playsinline: '', tabindex: '-1' }));
  } else {
    fallbackText();
  }
  const previewBtn = el('button', {
    class: 'card-eye',
    type: 'button',
    title: t('previewFile'),
    'aria-label': `${t('previewFile')} ${file.name}`,
    onclick: (e) => { e.stopPropagation(); openViewer(file, rel); },
  }, svgIcon(EYE_PATH));
  const li = el('li', { class: 'card', tabindex: '0', draggable: 'true', 'data-rel': rel, title: file.name },
    thumb,
    el('div', { class: 'meta' }, el('div', { class: 'name' }, file.name), el('div', { class: 'sub' }, `${file.kind} · ${fmtBytes(file.bytes)}`), qualityLine(state.quality?.[file.name])),
    previewBtn);
  li.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-cullyard', rel); li.classList.add('dragging'); });
  li.addEventListener('dragend', () => li.classList.remove('dragging'));
  li.addEventListener('focus', () => select(rel, false));
  li.addEventListener('click', () => select(rel, true));
  li.addEventListener('dblclick', () => openViewer(file, rel));
  li.addEventListener('keydown', (e) => { if (e.key === 'Enter') openViewer(file, rel); });
  if (rel === selected) li.classList.add('sel');
  return li;
}

// What assess_photos measured, so the person sees the same evidence the agent used.
function qualityLine(q) {
  if (!q) return null;
  const tags = q.flags.map((f) => el('span', { class: `q q-${f}` }, t(`flag_${f}`)));
  if (q.similarGroup && !q.flags.includes('duplicate')) tags.push(el('span', { class: 'q q-best' }, t('flag_best')));
  return el('div', { class: 'quality' }, el('span', { class: 'q-rank' }, `${t('rank')} ${q.rank} · ${Math.round(q.relativeSharpness * 100)}%`), ...tags);
}

function metaRow(label, value) {
  if (value == null || value === '') return null;
  return [el('dt', {}, label), el('dd', {}, value)];
}

function metaSection(title, rows) {
  const clean = rows.filter(Boolean).flat();
  if (!clean.length) return null;
  return el('section', { class: 'meta-sec' }, el('h3', {}, title), el('dl', { class: 'meta-dl' }, ...clean));
}

function buildMetaNode(meta, rel, currentLane) {
  const wrap = el('div', { class: 'meta-wrap' });
  if (state?.laneOrder?.length) {
    wrap.append(el('section', { class: 'meta-sec' },
      el('h3', {}, t('moveTo')),
      el('div', { class: 'lane-pills' }, ...state.laneOrder.map((lane) => {
        const isHere = currentLane === lane;
        return el('button', {
          class: `lane-pill${isHere ? ' active' : ''}`,
          type: 'button',
          'aria-pressed': String(isHere),
          onclick: () => { if (!isHere) move(rel, lane); },
        }, lane);
      }))));
  }

  if (!meta) {
    wrap.append(el('p', { class: 'empty' }, t('loading')));
    return wrap;
  }

  if (meta.kind === 'image' || meta.kind === 'raw') {
    const expParts = [
      meta.aperture,
      meta.shutter,
      meta.iso != null ? `ISO ${meta.iso}` : null,
      meta.focalMm != null ? `${meta.focalMm}mm${meta.focal35mm ? ` (${meta.focal35mm}mm eq)` : ''}` : null,
    ].filter(Boolean);
    const colorParts = [meta.space, meta.depth, meta.channels != null ? `${meta.channels}ch` : null, meta.chromaSubsampling].filter(Boolean);
    const takenLabel = meta.taken ? `${fmtDateTime(meta.taken)}${meta.offsetTime ? ` (${meta.offsetTime})` : ''}` : null;
    const camSec = metaSection(t('sec_camera'), [
      metaRow(t('m_dimensions'), meta.width && meta.height ? `${meta.width} × ${meta.height} px` : null),
      metaRow(t('m_megapixels'), meta.megapixels != null ? `${meta.megapixels} MP` : null),
      metaRow(t('m_aspect'), meta.aspectRatio),
      metaRow(t('m_format'), meta.format ? meta.format.toUpperCase() : null),
      metaRow(t('m_color'), colorParts.length ? colorParts.join(' · ') : null),
      metaRow(t('m_profile'), meta.colorProfile),
      metaRow(t('m_dpi'), meta.density != null ? String(meta.density) : null),
      metaRow(t('m_orientation'), meta.orientation != null ? String(meta.orientation) : null),
      metaRow(t('m_taken'), takenLabel),
      metaRow(t('m_modified_exif'), fmtDateTime(meta.modifyDate)),
      metaRow(t('m_camera'), meta.camera),
      metaRow(t('m_lens'), meta.lens),
      metaRow(t('m_exposure'), expParts.length ? expParts.join(' · ') : null),
      metaRow(t('m_ev'), meta.exposureCompensation),
      metaRow(t('m_program'), meta.exposureProgram),
      metaRow(t('m_mode'), meta.exposureMode),
      metaRow(t('m_metering'), meta.meteringMode),
      metaRow(t('m_wb'), meta.whiteBalance),
      metaRow(t('m_flash'), meta.flash),
      metaRow(t('m_scene'), meta.sceneCaptureType),
      metaRow(t('m_light'), meta.lightSource),
      metaRow(t('m_zoom'), meta.digitalZoomRatio != null ? `${meta.digitalZoomRatio}×` : null),
      metaRow(t('m_software'), meta.software),
      metaRow(t('m_artist'), meta.artist),
      metaRow(t('m_copyright'), meta.copyright),
      metaRow(t('m_description'), meta.description),
    ]);
    if (camSec) wrap.append(camSec);

    if (meta.gps) {
      wrap.append(metaSection(t('sec_gps'), [
        metaRow(t('m_lat'), String(meta.gps.latitude)),
        metaRow(t('m_lon'), String(meta.gps.longitude)),
        metaRow(t('m_alt'), meta.gps.altitudeM != null ? `${meta.gps.altitudeM} m` : null),
      ]));
    }
  }

  const q = meta.quality;
  const ms = meta.measured;
  if (q || ms) {
    const qTags = q ? el('div', { class: 'quality' },
      ...q.flags.map((f) => el('span', { class: `q q-${f}` }, t(`flag_${f}`))),
      q.similarGroup && !q.flags.includes('duplicate') ? el('span', { class: 'q q-best' }, t('flag_best')) : null) : null;
    const sec = metaSection(t('sec_quality'), [
      metaRow(t('m_rank'), q ? `#${q.rank}` : null),
      metaRow(t('m_rel_sharp'), q ? `${Math.round(q.relativeSharpness * 100)}%` : null),
      metaRow(t('m_subj_sharp'), ms ? String(ms.subjectSharpness) : null),
      metaRow(t('m_glob_sharp'), ms ? String(ms.sharpness) : null),
      metaRow(t('m_mean_lum'), ms?.exposure ? `${ms.exposure.mean} / 255` : (q?.mean != null ? `${q.mean} / 255` : null)),
      metaRow(t('m_range'), ms?.exposure ? `${ms.exposure.p5} – ${ms.exposure.p95}` : null),
      metaRow(t('m_shadow'), ms?.exposure ? `${ms.exposure.shadowClipPct}%` : null),
      metaRow(t('m_highlight'), ms?.exposure ? `${ms.exposure.highlightClipPct}%` : null),
      metaRow(t('m_burst'), q?.similarGroup ? `#${q.similarGroup}` : null),
      metaRow(t('m_hash'), ms?.hash ?? null),
    ]);
    if (sec) {
      if (qTags && qTags.childNodes.length) sec.append(qTags);
      wrap.append(sec);
    }
  }

  if (meta.kind === 'video') {
    wrap.append(metaSection(t('sec_video'), [
      metaRow(t('m_duration'), fmtDuration(meta.durationSec)),
      metaRow(t('m_dimensions'), meta.width && meta.height ? `${meta.width} × ${meta.height} px` : null),
      metaRow(t('m_aspect'), meta.aspectRatio),
      metaRow(t('m_codec'), meta.codec),
      metaRow(t('m_fps'), meta.fps != null ? `${meta.fps} fps` : null),
      metaRow(t('m_has_audio'), meta.hasAudio ? t('m_yes') : t('m_no')),
    ]));
  } else if (meta.kind === 'audio') {
    wrap.append(metaSection(t('sec_audio'), [
      metaRow(t('m_duration'), fmtDuration(meta.durationSec)),
      metaRow(t('m_title'), meta.title),
      metaRow(t('m_artist'), meta.artist),
      metaRow(t('m_album'), meta.album),
      metaRow(t('m_genre'), meta.genre),
      metaRow(t('m_year'), meta.year != null ? String(meta.year) : null),
      metaRow(t('m_track'), meta.track != null ? String(meta.track) : null),
      metaRow(t('m_bpm'), meta.bpm != null ? String(meta.bpm) : null),
      metaRow(t('m_codec'), meta.codec),
      metaRow(t('m_bitrate'), meta.kbps != null ? `${meta.kbps} kbps` : null),
      metaRow(t('m_sample_rate'), meta.sampleRate != null ? `${meta.sampleRate} Hz` : null),
      metaRow(t('m_channels'), meta.channels != null ? String(meta.channels) : null),
      metaRow(t('m_lossless'), meta.lossless == null ? null : (meta.lossless ? t('m_yes') : t('m_no'))),
    ]));
  } else if (meta.kind === 'pdf') {
    wrap.append(metaSection(t('sec_pdf'), [
      metaRow(t('m_pages'), meta.pages != null ? String(meta.pages) : null),
      metaRow(t('m_title'), meta.title),
      metaRow(t('m_author'), meta.author),
      metaRow(t('m_subject'), meta.subject),
      metaRow(t('m_creator'), meta.creator),
      metaRow(t('m_producer'), meta.producer),
      metaRow(t('m_created'), fmtDateTime(meta.creationDate)),
      metaRow(t('m_modified'), fmtDateTime(meta.modificationDate)),
    ]));
  } else if (meta.lines != null || meta.chars != null) {
    wrap.append(metaSection(t('sec_text'), [
      metaRow(t('m_lines'), meta.lines != null ? String(meta.lines) : null),
      metaRow(t('m_chars'), meta.chars != null ? String(meta.chars) : null),
    ]));
  }

  let hashValue = null;
  if (meta.sha256) {
    const copyBtn = el('button', {
      type: 'button',
      class: 'mini-copy',
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(meta.sha256);
          copyBtn.textContent = t('copied');
          setTimeout(() => { copyBtn.textContent = t('copyHash'); }, 1500);
        } catch { /* clipboard unavailable */ }
      },
    }, t('copyHash'));
    hashValue = el('div', { class: 'hash-row', title: meta.sha256 }, el('span', {}, `${meta.sha256.slice(0, 16)}…`), copyBtn);
  }

  wrap.append(metaSection(t('sec_file'), [
    metaRow(t('m_name'), meta.name),
    metaRow(t('m_path'), meta.path),
    metaRow(t('m_kind'), `${meta.kind}${meta.ext ? ` (.${meta.ext})` : ''}`),
    metaRow(t('m_size'), `${fmtBytes(meta.bytes)} (${meta.bytes.toLocaleString()} B)`),
    metaRow(t('m_created'), fmtDateTime(meta.created)),
    metaRow(t('m_modified'), fmtDateTime(meta.modified)),
    metaRow(t('m_sha256'), hashValue),
  ]));

  const exifKeys = meta.exif ? Object.keys(meta.exif) : [];
  if (exifKeys.length) {
    const grid = el('div', { class: 'exif-table' });
    for (const k of exifKeys) {
      grid.append(el('div', { class: 'exif-k' }, k), el('div', { class: 'exif-v' }, String(meta.exif[k])));
    }
    wrap.append(el('details', { class: 'exif-details' },
      el('summary', {}, `${t('sec_exif_all')} (${exifKeys.length})`),
      grid));
  }
  return wrap;
}

function renderInspector() {
  const box = $('#pane-inspector');
  const entry = selected ? findEntry(selected) : null;
  if (!entry) {
    box.replaceChildren(el('p', { class: 'empty insp-empty' }, t('noSelection')));
    return;
  }
  const { file, rel, lane } = entry;
  const stage = el('div', { class: `insp-stage${isVisual(file) ? '' : ' non-zoom'}` });
  if (isVisual(file)) {
    const img = el('img', { src: previewUrl(rel, 1200), alt: file.name, decoding: 'async' });
    img.addEventListener('error', () => {
      stage.classList.add('non-zoom');
      stage.replaceChildren(el('div', { class: 'insp-badge' }, t('previewUnavailable')));
    }, { once: true });
    stage.append(img);
    stage.addEventListener('click', () => openViewer(file, rel));
  } else if (VIDEO.has(file.ext)) {
    stage.append(el('video', { src: fileUrl(rel), controls: '', preload: 'metadata', playsinline: '' }));
  } else if (AUDIO.has(file.ext)) {
    stage.append(el('audio', { src: fileUrl(rel), controls: '', preload: 'metadata' }));
  } else {
    stage.append(el('div', { class: 'insp-badge' }, file.ext || file.kind));
  }

  const actions = el('div', { class: 'insp-actions' },
    el('a', { class: 'insp-btn primary grow', href: downloadUrl(rel), download: file.name },
      svgIcon(DL_PATH), `${t('downloadOriginal')} (${fmtBytes(file.bytes)})`),
    el('button', { class: 'insp-btn', type: 'button', onclick: () => openViewer(file, rel) },
      svgIcon(FULL_PATH), t('fullScreen')),
    el('a', { class: 'insp-btn', href: fileUrl(rel), target: '_blank', rel: 'noopener' },
      t('openOriginal')));

  const metaObj = selectedMeta && selectedMetaKey.startsWith(`${rel}|`) ? selectedMeta : null;
  box.replaceChildren(
    stage,
    el('div', { class: 'insp-head' },
      el('div', { class: 'insp-name' }, file.name),
      el('div', { class: 'insp-sub' }, `${lane ?? t('inbox')} · ${file.kind} · ${fmtBytes(file.bytes)}`)),
    actions,
    buildMetaNode(metaObj, rel, lane));
}

function renderViewerMeta() {
  const box = $('#viewer-meta');
  if (!viewerRel) return;
  const entry = findEntry(viewerRel);
  if (!entry) return;
  const metaObj = selectedMeta && selectedMetaKey.startsWith(`${entry.rel}|`) ? selectedMeta : null;
  box.replaceChildren(buildMetaNode(metaObj, entry.rel, entry.lane));
}

async function fetchMetaFor(entry) {
  const qSig = state?.quality?.[entry.file.name] ? JSON.stringify(state.quality[entry.file.name]) : '';
  const key = `${entry.rel}|${entry.file.bytes}|${entry.file.modified}|${qSig}`;
  if (key === selectedMetaKey) return;
  selectedMetaKey = key;
  selectedMeta = null;
  const id = ++metaFetchId;
  renderInspector();
  if ($('#viewer').open && viewerRel === entry.rel) renderViewerMeta();
  try {
    const res = await fetch(metaUrl(entry.rel), { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (id !== metaFetchId) return;
    selectedMeta = data;
    renderInspector();
    if ($('#viewer').open && viewerRel === entry.rel) renderViewerMeta();
  } catch { /* offline handled by refresh() */ }
}

function select(rel, switchTab = false) {
  const changed = selected !== rel;
  selected = rel;
  document.querySelectorAll('.card').forEach((c) => c.classList.toggle('sel', c.dataset.rel === rel));
  if (switchTab) setSideTab('inspector');
  const entry = findEntry(rel);
  if (entry) {
    if (changed) renderInspector();
    fetchMetaFor(entry);
  }
}

function updateViewerZoomUI(entry) {
  const fullBtn = $('#viewer-full');
  const stage = $('#viewer-body');
  const img = stage.querySelector('img');
  if (!entry || !isVisual(entry.file) || !img) {
    fullBtn.hidden = true;
    stage.classList.remove('zoomed');
    return;
  }
  fullBtn.hidden = false;
  fullBtn.textContent = viewerZoomed ? t('fitView') : t('actualSize');
  stage.classList.toggle('zoomed', viewerZoomed);
  img.src = viewerZoomed ? fileUrl(entry.rel) : previewUrl(entry.rel, 1800);
}

// The person can open anything the agent is working on: play a clip or a song,
// read a PDF or a Word file, inspect full metadata, download the original, or zoom 100%.
async function openViewer(file, rel) {
  viewerRel = rel;
  viewerZoomed = false;
  if (selected !== rel) select(rel, false);
  const entry = findEntry(rel) ?? { file, rel, lane: null };
  const list = allEntries();
  const idx = list.findIndex((e) => e.rel === rel);
  $('#viewer-prev').disabled = list.length <= 1;
  $('#viewer-next').disabled = list.length <= 1;
  $('#viewer-name').textContent = file.name;
  $('#viewer-sub').textContent = `${entry.lane ?? t('inbox')} · ${file.kind} · ${fmtBytes(file.bytes)}${idx >= 0 ? ` · ${idx + 1}/${list.length}` : ''}`;
  const dl = $('#viewer-download');
  dl.href = downloadUrl(rel);
  dl.setAttribute('download', file.name);
  dl.querySelector('span').textContent = `${t('downloadOriginal')} (${fmtBytes(file.bytes)})`;
  $('#viewer-open').href = fileUrl(rel);

  const box = $('#viewer-body');
  box.replaceChildren();
  if (isVisual(file)) {
    const img = el('img', { src: previewUrl(rel, 1800), alt: file.name, decoding: 'async' });
    img.addEventListener('error', () => {
      box.replaceChildren(el('p', { class: 'no-preview' }, t('previewUnavailable')));
      $('#viewer-full').hidden = true;
    }, { once: true });
    img.addEventListener('click', () => { viewerZoomed = !viewerZoomed; updateViewerZoomUI(entry); });
    box.append(img);
    updateViewerZoomUI(entry);
  } else if (VIDEO.has(file.ext)) {
    $('#viewer-full').hidden = true;
    box.append(el('video', { src: fileUrl(rel), controls: '', autoplay: '', playsinline: '' }));
  } else if (AUDIO.has(file.ext)) {
    $('#viewer-full').hidden = true;
    box.append(el('audio', { src: fileUrl(rel), controls: '', autoplay: '' }));
  } else if (file.ext === 'pdf') {
    $('#viewer-full').hidden = true;
    box.append(el('iframe', { src: fileUrl(rel), title: file.name }));
  } else if (READABLE.has(file.ext) || file.kind === 'code') {
    $('#viewer-full').hidden = true;
    const pre = el('pre', {}, '…');
    box.append(pre);
    const res = await fetch(`/api/read?path=${encodeURIComponent(rel)}`);
    const doc = await res.json().catch(() => ({}));
    pre.textContent = res.ok ? doc.text || t('noText') : `${t('failed')}: ${doc.error ?? res.status}`;
  } else {
    $('#viewer-full').hidden = true;
    box.append(el('p', { class: 'no-preview' }, t('noPreview')));
  }
  renderViewerMeta();
  if (!$('#viewer').open) $('#viewer').showModal();
  fetchMetaFor(entry);
}

function stepViewer(delta) {
  const list = allEntries();
  if (!list.length) return;
  const idx = list.findIndex((e) => e.rel === viewerRel);
  const next = list[(idx < 0 ? 0 : idx + delta + list.length) % list.length];
  openViewer(next.file, next.rel);
}

$('#viewer-prev').addEventListener('click', () => stepViewer(-1));
$('#viewer-next').addEventListener('click', () => stepViewer(1));
$('#viewer-full').addEventListener('click', () => {
  const entry = viewerRel ? findEntry(viewerRel) : null;
  if (!entry) return;
  viewerZoomed = !viewerZoomed;
  updateViewerZoomUI(entry);
});
$('#viewer-close').addEventListener('click', () => $('#viewer').close());
$('#viewer').addEventListener('close', () => {
  viewerRel = null;
  viewerZoomed = false;
  $('#viewer-body').replaceChildren();
  $('#viewer-meta').replaceChildren();
});

async function undo() {
  const res = await api('/api/undo', {});
  if (res) { toast(`${t('undone')}: ${res.undone[0].from}`); refresh(true); }
}
$('#undo').addEventListener('click', undo);

function jobItem(job) {
  const pct = Math.round(job.progress * 100);
  const bar = el('div', { class: 'bar-track', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, el('i', { style: `width:${pct}%` }));
  const what = job.status === 'done' ? `${t('job_done')} ${job.output ?? ''}` : job.status === 'failed' ? `${t('failed')}: ${job.error ?? ''}` : `${job.stage || t('job_running')} · ${pct}%`;
  return el('li', { class: `job job-${job.status}` }, el('div', { class: 'job-head' }, el('b', {}, t(`tool_${job.tool}`)), el('span', {}, job.label)), bar, el('small', {}, what));
}

function fillCards(list, files, prefix) {
  list.replaceChildren(...(files.length ? files.map((f) => card(f, prefix ? `${prefix}/${f.name}` : f.name)) : [el('li', { class: 'empty' }, t('empty'))]));
}

function laneColumn(name, index) {
  const list = el('ul', { class: 'cards' });
  const files = state.lanes[name] ?? [];
  fillCards(list, files, name);
  const col = el('section', { class: 'lane', 'data-lane': name },
    el('header', {}, el('h2', {}, index < 9 ? el('span', { class: 'lane-key' }, String(index + 1)) : null, name), el('span', { class: 'count' }, String(files.length))),
    list);
  dropTarget(col, name);
  return col;
}

function addLaneControl() {
  const btn = el('button', { class: 'add-lane', type: 'button' }, `+ ${t('newLane')}`);
  btn.addEventListener('click', () => {
    const input = el('input', { name: 'lane', placeholder: t('laneName'), maxlength: '40', required: '' });
    const form = el('form', { class: 'add-form' }, input,
      el('div', {}, el('button', { type: 'button', onclick: () => render(true) }, t('cancel')), el('button', { type: 'submit' }, t('create'))));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await api('/api/lane', { name: input.value });
      if (res) refresh(true);
    });
    btn.replaceWith(form);
    input.focus();
  });
  return btn;
}

function dropTarget(node, lane) {
  node.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('text/x-cullyard')) { e.preventDefault(); node.classList.add('over'); }
  });
  node.addEventListener('dragleave', () => node.classList.remove('over'));
  node.addEventListener('drop', (e) => {
    const rel = e.dataTransfer.getData('text/x-cullyard');
    node.classList.remove('over');
    if (!rel) return;
    e.preventDefault();
    e.stopPropagation();
    move(rel, lane);
  });
}

async function api(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { toast(`${t('failed')}: ${data.error ?? res.status}`); return null; }
  return data;
}

async function move(rel, lane) {
  const node = document.querySelector(`.card[data-rel="${CSS.escape(rel)}"]`);
  node?.classList.add('leave');
  const res = await api('/api/move', { file: rel, lane });
  if (res) {
    const nextRel = res.to ? String(res.to).replace(/\\/g, '/') : rel;
    if (selected === rel) selected = nextRel;
    if (viewerRel === rel) viewerRel = nextRel;
    refresh(true);
  } else {
    node?.classList.remove('leave');
  }
}

function feedItem(entry) {
  const time = el('time', { datetime: entry.ts }, fmtTime(entry.ts));
  if (entry.action === 'seal') {
    const link = el('a', { href: `https://explorer.solana.com/tx/${entry.signature}?cluster=devnet`, target: '_blank', rel: 'noopener' }, `${entry.signature.slice(0, 10)}…`);
    return el('li', {}, time, el('em', {}, t('action_seal')), ' ', link);
  }
  if (entry.action === 'move') return el('li', {}, time, `${t('action_move')} `, el('b', {}, entry.file), ` ${t('to')} `, el('em', {}, entry.lane), entry.reason ? el('q', {}, entry.reason) : null);
  if (entry.action === 'assess') return el('li', {}, time, `${t('action_assess')} `, el('b', {}, `${entry.count} ${t('photos')}`));
  if (entry.action === 'edit') {
    return el('li', { class: 'made' }, time, el('em', {}, t(`tool_${entry.tool}`)), ' ', el('b', {}, entry.file), ` → ${entry.output}`, el('code', { title: entry.sha256 }, `sha256 ${entry.sha256.slice(0, 12)}…`));
  }
  if (entry.action === 'undo') return el('li', {}, time, `${t('action_undo')} `, el('b', {}, entry.file), ` ${t('backTo')} `, el('em', {}, entry.to.includes('/') || entry.to.includes('\\') ? entry.to.split(/[\\/]/)[0] : t('inbox')));
  if (entry.action === 'rename') return el('li', {}, time, `${t('action_rename')} `, el('b', {}, entry.file), ` → `, el('b', {}, entry.to));
  return el('li', {}, time, `${t(`action_${entry.action}`)} `, el('b', {}, entry.file ?? ''));
}

function reconcileSelection() {
  const entries = allEntries();
  if (!entries.length) {
    selected = null;
    selectedMeta = null;
    selectedMetaKey = '';
    return;
  }
  if (selected && !entries.some((e) => e.rel === selected)) {
    const baseName = selected.split('/').pop();
    const moved = entries.find((e) => e.file.name === baseName);
    if (moved) {
      if (viewerRel === selected) viewerRel = moved.rel;
      selected = moved.rel;
    } else {
      selected = null;
    }
  }
  if (!selected) {
    const firstVisual = entries.find((e) => isVisual(e.file));
    selected = (firstVisual ?? entries[0]).rel;
  }
}

function render(force) {
  if (!state) return;
  $('#jobs').replaceChildren(...(state.jobs ?? []).filter((j) => j.status === 'running' || Date.now() - Date.parse(j.started) < 10 * 60_000).slice(0, 3).map(jobItem));
  $('#undo').disabled = !state.undo;
  $('#act-count').textContent = String(state.log.length);
  const sig = JSON.stringify([state.laneOrder, state.inbox, state.lanes, state.log[0], state.quality, lang]);
  if (!force && sig === lastSig) return;
  lastSig = sig;
  reconcileSelection();
  // Folder name only: the full path carries the Windows user name into every screenshot.
  $('#ws').textContent = state.workspace.split(/[\\/]/).filter(Boolean).pop() ?? state.workspace;
  $('#ws').title = state.workspace;
  $('#inbox-count').textContent = state.inbox.length;
  fillCards($('#inbox'), state.inbox, '');
  $('#lanes').replaceChildren(...state.laneOrder.map(laneColumn), addLaneControl());
  $('#feed').replaceChildren(...(state.log.length ? state.log.map(feedItem) : [el('li', {}, t('noActivity'))]));
  renderInspector();
  if (selected) {
    const entry = findEntry(selected);
    if (entry) fetchMetaFor(entry);
  }
  if ($('#viewer').open && viewerRel) {
    const entry = findEntry(viewerRel);
    if (entry) {
      $('#viewer-download').href = downloadUrl(entry.rel);
      $('#viewer-download').setAttribute('download', entry.file.name);
      $('#viewer-open').href = fileUrl(entry.rel);
      renderViewerMeta();
    }
  }
}

async function refresh(force = false) {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    state = await res.json();
    $('#status').classList.remove('off');
    $('#status span').textContent = t('live');
    render(force);
  } catch {
    $('#status').classList.add('off');
    $('#status span').textContent = t('offline');
  }
}

async function upload(files) {
  for (const file of files) {
    const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
    toast(res.ok ? `${t('uploaded')}: ${file.name}` : `${t('failed')}: ${file.name}`);
  }
  refresh(true);
}

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-t]').forEach((n) => { n.textContent = t(n.dataset.t); });
  document.querySelectorAll('.lang button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  render(true);
  if ($('#viewer').open && viewerRel) {
    const entry = findEntry(viewerRel);
    if (entry) {
      $('#viewer-download').querySelector('span').textContent = `${t('downloadOriginal')} (${fmtBytes(entry.file.bytes)})`;
      updateViewerZoomUI(entry);
      renderViewerMeta();
    }
  }
}

document.querySelectorAll('.lang button').forEach((b) => b.addEventListener('click', () => { lang = b.dataset.lang; setLang(lang); applyLang(); }));

// Files dragged in from Explorer can land anywhere on the page.
let depth = 0;
const isOsDrag = (e) => [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', (e) => { if (isOsDrag(e)) { depth++; $('#veil').hidden = false; } });
window.addEventListener('dragleave', (e) => { if (isOsDrag(e) && --depth <= 0) { depth = 0; $('#veil').hidden = true; } });
window.addEventListener('dragover', (e) => { if (isOsDrag(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!isOsDrag(e)) return;
  e.preventDefault();
  depth = 0;
  $('#veil').hidden = true;
  upload(e.dataTransfer.files);
});
$('#picker').addEventListener('change', (e) => upload(e.target.files));

window.addEventListener('keydown', (e) => {
  if ($('#viewer').open) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepViewer(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); stepViewer(1); return; }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.target.closest('input')) { e.preventDefault(); undo(); return; }
  if (!selected || e.target.closest('input') || !/^[1-9]$/.test(e.key) || !state) return;
  const lane = state.laneOrder[Number(e.key) - 1];
  if (lane) move(selected, lane);
});

applyLang();
refresh(true);
setInterval(refresh, 1500);
