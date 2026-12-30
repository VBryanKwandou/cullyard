# Cullyard

Tell your agent how to sort and edit. Watch the folders move.

Cullyard is a local MCP server with a desk in the browser. Claude Code, Antigravity or any other MCP client reads every file in a folder (including EXIF, music tags, video specs, and PDF or Word text), sorts files into lanes (`Picks`, `Maybe`, `Rejects`, or lanes you name), edits photos, video, audio and PDFs as new copies, and renders multi-clip highlight films on a timeline. The desk at `http://127.0.0.1:4870` updates live with job progress, undo, and a built-in previewer for images, video, audio, PDFs and text. When a run finishes, the agent can write a SHA-256 of the log — covering every move, rename, undo, and edit output — into a Solana devnet memo.

![Desk after a sort, with the activity feed showing the devnet seal](web/img/04-desk-sealed.jpg)

## What it handles

| Kind | Examples | What the agent sees |
| --- | --- | --- |
| image | jpg, png, webp, heic, avif, gif, tiff | width, height, format, EXIF date, camera, lens, ISO, aperture, shutter, focal length, GPS flag |
| raw | cr2, cr3, nef, arw, dng, raf | width, height and EXIF when the decoder can read it |
| video | mp4, mov, mkv, webm, avi, mts | duration, codec, frame size, fps, audio presence, sampled frame grid |
| audio | mp3, flac, wav, m4a, ogg, opus | duration, title, artist, album, genre, year, track, BPM, bitrate, LUFS loudness, silences, waveform |
| pdf | pdf | page count, title, author, extracted text per page |
| document | docx, xlsx, csv, pptx, md, txt, json, html, xml | kind, size, and extracted text for `.docx` and text-like files |
| archive, design, code, other | zip, psd, blend, py, anything else | kind, size (plus text preview for code) |

Unknown extensions are still listed as `other`. The desk never refuses a file because of its extension.

## Quick Install (Windows One-Click)

Download [Cullyard.cmd](https://cullyard.vercel.app/Cullyard.cmd) and double-click it, or run in Command Prompt:

```cmd
curl -fsSL https://cullyard.vercel.app/Cullyard.cmd -o "%USERPROFILE%\Cullyard.cmd" && "%USERPROFILE%\Cullyard.cmd"
```

PowerShell:

```powershell
irm https://cullyard.vercel.app/install.ps1 | iex
```

The installer requires no administrator rights. It:

1. Checks for Node.js 20 or newer (installs LTS via `winget` when missing).
2. Downloads `cullyard-app.zip` into `%USERPROFILE%\Cullyard\app` and runs `npm install --omit=dev`.
3. Creates `%USERPROFILE%\Cullyard\workspace`, writes `cullyard.cmd` and `cullyard-desk.cmd` into `%LOCALAPPDATA%\cullyard`, and adds that folder to your User `PATH`.
4. Wires Antigravity MCP automatically (`agy mcp add cullyard ...`) when the `agy` CLI is available.
5. Launches the localhost desk on `http://127.0.0.1:4870` and opens it in your browser.

Flags supported by `Cullyard.cmd`: `--no-launch`, `--workspace "<path>"`, `--port <number>`, `--base-url <url>`.

CLI flags supported by `bin/cullyard.js`:

| Flag | What it does |
| --- | --- |
| `--desk-only` | Runs only the browser desk server on `127.0.0.1:<port>` (no stdio MCP loop) |
| `--open` | Opens `http://127.0.0.1:<port>` in your default browser |
| `--port <n>` | Overrides `CULLYARD_PORT` (default `4870`) |
| `--no-desk` | Runs MCP over stdio without starting the desk |

Localhost desk endpoints: `/api/health` (with loopback and `*.vercel.app` CORS so the landing page detects a live desk), `/api/thumb?path=<rel>&size=<64..480>` (cached JPEG thumbnails for fast browsing of 20-30 MB camera files, default `160`), `/api/preview?path=<rel>&size=<256..2048>` (cached EXIF-oriented JPEG previews, default `1600`), `/api/meta?path=<rel>` (complete file, image/EXIF/ICC/GPS, video/audio/PDF, SHA-256, quality and sharpness metadata), `/api/state`, `/api/file` (byte-range streaming, `HEAD`, and `?download=1` full original attachment download), `/api/read`, `/api/move`, `/api/lane`, `/api/upload`, and `/api/undo`. Non-loopback `Host` headers are rejected with `403`.

## Manual Install (MCP Clients)

You need Node.js 20 or newer. FFmpeg and FFprobe ship inside the package, so video and audio inspection, editing and timeline rendering work on a clean Windows machine.

Claude Code:

```bash
claude mcp add cullyard -- npx -y github:VBryanKwandou/cullyard "D:\Shoots\Bali"
```

Antigravity (`~/.gemini/config/mcp_config.json`, or `agy mcp add cullyard cmd.exe /d /c npx -y github:VBryanKwandou/cullyard "D:\Shoots\Bali"`), Cursor, Claude Desktop or any client that reads an `mcpServers` block:

```json
{
  "mcpServers": {
    "cullyard": {
      "command": "cmd.exe",
      "args": ["/d", "/c", "npx", "-y", "github:VBryanKwandou/cullyard", "D:\\Shoots\\Bali"]
    }
  }
}
```

Replace the folder with your own. The desk opens on `127.0.0.1:4870` (set `CULLYARD_PORT` to change it). Pass `--no-desk` if you only want the MCP tools.

To seal runs on devnet, set `CULLYARD_KEYPAIR` to the path of a devnet keypair JSON file. Without it, sorting and editing work the same and `seal_run` returns a clear error.

## Tools (30)

### Read (4)

| Tool | What it does |
| --- | --- |
| `scan_workspace` | Lists every file in the inbox with kind, size and metadata (EXIF, music tags, video specs, PDF info) |
| `describe_file` | Full metadata for one file |
| `read_document` | Extracts plain text from PDFs, Word (`.docx`) and text/code files so the agent can sort by content |
| `list_kinds` | Lists the file kinds Cullyard recognises |

### Look and hear (5)

| Tool | What it does |
| --- | --- |
| `assess_photos` | Measures subject sharpness (median-denoised top-2 tile peak on a normalised copy), exposure, clipping and bursts relative to well-exposed frames; accepts optional `thresholds` overrides |
| `contact_sheet` | Returns up to 16 photos as one numbered JPEG grid image with legend, paging and `previewPath` |
| `preview_image` | Returns one photo as an image (up to 1024 px) plus its measured quality and `previewPath` |
| `video_frames` | Samples up to 16 frames across a video range as a numbered grid with timestamps and `previewPath` |
| `analyze_audio` | Measures EBU R128 loudness (LUFS), true peak, loudness range, silent stretches, and returns a waveform image with `previewPath` |

### Sort (7)

| Tool | What it does |
| --- | --- |
| `list_lanes` | Current lanes and file assignments |
| `create_lane` | Adds a lane folder such as "Hero shots" or "Client docs" (rejects invalid and Windows reserved names) |
| `move_to_lane` | Moves one file into a lane folder with an optional reason shown on the desk; never overwrites |
| `group_files` | Groups files by kind, extension, date, artist, album, genre, camera, orientation, resolution, length or size |
| `move_many` | Batch-moves up to 500 files, creating missing lanes on request; one failure does not stop the rest |
| `rename_files` | Renames files in place from a pattern (`{name}`, `{n}`, `{date}`, `{time}`, `{year}`, `{month}`, `{artist}`, `{title}`, `{album}`, `{track}`, `{camera}`, `{kind}`) |
| `undo` | Reverts the last moves or renames, newest first (up to 500 steps on the undo stack) |

### Edit (11)

| Tool | What it does |
| --- | --- |
| `resize_image` | Writes a resized WebP, JPG, PNG or AVIF copy |
| `edit_image` | Batch-adjusts photos into `<name>-edit` copies: attention crop, rotate, flip, resize, brightness, contrast, saturation, hue, warmth, auto level, greyscale, sharpen, blur, text watermark, format |
| `trim_media` | Lossless stream-copy trim of video or audio (fast; cuts on the nearest keyframe) |
| `edit_video` | Frame-exact re-encode to `<name>-edit.mp4`: trim, speed (0.25-4x with pitch preserved), aspect reframe, rotate, downscale, mute/volume, fade in/out, burned caption |
| `edit_audio` | Loudness normalisation (EBU R128 target LUFS), gain, fades and trim; copies video streams untouched when run on a video |
| `convert_media` | Converts to MP4, MOV, WebM, looping GIF, MP3, WAV, FLAC or M4A (including extracting audio from video) |
| `export_frame` | Saves one video frame as JPG or PNG for thumbnails and covers |
| `render_timeline` | Joins clips (with in/out points), photos (slow push-in on blurred background fill) and title cards with transitions and a ducked music bed into one MP4; saves the recipe in `.cullyard/projects/` and reports live progress |
| `merge_pdfs` | Merges two or more PDFs into one |
| `edit_pdf` | Keeps a page range, rotates pages, adds page numbers and a diagonal watermark into `<name>-edit.pdf` |
| `images_to_pdf` | Combines photos or scans into one PDF (A4 with margin or fit-to-image) |

### Prove (3)

| Tool | What it does |
| --- | --- |
| `log_digest` | Computes the SHA-256 and entry count of `.cullyard/log.jsonl` locally |
| `seal_run` | Writes that hash into a Solana devnet Memo transaction |
| `verify_seal` | Recomputes the hash at seal time and compares it with the memo on Solana devnet |

Rules the server enforces: paths outside the workspace are refused, moves and renames never overwrite, edits always write a new file with its SHA-256 logged, and originals are never touched.

## How the agent sees and hears media

Metadata alone cannot tell a sharp frame from a blurred one, spot a black video intro, or catch dead air at the start of a song.

- **Photos.** `contact_sheet` and `preview_image` return real MCP image blocks (and also save a JPEG fallback under `.cullyard/previews/` returned as `previewPath`). `assess_photos` runs a `3x3` median denoise before contrast stretching so high-ISO sensor grain on blurred frames does not inflate focus scores, takes the top-2 tile average on a 4x4 grid (so sharp subjects on blurred backgrounds read sharp while single-corner spikes do not dominate), computes the focus median from well-exposed frames only, and matches bursts by both 64-bit dHash and a 3x3 colour print. Pass optional `thresholds` for low-key, high-key or heavy-grain shoots. Results live in `.cullyard/quality.json` and show on every card in the desk.
- **Video.** `video_frames` samples evenly spaced frames with timestamps into a single grid image so the agent spots black intros, shaky takes and trim points before editing or rendering, and checks the final cut afterwards.
- **Audio.** `analyze_audio` runs EBU R128 loudness and silence detection and renders a waveform image so the agent can trim dead air and normalise quiet or clipped tracks.
- **Documents.** `read_document` extracts text from PDFs, `.docx` and text/code files so contracts, invoices and notes are sorted by content rather than filename.

## A real run

`scripts/demo-agent.mjs` drives the real 0.3.0 server over stdio against 14 generated sample files: scans rich metadata, measures and previews the 7 photos (catching 1 soft, 1 dark, 1 burst duplicate), reads both PDFs and watermarks the contract `DRAFT`, groups songs by artist, renames them from tags, analyzes and normalizes `Night Ferry` to `-14 LUFS` with leading silence trimmed, inspects `drone-pass.mp4` frames (catching the 1.5 s black intro), edits the top pick to a 4:5 watermarked WebP, renders `Harbor highlight.mp4` on the timeline with a ducked music bed, verifies the rendered film with `video_frames`, moves and undoes `notes.md`, then seals and verifies the run on Solana devnet.

```bash
npm install
node scripts/make-samples.mjs demo-workspace
CULLYARD_KEYPAIR=path/to/devnet-keypair.json node scripts/demo-agent.mjs demo-workspace
```

The sanitized output is in [docs/agent-transcript.txt](docs/agent-transcript.txt), the live desk walkthrough is in [web/media/walkthrough.mp4](web/media/walkthrough.mp4), and the seal proof is in [web/proof.json](web/proof.json).

## How the seal works

Every move, rename, undo, assessment and edit appends one JSON line to `.cullyard/log.jsonl`. Edit entries include the SHA-256 of the produced file, so the seal covers delivered outputs as well as the sort. `seal_run` hashes the log and sends one transaction to the Memo program (`Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo`):

```
cullyard:v1 log=<sha256> entries=<count>
```

`verify_seal` fetches that transaction, hashes the log lines written before the seal, and compares the two. File names and contents never go on-chain; only the hash does.

## Tests

```bash
npm test
```

Thirty-seven tests in `node:test` cover file kinds, scanning (including `describeFileFull` SHA-256, dimensions, aspect ratio and error handling), lanes (including Windows reserved names), path traversal, no-overwrite moves, resizing, video probing, desk uploads, byte-range streaming, full original file download (`?download=1`), `/api/preview`, `/api/thumb?size=...`, `/api/meta`, `nosniff` headers, undo, document reading, PDF merging/watermarking/image-to-PDF, grouping, batch moves, pattern renaming, photo measurement (including high-ISO noisy blur, overexposed median isolation, custom `thresholds` overrides) and contact sheets, `previewPath` outputs, video frames, audio analysis and loudness normalization, video editing, media conversion, timeline rendering with captions and ducked music, seal digesting, and a full 30-tool MCP stdio round trip.

## Layout

```
bin/        command-line entry (MCP over stdio, redirects library logs to stderr, starts desk)
src/        scan, kinds, lanes, organize, look, media, docs, edit, ffmpeg, workspace, seal, server, desk-server
desk/       browser desk (plain HTML, CSS, JS; English and Indonesian; viewer, undo, job progress)
web/        landing page, build report, screenshots, walkthrough video, proof.json, downloadable files
scripts/    sample generator and the 0.3.0 demo agent
test/       node:test suites
docs/       build report, test output, sanitized agent transcript
pitch/      pitch deck HTML and rendered PDF
video/      marketing video
```

## What it does not do yet

- Photo defaults were calibrated against 6 real Wikimedia Commons Quality/Portrait camera photos (plus derived blur, high-ISO noisy blur, dark, bright, burst and relight variants); deliberate low-key or high-key shoots may still need per-call `thresholds` overrides and visual inspection of `contact_sheet`.
- In live blind testing with Antigravity (`agy --print`), `contact_sheet` delivered inline pixels accurately; `preview_image` was offloaded to a resource path without an inline image block in that response. All four visual tools also write `.cullyard/previews/<name>.jpg` and return `previewPath` as a fallback.
- The timeline renderer is single-track with transitions and a ducked music bed; it does not have multi-track compositing, keyframe animation curves or colour LUTs.
- Seals use Solana devnet only.

## Ringkasan Bahasa Indonesia

Cullyard adalah server MCP lokal dan desk browser di `http://127.0.0.1:4870` untuk memilah dan mengedit foto, RAW, video, musik, dokumen, dan PDF tanpa mengunggah file ke server luar.

**Pasang cepat di Windows (tanpa admin):**

```cmd
curl -fsSL https://cullyard.vercel.app/Cullyard.cmd -o "%USERPROFILE%\Cullyard.cmd" && "%USERPROFILE%\Cullyard.cmd"
```

Atau lewat PowerShell:

```powershell
irm https://cullyard.vercel.app/install.ps1 | iex
```

Installer memasang aplikasi di `%USERPROFILE%\Cullyard\app`, menyiapkan folder kerja di `%USERPROFILE%\Cullyard\workspace`, menambahkan launcher `cullyard` dan `cullyard-desk` ke PATH pengguna, mendaftarkan server MCP `cullyard` ke Antigravity secara otomatis bila `agy` tersedia, lalu membuka desk lokal.

## License

MIT
