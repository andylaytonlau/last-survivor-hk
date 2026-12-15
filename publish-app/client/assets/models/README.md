# client/assets/models — glTF 2.0 模型放置處

把匯出好的 `.glb` 放在這裡，重新整理頁面即可（伺服器會即時列出資料夾內的 `.glb`，不需重啟、不需改程式）。
找不到檔案或載入失敗時，遊戲自動沿用程式生成的佔位模型，不會報錯。

完整規格：Project Store `docs/asset-spec.md`（單位、骨架、面數、貼圖、命名）。

## 今晚第一批

| 檔名 | 對應 id（`client/data/gears.json`） | 用途 |
| --- | --- | --- |
| `CHR_gantz_player_v11.glb` | `gantz_suit` | 玩家／獵人身體（人形，Hips 根骨，含 `hand.R`；v11 MetaHuman-inspired 亞洲男青年臉／短髮） |
| `CHR_hard_suit_v08.glb` | `hard_suit` | 強化服（同骨架；v08 同臉／髮） |
| `WPN_xgun_v01.glb` | `x_gun` | X 槍，掛在 `hand.R` socket |

其他預留檔名（對照表在 `client/assets/assetManifest.js` 的 `glbEntries`）：
`WPN_xshotgun_v01`、`WPN_ygun_v01`、`WPN_gantz_sword_v01`、`WPN_zgun_v01`、
`VEH_gantz_bike_v01`、`VEH_flying_bike_v01`、`VEH_gantz_mech_v01`、`ALN_minor_oni_v01`、`ALN_zheng_v01`、`ALN_qiongqi_v01`、`ALN_taotie_v01`（皆 `.glb`）。

## 匯出前檢查清單（Blender）

- [ ] 場景單位：Metric、Unit Scale = 1.0、Length = Meters（1 Blender unit = 1 m）
- [ ] 角色高度約 1.75 m；原點在雙腳中間的地面 (0,0,0)
- [ ] 角色／武器槍口朝 Blender **-Y**（匯出後為 glTF +Z；遊戲會自動轉成前方 +X）
- [ ] 所有物件 Apply All Transforms（Location 0、Rotation 0、Scale 1）
- [ ] 法線朝外（Recalculate Outside）、無破面／重疊面／未用的材質
- [ ] 面數（三角面）在預算內（見 asset-spec）；貼圖尺寸 2 的次方且在上限內
- [ ] 人形：單一 armature，根骨 `Hips`，必要骨骼齊全，含 `hand.R`；每頂點最多 4 個權重、已 Normalize All
- [ ] 動畫（可選）：Action 命名 `Idle`、`Run`（可循環）、`Jump`、`Dodge`、`Melee`、`Hit`（單次），30 fps；另可加 `Aim`（僅手臂的持槍瞄準覆蓋層）；缺少的 clip 由 `renderer3d.js` 的程序化骨骼層補位（瞄準、後座力、揮擊）。v09 起 Idle／Run／Jump／Dodge／Melee／Hit／Aim 由 CC0 動捕（Quaternius Universal Animation Library）經 `tools/blender/mocap.py` 重定向烘入，glb 以 `lean_anim` 匯出（不輸出恆定通道）以守住 1.5 MB
- [ ] 檔名符合 `<CAT>_<name>_v<NN>.glb`（小寫＋底線）
- [ ] 匯出：glTF Binary (.glb)、`+Y Up`、Apply Modifiers、Materials = Export、**不要**開 Draco／Meshopt／KTX2
- [ ] 匯出後：`npx gltf-validator client/assets/models/<檔名>.glb` 無 error
- [ ] 進遊戲後瀏覽器 Console 沒有 `[assets]` 警告（尺寸異常會警告）；在 Console 輸入 `GZ.AssetManifest.hasGlb('gantz_suit')` 應為 `true`
