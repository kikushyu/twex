# 台灣藝文展覽地圖

彙整全台主要政府藝文單位目前進行中與即將開始的展覽（另含常設展，可切換顯示），提供列表篩選、地圖模式與單位管理。純靜態網站，可直接部署到 GitHub Pages。

- 資料查證日期：**2026-12-24**
- 目前資料：368 檔（進行中 236、即將開始 24、常設 108），涵蓋全台 22 縣市、92 個單位，含澎湖、金門、連江、嘉義縣及屏東看海美術館等。
- 資料來源：各縣市文化局（文化觀光局／文化處）官方網站與官方臉書，以及各縣市美術館、博物館官方網站與官方臉書；每筆展覽附來源連結並標明來源單位
- 展期、地點與開放狀態可能異動，出發前請以官方頁面為準。

## 檔案結構

```
index.html            主頁面
assets/style.css      樣式
assets/app.js         篩選、列表、地圖與單位管理邏輯
assets/leaflet/       本地打包的 Leaflet 1.9.4（CSS、JS 與 LICENSE；標記為 CSS 圓點，不依賴圖片檔）
data/exhibitions.json 展覽資料（網站以 fetch 載入）
.nojekyll             GitHub Pages 設定（停用 Jekyll 處理）
README.md             本說明
```

地圖使用本地打包的 Leaflet 1.9.4 + OpenStreetMap 圖磚，不需 API 金鑰，也不依賴外部 CDN 載入地圖程式；只有地圖圖磚需要連網取得。

## 本機預覽

因為資料以 `fetch` 載入 JSON，直接用瀏覽器開啟 `index.html`（file://）會被瀏覽器擋下。請在本資料夾啟動本機伺服器：

```bash
python3 -m http.server 8000
```

然後開啟 <http://localhost:8000>。

## 上傳到 GitHub Pages

1. 在 GitHub 建立一個新的 repository（例如 `taiwan-exhibitions`）。
2. 把本資料夾的**全部檔案**上傳到 repository 根目錄（`index.html` 需在根層；可用 GitHub 網頁的「Add file → Upload files」，或用 git push）。
3. 到 repository 的 **Settings → Pages**，Source 選 **Deploy from a branch**，Branch 選 `main`、資料夾選 `/ (root)`，按 Save。
4. 等待部署完成後，網站會出現在 `https://<你的帳號>.github.io/<repo 名稱>/`。

## 更新展覽資料

編輯 `data/exhibitions.json`（JSON 陣列），每筆欄位如下：

| 欄位 | 說明 |
| --- | --- |
| `title` | 展覽名稱 |
| `org` | 主辦／所屬單位 |
| `venue` | 場館名稱 |
| `city` | 縣市（例如 `臺北市`） |
| `district` | 行政區（例如 `中正區`，可空） |
| `address` | 地址（可空） |
| `startDate` | 開始日期 `YYYY-MM-DD`（常設展或未知可為 `null`） |
| `endDate` | 結束日期 `YYYY-MM-DD`（常設展或未知可為 `null`） |
| `status` | `ongoing`（進行中）／`upcoming`（即將開始）／`permanent`（常設展） |
| `category` | 分類（例如 `美術`、`歷史`，可空） |
| `summary` | 簡介 |
| `sourceName` | 來源名稱（例如單位官網） |
| `sourceUrl` | 官方來源連結 |
| `lat` / `lng` | 場館座標（地圖標記用；鄰近場館會依地圖縮放聚合為顯示檔數的圓點標記，放大可分開） |

更新後重新上傳 `data/exhibitions.json` 即可，網站統計與篩選選項會依資料自動計算。記得同步更新頁面與本 README 的資料查證日期。

## 單位管理

頂部導覽的「單位管理」頁面列出資料中的全部單位（由 `data/exhibitions.json` 的 `org` 欄位彙整），每個單位顯示縣市、展覽總數與進行中／即將開始／常設數、最近結束日與下一檔開始日，以及來源網站連結。

可以做的管理操作：

- **搜尋／篩選／排序**：依關鍵字、縣市、啟用狀態篩選，依展覽數、名稱或縣市排序。
- **啟用／停用單位**：停用的單位展覽會從展覽列表、地圖、統計與篩選下拉中隱藏；重新啟用即恢復。內建單位不可刪除，只能停用，避免資料遺失。
- **編輯備註與連結**：為每個單位填寫備註、官方網站與官方臉書連結（未填時顯示資料來源網站）。
- **自訂單位**：新增自己的單位（名稱、縣市、網站、臉書、備註），尚無展覽時顯示 0 檔；自訂單位可刪除。
- **查看展覽**：點單位名稱或「查看展覽」，跳回列表並套用該單位篩選。
- **匯出／匯入／重設**：把管理設定下載成 JSON 備份、在其他裝置匯入還原，或重設為預設（清除本機管理狀態）。

管理狀態存在瀏覽器本機的 `localStorage`（key：`taiwan-exhibitions-org-settings-v1`），換裝置或清除瀏覽資料後會消失，建議定期匯出備份。管理頁**不會**改動 `data/exhibitions.json`；展覽資料仍由該檔案每週更新，更新資料後單位清單會自動重新彙整，已停用／備註的單位以名稱對應保留。
