# ICE CPR Exam Prep (Offline-First Mobile PWA)

A pure frontend, mobile-first Progressive Web App (PWA) for **ICE Chartered Professional Review (CPR)** revision and timed mock exams, tailored around **Contract DC/2023/14 (Sheung Shui Heung Village Sewerage System — NEC4 ECC Option C)**.

Zero backend, zero build tools — ready to host on GitHub Pages and install on iPhone Safari via **Add to Home Screen** for full-screen offline study.

## File Structure

```text
ice-cpr-pwa/
├── index.html          # Single-page PWA shell with iOS full-screen meta tags
├── style.css           # Mobile-first exam prep UI styles (safe-area aware)
├── app.js              # Practice, 6-column grid, mock exam timer, localStorage JSON backup
├── questions.json      # Standalone English question bank (174 MCQs across 5 topics)
├── manifest.json       # PWA Web App Manifest
├── sw.js               # Service Worker (offline caching + network-first question bank)
└── icons/              # PWA & iOS home-screen icons (180 / 192 / 512 px)
```

## Expanding `questions.json`

Add new entries to the `"questions"` array in `questions.json` without changing any application code:

```json
{
  "id": "COMM-019",
  "categoryId": "commercial-nec4",
  "question": "Your question text...",
  "options": {
    "A": "Option A",
    "B": "Option B",
    "C": "Option C",
    "D": "Option D"
  },
  "answer": "B",
  "explanation": "Detailed explanation of why B is correct and why distractors are wrong.",
  "reference": "NEC4 ECC — Clause XX"
}
```

### Category IDs
- `technical-drainage` — 1. Technical & Drainage/SuDS
- `commercial-nec4` — 2. Commercial & NEC4
- `health-safety` — 3. Health, Safety & Welfare
- `sustainability-climate` — 4. Sustainability & Climate
- `management-ethics` — 5. Management & Ethics

## Using Offline on iPhone Safari

1. Open the deployed GitHub Pages URL in **iPhone Safari**.
2. Tap the **Share** icon at the bottom bar → **Add to Home Screen** → **Add**.
3. Launch the **ICE CPR** icon from your home screen. Once loaded online for the first time, the Service Worker caches all assets and questions for full offline use.
