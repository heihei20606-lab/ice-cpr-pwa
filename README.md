# ICE CPR 刷題神器 (Offline-First Mobile PWA)

專為準備 **ICE Chartered Professional Review (CPR)** 而設嘅純前端、Mobile-First 離線選擇題溫習 PWA。零後端、無需建置工具，直接放上 GitHub Pages 即可喺 iPhone Safari「加入主畫面」全螢幕離線刷題。

## 檔案結構

```text
ice-cpr-pwa/
├── index.html          # 單頁 PWA 介面結構（含 iOS 全螢幕 Meta）
├── style.css           # Mobile-First 傳統考牌 App 視覺風格
├── app.js              # 練習、6 欄格仔、模擬考試、localStorage 備份邏輯
├── questions.json      # 獨立題庫資料（已內置 5 大分類共 10 條 ICE CPR 範例題）
├── manifest.json       # PWA Web App Manifest
├── sw.js               # Service Worker（支援離線使用及題庫自動更新）
└── icons/              # PWA / iOS 主畫面圖示（180 / 192 / 512px）
```

## 點樣擴充題庫 (`questions.json`)

直接編輯 `questions.json`，喺 `"questions"` 陣列內按以下格式新增題目即可（無須修改任何 JS 程式碼）：

```json
{
  "id": "COMM-003",
  "categoryId": "commercial-nec4",
  "question": "你嘅題目內容（支援中英夾雜）...",
  "options": {
    "A": "選項 A",
    "B": "選項 B",
    "C": "選項 C",
    "D": "選項 D"
  },
  "answer": "B",
  "explanation": "詳細解釋內容...",
  "reference": "NEC4 ECC — Clause XX"
}
```

現有 5 個 `categoryId`：
- `technical-drainage`（1. Technical & Drainage/SuDS）
- `commercial-nec4`（2. Commercial & NEC4）
- `health-safety`（3. Health, Safety & Welfare）
- `sustainability-climate`（4. Sustainability & Climate）
- `management-ethics`（5. Management & Ethics）

## 部署至 GitHub Pages 及加入 iPhone 主畫面

1. 將整個資料夾內容推送到你嘅 GitHub Repository（例如 `ice-cpr-pwa`）。
2. 於 GitHub Repo 開啟 **Settings → Pages → Build and deployment**，選擇 `Deploy from a branch` 並揀選 `main` 分支 `/ (root)`，按 **Save**。
3. 等約 1–2 分鐘後，用 **iPhone Safari** 打開 `https://<你嘅用戶名>.github.io/<Repo名>/`。
4. 點按 Safari 底部 **分享（Share）** 圖示 → 選擇 **「加入主畫面（Add to Home Screen）」** → **新增**。
5. 首次開啟載入題庫後，之後即使喺飛機或地鐵無網絡環境，都可全螢幕離線刷題！
