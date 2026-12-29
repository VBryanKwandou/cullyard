// Shared strings for the desk. English is the default; the choice is remembered per browser.
export const STRINGS = {
  en: {
    inbox: 'Inbox', drop: 'Drop files here, or anywhere on the desk', dropHint: 'Photos, video, music, documents, PDFs. Anything.',
    activity: 'Agent activity', empty: 'Nothing here yet', newLane: 'New lane', laneName: 'Lane name',
    live: 'Live', offline: 'Desk offline', files: 'files', keys: 'Select a card, then press 1–9 to send it to a lane',
    action_move: 'moved', action_drop: 'dropped', action_seal: 'sealed the log on devnet', to: 'to',
    noActivity: 'When your agent sorts something, it shows up here.', create: 'Create', cancel: 'Cancel',
    uploaded: 'Added', failed: 'Failed',
    action_assess: 'measured', photos: 'photos', rank: 'rank',
    flag_soft: 'soft', flag_dark: 'dark', flag_bright: 'bright', flag_duplicate: 'duplicate', flag_best: 'best of burst',
    undo: 'Undo', undone: 'Put back', keyOpen: 'open', keyUndo: 'undo', close: 'Close',
    noText: 'No text in this file.', noPreview: 'No preview for this kind of file. The agent can still read its details.',
    action_undo: 'put back', backTo: 'to', action_rename: 'renamed',
    job_running: 'working', job_done: 'made',
    tool_resize_image: 'resized', tool_edit_image: 'edited photo', tool_trim_media: 'trimmed', tool_edit_video: 'edited video',
    tool_edit_audio: 'fixed audio', tool_convert_media: 'converted', tool_export_frame: 'saved a frame of', tool_render_timeline: 'rendered a film from',
    tool_merge_pdfs: 'merged', tool_edit_pdf: 'edited PDF', tool_images_to_pdf: 'made a PDF from',
  },
  id: {
    inbox: 'Kotak masuk', drop: 'Taruh file di sini, atau di mana saja di desk', dropHint: 'Foto, video, musik, dokumen, PDF. Apa saja.',
    activity: 'Aktivitas agent', empty: 'Belum ada isi', newLane: 'Lane baru', laneName: 'Nama lane',
    live: 'Aktif', offline: 'Desk terputus', files: 'file', keys: 'Pilih kartu, lalu tekan 1–9 untuk mengirimnya ke lane',
    action_move: 'memindahkan', action_drop: 'menambahkan', action_seal: 'menyegel log di devnet', to: 'ke',
    noActivity: 'Saat agent memilah sesuatu, catatannya muncul di sini.', create: 'Buat', cancel: 'Batal',
    uploaded: 'Ditambahkan', failed: 'Gagal',
    action_assess: 'mengukur', photos: 'foto', rank: 'peringkat',
    flag_soft: 'kurang tajam', flag_dark: 'gelap', flag_bright: 'terlalu terang', flag_duplicate: 'duplikat', flag_best: 'terbaik di burst',
    undo: 'Urungkan', undone: 'Dikembalikan', keyOpen: 'buka', keyUndo: 'urungkan', close: 'Tutup',
    noText: 'File ini tidak berisi teks.', noPreview: 'Jenis file ini belum bisa dipratinjau. Agent tetap bisa membaca detailnya.',
    action_undo: 'mengembalikan', backTo: 'ke', action_rename: 'mengganti nama',
    job_running: 'sedang dikerjakan', job_done: 'menghasilkan',
    tool_resize_image: 'mengubah ukuran', tool_edit_image: 'mengedit foto', tool_trim_media: 'memotong', tool_edit_video: 'mengedit video',
    tool_edit_audio: 'memperbaiki audio', tool_convert_media: 'mengonversi', tool_export_frame: 'menyimpan frame dari', tool_render_timeline: 'merender film dari',
    tool_merge_pdfs: 'menggabungkan', tool_edit_pdf: 'mengedit PDF', tool_images_to_pdf: 'membuat PDF dari',
  },
};

export function getLang() {
  try { return localStorage.getItem('cullyard-lang') === 'id' ? 'id' : 'en'; } catch { return 'en'; }
}

export function setLang(lang) {
  try { localStorage.setItem('cullyard-lang', lang); } catch { /* private window */ }
}
