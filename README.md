# سَمِّعني القرآن | Tasmee Quran

A browser-based Arabic Quran memorization and revision app. It compares typed recitation with Quran text, highlights missing, extra, spelling, and tashkeel differences, supports voice dictation where available, and keeps a local review notebook.

## Run locally

Serve this folder over HTTP (rather than opening the HTML file directly):

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000 in Chrome or Edge. Voice input depends on browser support and microphone permission.

## Files

- `index.html` — app entry point and styles
- `app.js` — application interface and behavior
- `check.js` — text comparison and tashkeel checking
- `buttons.js` — button behavior
- `claude-shim.js` — browser compatibility and optional AI explanation integration
- `recorder.js` — records the reciter's own voice while the mic is on, one clip per ayah or page, so it can be replayed and compared with Husary
- `husary.js` — Husary recitation player and word highlighting
- `husary-timing.js` — word timings from [quran-align](https://github.com/cpfair/quran-align), CC BY 4.0
- `quran-data.js` — Quran text data used by the app
- `اقرأني.txt` — original usage notes

## Privacy

Your recitation recordings stay in the browser's memory only: they are never uploaded and are lost when the page is closed or refreshed. You can turn recording off with the checkbox under the mic button.

The app stores review notes and preferences in the browser's local storage. If you add a Gemini API key for AI explanations, it is stored in your browser and requests are sent from the browser to Google's API. Do not share your API key or commit it to this repository.

## Quran text attribution

The Quran text in `quran-data.js` includes the Tanzil Quran Text (Simple), version 1.0.2. Tanzil's stated terms require retaining its copyright notice, not changing the Quran text, and attributing Tanzil with a link to https://tanzil.net. Please review Tanzil's license and terms before redistributing modified data.

The Uthmani script and Hafs font are credited to the King Fahd Glorious Quran Printing Complex. Tanzil Quran Text (Simple), version 1.0.2, is used unchanged under CC BY 3.0; see [Tanzil](https://tanzil.net) for the source and license.

## Deployment

The project is static and can be hosted with GitHub Pages. In the repository settings, enable Pages for the `main` branch and the root folder.

## Font note

`hafs.woff2` is the unmodified KFGQPC Uthmanic Script HAFS font (version 09) from the [King Fahd Glorious Quran Printing Complex](https://fonts.qurancomplex.gov.sa), obtained through [mustafa0x/qpc-fonts](https://github.com/mustafa0x/qpc-fonts).
