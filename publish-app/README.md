# GANTZ 香港：Last Survivor（MVP 原型）

黑球房間 → 旺角街區大逃殺（12 名獵人，11 名 AI 補位）→ 結算 → 100 分選單。
設計文件見 [`GDD.md`](GDD.md)（含已鎖定的決策與實作慣例）。

## 啟動

```bash
npm install
npm start            # http://localhost:3000
npm run dev          # 同上，並開啟開發指令（dev:grantPoints，用來測試 100 分選單）
npm test             # 模擬引擎 + 伺服器 socket 流程測試
npm run perf:baseline  # CI／軟渲染三檔 calls·tris 基準（唔代表真機 FPS）
```

環境變數：`PORT`（預設 3000）、`GANTZ_DEV=1`（開發模式）。  
畫質／幀率：`?q=low|med|high`、`?fps=1` overlay、`?autogate=0|1`；未強制 `?q=` 時掉幀會 soft 降檔。真機量度見 Library `docs/perf-benchmark.md`。

## 操作

| 操作 | 說明 |
| --- | --- |
| W A S D | 依鏡頭方向移動 / 側移 |
| 滑鼠移動 | 轉鏡頭與瞄準（Pointer Lock；被瀏覽器拒絕時退回「滑鼠偏離畫面中心 = 轉向」） |
| 左鍵（按住） | 射擊／近戰揮砍；準星下的實體會自動鎖定。X 槍係延時手槍：瞄準鎖定、雷射框，約 1 秒後引爆；放開即收火取消 |
| 右鍵（按住） | 精準瞄準（鏡頭拉近、視野收窄、移動變慢） |
| Space | 跳躍（約 0.7 秒滯空、最高約 1.3 單位；空中不可二段跳，施法／硬直／載具中不可用；不影響縮圈判定） |
| Shift | 閃避翻滾（0.36 秒無敵幀，冷卻 1.3 秒；險閃會觸發慢動作） |
| Q | 主武器技 |
| E | 副武器技（無副武器且穿硬殼戰鬥服時為光束） |
| F | 隱身 |
| R | 載具 |
| M | 靜音 |
| Esc | 解除滑鼠鎖定並顯示「放棄本局」按鈕（放棄等同陣亡） |

> 因 W 已用於移動，技能鍵由原本的 Q/W/E/R 改為 Q/E/F/R（內部槽位仍是 Q/W/E/R）。
> 平衡：五件主戰武器統一對標準獵人 TTK 1.5–2.5 秒（最佳距離＋開場特殊技），數值與量度方法見 `shared/types.js`（BALANCE 表）與 `client/data/gears.json` 的 `_balance`；`npm test` 內 `tests/balance.test.js` 會驗證。AI 獵人從 40 秒起即會主動交戰，BOT 打玩家傷害 ×0.5。

## 遊戲流程

1. 登入畫面：輸入 16 位數字密碼登入、生成新角色（取得密碼）或訪客試玩（不存檔）。
2. 黑球房間：四欄裝備（戰鬥服 / 主武器 / 副武器 / 載具）、點擊牆上的縫隙發現隱藏隔間（Gantz 刀、Gantz 機車）、積分滿 100 開啟 100 分選單。
3. 戰鬥：8 分鐘，三階段縮圈（圈外每秒 5% 最大生命），擊殺星人 / 獵人得分，食雞 +30、第 2~3 名 +15。
4. 結算：角色陣亡即永久死亡並清空裝備；積分、100 分通關次數、已解鎖神裝永久保留。
5. 100 分選單：① 解放自由（重置角色，下一代繼承最高屬性 +5%）② 依通關次數解鎖 Z 槍 / 硬殼戰鬥服 / 飛行器 / 巨型機器人 ③ 復活同伴（即將開放）。

## 架構

```
client/   前端（無打包、IIFE + window.GZ 命名空間）
  data/       JSON 資料驅動：gears / aliens / maps / sfx
  gameplay/   戰鬥引擎、第三人稱操控層（playerControl）、技能、AI、縮圈、尋路（2D 平面模擬，無 DOM/THREE 依賴，可在 Node 測試）
  input/      鍵鼠 / Pointer Lock 綁定、WebAudio 合成音效
  assets/     Three.js 第三人稱渲染器（renderer3d）與 assetManifest（placeholder / sprite / model 三種替換模式）
  ui/         登入、黑球房間、戰鬥 HUD、樣式
server/   Express（另以 /vendor/three 提供 three.js 模組） + Socket.io：帳號（JSON 檔，data/accounts.json）、房間配對、結算驗證
shared/   前後端共用契約（事件名稱、積分表、規則函式）
tests/    node:test
```

階段一為客戶端模擬權威：伺服器只發放房間 token / 種子、驗證一次性結算 token 並以擊殺數與名次重算積分（有上限）。
伺服器權威與多人同步留待後續階段。美術為幾何佔位圖形與擬聲詞，透過 `client/assets/assetManifest.js` 預留 sprite 替換入口。
