document.documentElement.classList.add('js');

const ID = {
  'nav.how': 'Cara kerja', 'nav.run': 'Uji nyata', 'nav.tools': 'Tool', 'nav.proof': 'Bukti', 'nav.install': 'Pasang',
  'hero.eyebrow': 'Server MCP dan desk untuk Windows',
  'hero.title': 'Bilang ke agent cara memilah dan mengedit. Lihat foldernya bergerak.',
  'hero.lede': 'Taruh satu sesi foto, satu album, atau setumpuk kontrak di desk. Claude Code atau Antigravity membaca tiap file lewat MCP, memasukkannya ke Picks, Maybe, Rejects atau lane buatan Anda, mengedit foto, video, audio dan PDF, merender film sorotan di timeline, serta menyediakan pratinjau foto, unduh file asli, inspektor metadata EXIF lengkap, dan undo langsung. Tidak ada yang keluar dari disk Anda.',
  'hero.cta': 'Pasang dengan satu baris', 'hero.watch': 'Tonton uji nyata',
  'facts.kinds': 'Jenis file', 'facts.tools': 'Tool MCP', 'facts.tests': 'Tes lulus',
  'strip.a': 'Jalan di Claude Code, Antigravity, dan klien MCP lain', 'strip.b': 'Foto · RAW · video · musik · PDF · dokumen · timeline', 'strip.c': 'Edit menulis salinan ber-hash. Undo dan pratinjau langsung tersedia.',
  'how.title': 'Tiga langkah, tanpa wizard impor',
  'how.1t': 'Arahkan ke satu folder', 'how.1p': 'Tambahkan Cullyard ke agent dengan satu perintah dan beri workspace, misalnya D:\\Shoots\\Bali. Desk terbuka di komputer Anda pada 127.0.0.1:4870.',
  'how.2t': 'Taruh file, lalu bilang maunya apa', 'how.2p': 'Seret file dari Explorer ke desk. Lalu minta agent: "simpan foto pelabuhan yang tajam, baca PDF, normalisasi Night Ferry ke -14 LUFS, dan render film sorotan."',
  'how.3t': 'Awasi kerjanya, lalu koreksi', 'how.3p': 'Kartu bergerak langsung dan job render menampilkan progres. Tekan Enter untuk pratinjau media atau teks, seret atau tekan 1 sampai 9 untuk koreksi, atau Ctrl+Z untuk undo.',
  'run.title': 'Uji nyata, direkam apa adanya',
  'run.p': 'Skrip menjalankan server MCP 0.3.0 asli lewat stdio pada 14 file contoh: memindai metadata, mengukur dan melihat 7 foto, membaca dan memberi watermark PDF, mengelompokkan dan mengganti nama lagu dari tag, menganalisis dan menormalisasi audio, mengecek frame video, mengedit foto terbaik, merender film sorotan dengan musik ducking, mengecek hasil render, mencoba undo, lalu menyegel log di devnet.',
  'run.c1': '13 file dipilah ke 5 lane beserta alasannya; notes.md dipindah lalu di-undo',
  'run.c5': '7 foto diukur: 1 blur, 1 gelap, 1 duplikat burst tertangkap',
  'run.c2': 'PDF dibaca dan diberi watermark DRAFT; lagu diganti nama dari tag dan dinormalisasi ke -14 LUFS',
  'run.c3': 'Film sorotan dirender di timeline dan diperiksa dengan video_frames',
  'run.c4': 'Memo devnet cocok dengan hash log yang mencakup pemindahan dan hasil edit',
  'run.cap': 'Walkthrough, 1440 × 860, direkam dari Chrome headless.',
  'shots.a': 'Sebelum: semua 14 file contoh masuk ke Inbox.', 'shots.b': 'Sesudah: 5 lane terisi, hasil edit ber-hash, log tersegel.', 'shots.c': 'Desk tersedia dalam bahasa Inggris dan Indonesia.',
  'look.title': 'Agent melihat media Anda, lalu mengukurnya',
  'look.p': 'Nama file tidak bisa membedakan foto tajam dari yang blur, intro hitam dari rekaman bagus, atau bagian hening dari master bersih. Cullyard mengirim contact sheet, grid frame video, waveform audio dan teks dokumen langsung lewat MCP, lengkap dengan angka kualitasnya.',
  'look.c1': 'Subjek tajam dengan latar blur tetap dihitung tajam',
  'look.c2': 'Foto gelap ditandai gelap, bukan blur; cahaya berbeda tidak dianggap duplikat',
  'look.c3': 'video_frames menangkap intro hitam dan memeriksa hasil render',
  'look.c4': 'analyze_audio mengukur LUFS, true peak dan bagian hening',
  'look.cap': 'Contact sheet yang diterima agent di uji nyata, tanpa diedit.',
  'tools.title': 'Semua 30 tool MCP',
  'tools.p': 'Setiap tool mengembalikan JSON biasa (plus blok gambar asli untuk tool visual) dan gagal dengan pesan jelas. Path di luar workspace ditolak, pemindahan tidak menimpa, dan edit selalu menulis file baru ber-hash.',
  'tools.does': 'fungsinya',
  'tg.read': 'Baca (4)', 'tg.look': 'Lihat dan dengar (5)', 'tg.sort': 'Pilah (7)', 'tg.edit': 'Edit (11)', 'tg.prove': 'Bukti (3)',
  't.scan': 'Daftar semua file dengan jenis, ukuran, EXIF, tag audio, spek video, atau info PDF.',
  't.describe': 'Metadata lengkap untuk satu file.',
  't.readdoc': 'Mengambil teks biasa dari PDF, Word (.docx), dan file teks atau kode.',
  't.kinds': 'Jenis file yang dikenali Cullyard.',
  't.assess': 'Mengukur fokus, eksposur, dan burst untuk setiap foto, lalu memeringkatnya.',
  't.sheet': 'Grid bernomor berisi sampai 16 foto, dikirim sebagai gambar yang bisa dilihat agent.',
  't.preview': 'Satu foto sebagai gambar, sampai 1024 px, beserta hasil ukurnya.',
  't.vframes': 'Sampai 16 frame berstempel waktu dari video dalam satu gambar grid.',
  't.aaudio': 'Mengukur loudness EBU R128, true peak, bagian hening, dan mengembalikan waveform.',
  't.lanes': 'Lane yang ada dan file mana di lane mana.',
  't.create': 'Menambah folder lane seperti "Hero shots" atau "Client docs".',
  't.move': 'Memindahkan file ke folder lane dengan alasan yang tampil di desk. Tidak menimpa.',
  't.group': 'Mengelompokkan file berdasarkan jenis, tanggal, artis, album, genre, kamera, resolusi, durasi, atau ukuran.',
  't.movemany': 'Memindahkan sampai 500 file sekaligus, membuat lane yang belum ada bila diminta.',
  't.rename': 'Mengganti nama file dari token metadata seperti {artist} - {title} atau {date}_{n}.',
  't.undo': 'Mengembalikan pemindahan atau ganti nama terakhir, terbaru lebih dulu (sampai 500 langkah).',
  't.resize': 'Menulis salinan WebP, JPG, PNG, atau AVIF dengan ukuran baru.',
  't.editimg': 'Crop, putar, balik, ubah ukuran, tone, warmth, auto-level, tajamkan, blur, dan watermark massal.',
  't.trim': 'Memotong rentang waktu video atau audio tanpa encode ulang.',
  't.editvid': 'Potong presisi, kecepatan, reframe rasio (9:16, 1:1), putar, skala, fade, dan caption.',
  't.editaud': 'Normalisasi loudness (LUFS), gain, fade, dan potong; video tidak di-encode ulang.',
  't.convert': 'Mengonversi ke MP4, MOV, WebM, GIF, MP3, WAV, FLAC, atau M4A.',
  't.frame': 'Menyimpan satu frame video sebagai JPG atau PNG.',
  't.timeline': 'Menggabungkan klip, foto, dan kartu judul dengan transisi dan musik ducking menjadi satu MP4.',
  't.mergepdf': 'Menggabungkan dua atau lebih PDF menjadi satu file.',
  't.editpdf': 'Memilih halaman, memutar, menambah nomor halaman, dan watermark diagonal.',
  't.img2pdf': 'Menggabungkan foto atau scan menjadi satu PDF (A4 atau pas ukuran gambar).',
  't.digest': 'SHA-256 dari log pemilahan dan edit, dihitung lokal.',
  't.seal': 'Menulis hash itu ke memo Solana devnet.',
  't.verify': 'Menghitung ulang hash dan mencocokkannya dengan chain.',
  'proof.title': 'Bukti bahwa proses terjadi, dan apa hasilnya',
  'proof.p': 'Setiap pemindahan, ganti nama, undo, pengukuran foto, dan hash hasil edit ditambahkan ke log JSONL lokal. Segel menulis SHA-256 log itu ke memo di Solana devnet, jadi siapa pun yang memegang log bisa memverifikasi log tidak diubah belakangan. File dan nama file Anda tidak pernah masuk chain, hanya hash-nya.',
  'proof.sig': 'Signature', 'proof.memo': 'Memo', 'proof.check': 'Cek lokal', 'proof.net': 'Jaringan',
  'install.title': 'Pasang dan jalankan lokal', 'install.p': 'Butuh Node.js 20 atau lebih baru. Unduh installer Windows (0.3.3) di bawah untuk memasang Cullyard di folder pengguna (tanpa admin), memasang dependensi, menghubungkan MCP Antigravity, dan membuka desk lokal dengan pratinjau foto, unduh asli, serta inspektor EXIF lengkap di http://127.0.0.1:4870.',
  'install.dl': 'Unduh Cullyard.cmd', 'install.win': 'Installer Windows', 'install.other': 'Localhost Manual', 'install.copy': 'Salin',
  'desk.checking': 'Memeriksa desk lokal di http://127.0.0.1:4870…', 'desk.open': 'Buka desk', 'desk.recheck': 'Cek ulang',
  'desk.offline': 'Desk lokal belum berjalan di 127.0.0.1:4870 — unduh Cullyard.cmd untuk memasang dan menjalankan.',
  'install.seal': 'Cullyard.cmd menambahkan perintah cullyard dan cullyard-desk ke PATH dan menghubungkan Antigravity otomatis bila agy terpasang. Atur CULLYARD_PORT untuk ganti port 4870, atau CULLYARD_KEYPAIR untuk segel devnet.',
  'kit.title': 'Media kit', 'kit.p': 'Seluruh aset di bawah — film produk, walkthrough, contact sheet, pitch deck, transkrip, dan bukti devnet — dibuat dari rilis 0.3.0.',
  'kit.vcap': 'Film produk, 54 detik, 1920 × 1080, tanpa suara.',
  'kit.report': 'Laporan build', 'kit.reportd': 'Apa yang dibuat, cara mengeceknya, screenshot, dan batasannya.',
  'kit.deck': 'Pitch deck (PDF)', 'kit.deckd': 'Delapan slide: masalah, produk, 30 tool, segel, langkah berikutnya.',
  'kit.log': 'Transkrip agent', 'kit.logd': 'Setiap panggilan MCP dan balasannya dari uji nyata 0.3.0.',
  'kit.proof': 'proof.json', 'kit.proofd': 'Signature, memo, signer, dan hash lokal yang cocok.',
  'lim.title': 'Yang belum bisa dilakukan',
  'lim.1': 'Ambang default foto dikalibrasi pada foto kamera asli Wikimedia Commons beserta varian cacatnya; sesi low-key atau high-key bisa mengirim parameter thresholds sendiri.',
  'lim.4': 'Diujikan secara buta di Antigravity: contact_sheet menampilkan gambar inline langsung, sedangkan preview_image di-offload ke path resource. Semua tool visual juga menyimpan fallback JPEG previewPath.',
  'lim.2': 'Renderer timeline masih satu trek dengan transisi dan musik ducking — belum ada komposit multi-trek, kurva keyframe, atau LUT warna.',
  'lim.3': 'Segel memakai devnet. Opsi mainnet menunggu sampai ada yang memintanya dengan alur kerja nyata.',
  'foot.report': 'Laporan build',
};

const EN = {};
const nodes = document.querySelectorAll('[data-i18n]');
nodes.forEach((n) => { EN[n.dataset.i18n] = n.textContent; });

function setLang(lang) {
  const dict = lang === 'id' ? ID : EN;
  nodes.forEach((n) => { const v = dict[n.dataset.i18n]; if (v) n.textContent = v; });
  document.documentElement.lang = lang;
  document.querySelectorAll('.lang button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  try { localStorage.setItem('cullyard-lang', lang); } catch { /* storage blocked */ }
  heroScript = lang === 'id' ? PROMPTS.id : PROMPTS.en;
}
document.querySelectorAll('.lang button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));

// Hero: a small loop that types an instruction and files chips into lanes.
const PROMPTS = {
  en: ['keep the sharp harbor shots, park blue hour in Maybe', 'normalize Night Ferry to -14 LUFS and watermark the contract', 'render a highlight film from Picks with ducked music'],
  id: ['simpan foto pelabuhan yang tajam, blue hour ke Maybe', 'normalisasi Night Ferry ke -14 LUFS dan beri watermark kontrak', 'render film sorotan dari Picks dengan musik ducking'],
};
let heroScript = PROMPTS.en;
const FILES = [
  ['IMG_2041.jpg', '#c9773a', 0], ['IMG_2045.jpg', '#8ab6d6', 1], ['IMG_2043.jpg', '#3a3f47', 2], ['drone-pass.mp4', '#6b8f71', 0],
  ['IMG_2044.jpg', '#d9a441', 0], ['night-ferry.mp3', '#9a7fd1', 1], ['IMG_2046.jpg', '#b9b2a6', 2], ['contract.pdf', '#e06c5a', 1],
];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const pile = document.getElementById('pile');
const lanes = [...document.querySelectorAll('.lane-demo')];
const typed = document.getElementById('typed');
const ticker = document.getElementById('ticker');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chip([name, color]) {
  const c = document.createElement('div');
  c.className = 'chip';
  const sw = document.createElement('i');
  sw.style.background = color;
  c.append(sw, name);
  return c;
}

async function typeLine(text) {
  typed.textContent = '';
  for (const ch of text) { typed.textContent += ch; await sleep(reduce ? 0 : 26); }
}

async function heroLoop() {
  let round = 0;
  for (;;) {
    pile.replaceChildren(...FILES.map((f) => chip(f)));
    lanes.forEach((l) => l.querySelector('.slot').replaceChildren());
    await typeLine(heroScript[round % heroScript.length]);
    await sleep(500);
    for (let i = 0; i < FILES.length; i++) {
      const f = FILES[i];
      const lane = lanes[f[2]];
      pile.firstElementChild?.remove();
      const c = chip(f);
      c.classList.add('fly');
      lane.querySelector('.slot').append(c);
      lane.classList.add('hot');
      ticker.innerHTML = `move_to_lane <b>${f[0]}</b> → ${lane.querySelector('h4').textContent.slice(2)}`;
      await sleep(reduce ? 200 : 620);
      lane.classList.remove('hot');
    }
    ticker.innerHTML = 'seal_run → <b>devnet memo confirmed</b>';
    await sleep(2600);
    round++;
  }
}
if (pile) heroLoop();

// Scroll reveal
const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll('.reveal').forEach((n) => io.observe(n));

// Nav border on scroll
const nav = document.querySelector('.nav');
addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 8), { passive: true });

// Tabs with arrow-key support
const tabs = [...document.querySelectorAll('[role="tab"]')];
function pick(tab) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  });
  tab.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => pick(t));
  t.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') pick(tabs[(i + 1) % tabs.length]);
    if (e.key === 'ArrowLeft') pick(tabs[(i - 1 + tabs.length) % tabs.length]);
  });
});

// Copy buttons
document.querySelectorAll('.copy').forEach((b) => b.addEventListener('click', async () => {
  const code = b.parentElement.querySelector('code').textContent;
  try {
    await navigator.clipboard.writeText(code);
    const label = b.textContent;
    b.textContent = '✓';
    b.classList.add('done');
    setTimeout(() => { b.textContent = label; b.classList.remove('done'); }, 1600);
  } catch { /* clipboard blocked; the text is still selectable */ }
}));

// Devnet proof from the recorded run
fetch('/proof.json').then((r) => (r.ok ? r.json() : null)).then((p) => {
  if (!p) return;
  const sig = document.getElementById('sig');
  sig.textContent = p.signature;
  sig.href = p.explorer;
  document.getElementById('memo').textContent = p.memo;
  document.getElementById('match').textContent = p.match ? 'match' : 'mismatch';
}).catch(() => {});

// Localhost daemon probe (/api/health CORS is scoped strictly to loopback and vercel.app)
let currentLang = 'en';
const deskBar = document.getElementById('desk-bar');
const deskText = document.getElementById('desk-status-text');
const deskOpen = document.getElementById('desk-open');
const deskRecheck = document.getElementById('desk-recheck');

async function checkLocalDesk() {
  if (!deskBar || !deskText) return;
  deskText.textContent = currentLang === 'id' ? ID['desk.checking'] : EN['desk.checking'];
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    const res = await fetch('http://127.0.0.1:4870/api/health', { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) throw new Error('bad status');
    const h = await res.json();
    if (!h.ok) throw new Error('not ok');
    deskBar.classList.add('on');
    deskOpen.hidden = false;
    deskText.textContent = currentLang === 'id'
      ? `Desk lokal aktif di http://127.0.0.1:4870 (${h.workspaceName}, ${h.tools} tool, ${h.inboxCount} di inbox)`
      : `Local desk live on http://127.0.0.1:4870 (${h.workspaceName}, ${h.tools} tools, ${h.inboxCount} in inbox)`;
  } catch {
    deskBar.classList.remove('on');
    deskOpen.hidden = true;
    deskText.textContent = currentLang === 'id' ? ID['desk.offline'] : 'Local desk not running yet on 127.0.0.1:4870 — download Cullyard.cmd to install and launch.';
  }
}
if (deskRecheck) deskRecheck.addEventListener('click', checkLocalDesk);

// Auto-select language from browser preferences when no manual choice is stored.
let saved = null;
try { saved = localStorage.getItem('cullyard-lang'); } catch { /* storage blocked */ }
if (!saved) {
  const nav = (navigator.languages?.[0] || navigator.language || 'en').toLowerCase();
  saved = nav.startsWith('id') ? 'id' : 'en';
}
currentLang = saved;
if (saved === 'id') setLang('id');
document.querySelectorAll('.lang button').forEach((b) => b.addEventListener('click', () => { currentLang = b.dataset.lang; checkLocalDesk(); }));
checkLocalDesk();
