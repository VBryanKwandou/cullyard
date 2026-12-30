# Cullyard 0.3.3 build report

The web version of this report, with the walkthrough video inline, is at `web/report.html`.

## Summary

| Area | Result |
| --- | --- |
| MCP tools | 30 tools over stdio in 5 groups: Read (4), Look and hear (5), Sort (7), Edit (11), Prove (3) |
| File kinds | 10 kinds; unknown extensions are listed as `other`, never refused |
| Automated tests | 37 of 37 pass with `npm test` on Windows 11, Node 24 ([test-output.txt](test-output.txt)) |
| Real-shoot test (anonymized) | 15 real camera JPEGs (3.6-30.2 MB) + 1 1080p MP4 (296 MB total) measured, inspected and live-sorted via Antigravity MCP in 75.7 s: 0 false positives, 3/3 burst/duplicate groups caught, thumbnail cache 28.16 MB -> 6.8 KB |
| Installer and localhost | `Cullyard.cmd`, `install.ps1`, `cullyard-app.zip` (89 KB); `/api/health` CORS + loopback Host guard; `/api/thumb` cache; auto-language EN/ID |
| Photo checks | In the recorded run, all three planted defects were found by measurement: 1 soft, 1 dark, 1 burst duplicate |
| Media and PDF edits | Watermarked PDF (`client-contract-edit.pdf`), normalized MP3 (`-14 LUFS`), 4:5 WebP copy, and a 9.54 s timeline MP4 (`Harbor highlight.mp4`) |
| Recorded agent run | 13 of 14 files sorted across 5 lanes; `notes.md` moved then undone; sealed with 22 log entries ([agent-transcript.txt](agent-transcript.txt)) |
| Devnet seal | Memo read back from chain (slot 538465554), equal to the local SHA-256 |
| Languages | English by default, Indonesian on the desk and the site |

## Media checks

- `contact_sheet` and `preview_image` return MCP image blocks for direct inspection (plus a `.cullyard/previews/<name>.jpg` fallback via `previewPath`). `assess_photos` runs `median(3)` denoising before contrast stretching, measures the top-2 tile average on a 4x4 grid, derives the focus median from well-exposed frames only, uses a 20% highlight-clip threshold, matches bursts by both 64-bit dHash and a 3x3 colour print, and accepts optional per-call `thresholds` overrides.
- Real-camera calibration: 6 real Wikimedia Commons Quality/Portrait JPEGs + 6 derived test variants (12 images, median `964`). All 7 clean frames returned zero flags (`relight_blue` ungrouped); all 5 defects were caught (`bright`, `dark`, `duplicate`, high-ISO noisy blur `rel=0.06` as `soft+duplicate`, plain blur `rel=0.04` as `soft+duplicate`).
- Antigravity MCP image check (blind `agy --print` test with `read_file` and shell disabled): `contact_sheet` delivered inline pixels directly (`yellow / 742`, `blue / 318`); `preview_image` was offloaded to a resource path without an inline image block in that response.
- `video_frames` samples up to 16 timestamped frames into a grid image to spot black intros, pick trim points, and verify rendered films.
- `analyze_audio` measures EBU R128 loudness (LUFS), true peak, loudness range and silences, and returns a waveform image (`Studio Demo - Night Ferry.mp3` measured `-45.2 LUFS` with `2 s` leading silence).
- `read_document` extracts text from PDFs, `.docx` and text/code files (`scan-0193.pdf` read as `INVOICE 2026-114` for Harbor Hotel).

![Contact sheet](../web/img/contact-sheet.jpg)

## Updates in 0.3.3

- Added `describeFileFull` in `src/scan.js` (also wired to MCP `describe_file`): computes streaming SHA-256 (up to 100 MB), megapixels, GCD aspect ratio, full image color/profile/DPI/orientation metadata, complete sanitized EXIF/ICC/GPS/XMP tag dictionary, PDF creation/modification/subject/producer fields, audio codec/channels/lossless flags, and text line/character counts.
- Added `/api/preview` (cached EXIF-oriented JPEG up to 2048 px), `/api/meta` (bounded cache + fresh quality state), `?size=` support on `/api/thumb` (default `160`, clamped `64..480`), and `?download=1` (`Content-Disposition: attachment` + `HEAD` support) on `/api/file` in `src/desk-server.js` for lossless original file downloads.
- Upgraded the browser desk (`desk/index.html`, `desk/desk.js`, `desk/desk.css`, `desk/i18n.js`): tabbed `Inspector` / `Activity` sidebar, 64x64 card thumbnails with preview button and error fallback, instant live photo preview, one-click **Download original** buttons with exact file size in both Inspector and full-screen Viewer, zoom toggle (`Fit` / `Original 100%`), `Prev` / `Next` keyboard navigation, quick lane pills, and expandable `All EXIF tags` dictionary in EN and ID.
- Updated `install/Cullyard.cmd` to detect an older running desk version on `%PORT%`, restart it cleanly, and launch `0.3.3`.

## Fixes in 0.3.2

- Burst tie-breaker in `assessPhotos` (`src/look.js`) prefers the original filename over ` (1)` / ` (2)` duplicate copies when `subjectSharpness` is tied.
- `HEAD` method support added on `/api/health` and `/api/thumb` in `src/desk-server.js` (returns `200` with headers and empty body instead of `404`).
- Independent no-restart MCP verification via read-only subagent `mcp_verifier` (no shell/write access): 9 of 9 live tool checks passed on the hot-loaded `cullyard` MCP server (`list_kinds`, `list_lanes`, `scan_workspace`, `describe_file`, `group_files`, `contact_sheet`, `preview_image`, reversible `move_to_lane` + `undo`, `log_digest`).

## Upgrades in 0.3.1

- Single-decode `measurePhoto` in `src/look.js` decodes and resizes each photo once into a 512 px RGB buffer instead of decoding 20-30 MB camera JPEGs three times.
- `/api/health` endpoint with strictly scoped CORS (`127.0.0.1`, `localhost`, `*.vercel.app`) so the landing page detects a live local desk; non-loopback `Host` headers are rejected with `403`.
- `/api/thumb?path=<rel>` cached `160x160` JPEG thumbnails under `.cullyard/thumbs/` (28.16 MB original -> 6.8 KB thumbnail in real-shoot check) with `x-content-type-options: nosniff`.
- CLI flags `--desk-only`, `--open` and `--port <n>` in `bin/cullyard.js`.
- Windows one-click installer (`install/Cullyard.cmd`, `install/install.ps1`, `scripts/build-dist.mjs`) copied and packaged into `web/` (`Cullyard.cmd`, `install.ps1`, `cullyard-app.zip`). Automatically creates `%USERPROFILE%\Cullyard\app` and `workspace`, installs CLI shims, and wires Antigravity MCP when `agy` is installed.
- Browser auto-language detection (`navigator.languages`) on the landing page with manual EN/ID override.
- Real-shoot verification (read-only copy; source folder left untouched at 180 files, zero personal images committed): 15 real camera JPEGs + 1 1080p MP4 (296 MB total, `f/1.7`, `ISO 50-400`, `3472x4624` / `4624x3472`, GPS present), `medianSubjectSharpness: 793`, zero false-positive `soft`/`dark`/`bright` flags, 3 burst/duplicate groups detected (1-second burst, 4-second handheld burst, and byte-identical triplicate), 5 live moves executed via Antigravity MCP and reflected immediately on `http://127.0.0.1:4870/api/state`.

## Audit fixes in 0.3.0

- Distinct temp PNG filenames in `renderSegment` when a photo or title card also has a caption.
- Negative-start tolerance for trailing silence detection in `analyzeAudio`.
- Trailing-dot and Windows reserved device name rejection (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`) in `safeLaneName`.
- `try/finally` state saving in `renameFiles` so `lanes.json` stays synced if a batch fails partway.
- Automatic lane registration/creation in `render_timeline`, `merge_pdfs` and `images_to_pdf` (when explicit `files` and `lane` are provided).
- `x-content-type-options: nosniff` on `/api/file` responses (both `200` and `206`).
- Code file preview enabled in the desk's modal viewer.

## Devnet seal

- Signature: [22zERsoycyf5xjjiLEG5rCvTsjXogyzkEMWXJfSpWwpe9hyg22gmTgXkinyGQeorjTWQ3pXkXZvA4aoYeva5ATLC](https://explorer.solana.com/tx/22zERsoycyf5xjjiLEG5rCvTsjXogyzkEMWXJfSpWwpe9hyg22gmTgXkinyGQeorjTWQ3pXkXZvA4aoYeva5ATLC?cluster=devnet)
- Memo: `cullyard:v1 log=482a6dea3d17e84b1294e712e88660e44d5a6c75c7b29f0f3f96a01d03c5d2ee entries=22`
- Slot: `538465554`, confirmed, no error
- Signer: `Bj3ryZWnB3a7nCBdnMTfwQt71AFhsweQDGW77i5UPosy`
- Local check: `match: true`

Edit output hashes logged before sealing:
- `Client docs\client-contract-edit.pdf` — `22b14ade8e7300f13e2814b722703e089c67e2df2e2da618beb075fcdeee5eed`
- `Music\Studio Demo - Night Ferry-audio.mp3` — `633f8acdcb303831a188a2b85341dccc58171ffdfda804b225db72585f11d747`
- `Picks\IMG_2041-edit.webp` — `6f014aeab4dc3d1deb73950c7a75b913905cc9fbe83b531fe3d8a1d3970f2f5a`
- `Picks\Harbor highlight.mp4` — `6b48ac57a947ea01d1f69c0d1ab55a1d4af9b700f29903b1d5026ce48f741c66`

## Screenshots

The desk header shows only the workspace folder name, so no local path appears.

| | |
| --- | --- |
| ![Before](../web/img/01-desk-inbox.jpg) 1. Fourteen files in Inbox | ![Mid-run](../web/img/02-desk-sorting.jpg) 2. Photos sorted with rank/flags, PDF edited, songs renamed |
| ![Sorted](../web/img/03-desk-sorted.jpg) 3. Film rendered, audio fixed, undo logged | ![Sealed](../web/img/04-desk-sealed.jpg) 4. Sealed, feed links to devnet tx |
| ![Indonesian](../web/img/05-desk-indonesian.jpg) 5. Same state in Indonesian | ![Mobile](../web/img/06-desk-mobile.jpg) 6. Phone width |

## Media

- Walkthrough of the recorded 0.3.0 run: `web/media/walkthrough.mp4` (63 frames, 1440 x 860)
- Product film: `video/cullyard-marketing.mp4` (54.3 s, 1920 x 1080, no sound; rebuilt from 0.3.0 slides, contact sheet, and live desk walkthrough)
- Pitch deck: `pitch/cullyard-pitch.pdf` (copy in `web/files/cullyard-pitch.pdf`) and 8 PNG slides in `pitch/slides/`
- Poster and social card: `web/media/marketing-poster.jpg` (1280 x 720) and `web/img/og.png` (1200 x 630)

## Limits

- Photo defaults are calibrated on Wikimedia Commons camera photos plus defect variants; deliberate low-key or high-key shoots can pass custom `thresholds` overrides.
- In blind testing with Antigravity (`agy --print`), `contact_sheet` rendered inline pixels while `preview_image` was offloaded to a resource path; all visual tools also return `previewPath` under `.cullyard/previews/`.
- `trim_media` uses stream copy (nearest keyframe); use `edit_video` for frame-exact cuts.
- Timeline rendering is single-track with transitions and ducked music (no multi-track compositing, keyframe curves or colour LUTs).
- Some RAW formats show only kind and size, depending on the bundled decoder.
- Seals use devnet only and are not legal records.
- Verified on Windows 11 with Node 24.
