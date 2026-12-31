# 英语学习台 PWA v2.2.0（每日十句与逐词听写版）

这是无后端的静态离线学习应用。听力播放使用预先合成的年轻神经女声 MP3，不调用 vivo、安卓或浏览器 TTS。学习记录保存在浏览器 IndexedDB 中；Service Worker 只管理程序和音频缓存，不会清理学习记录。

`v2.1.0` 补齐每日五句、句子错题、统一错题中心、今日三项优先和手机专注布局，并保留原有学习数据结构与音频方案。

`v2.1.1` 修复听写正确后进入“跟读与复述”时的显示模式变量错误。

`v2.2.0` 把每日句子改成“看英文想中文”的至少十句，并加入难度调整、关键词命中率、固定听力顺序和每词一格听写。

## 文件说明

- `index.html`、`styles.css`、`app.js`：页面、响应式样式、每日十句、逐词听写、练习评分、统一错题、间隔复习与备份。
- `daily-sentences.js`：短句、中句、长句和复合句共 60 句，按六档由易到难排列，并带口语化中文和关键词。
- `data.js`：4 个固定等级、24 个单元、192 条词块与句子。
- `audio/tasks.json`：192 条整项音频和句子内部 325 个短语切片，共 517 项合成任务。
- `audio/manifest.json`、`audio-manifest.js`：音频文件清单与修订号。
- `tools/generate_audio.py`：使用 `edge-tts` 和 `en-US-AvaMultilingualNeural` 生成年轻女声 MP3，音高略提高、语速略放慢。
- `.github/workflows/generate-audio.yml`：云端批量生成音频、写入修订号并提交回仓库。
- `sw.js`：预缓存程序外壳、全部 MP3 和课程清单。
- `manifest.webmanifest`、`icons/`：PWA 安装信息与图标。

## 发布到 GitHub Pages

1. 在 GitHub 创建公开仓库，例如 `english-learning-pwa`。
2. 把本目录的全部内容上传到仓库根目录，保留 `.github`、`audio`、`tools` 和 `icons` 目录。
3. 打开 **Settings → Pages**，选择 **Deploy from a branch → main → / (root)**。
4. 固定网址通常是 `https://用户名.github.io/english-learning-pwa/`。
5. 打开仓库 **Actions**，运行或等待 `Generate offline audio pack` 成功变绿。首次生成 517 个 MP3 可能需要数分钟到二十多分钟。
6. 工作流会把 `audio/*.mp3`、新修订清单和更新后的 `sw.js` 提交回同一仓库。再次等待 Pages 构建完成。

使用“GitHub一键发布.html”时，经典令牌必须同时勾选 `repo` 和 `workflow`，因为需要上传 Actions 工作流并允许它回写音频文件。

## 安卓首次离线验收

1. 联网打开固定网址，进入一次“听力实验室”，等待音频页加载。
2. 打开“设置与数据”，确认显示“预合成音频包已就绪”，数量应为 517。
3. 点击“播放音频测试”，确认是年轻女声 MP3。
4. 开启飞行模式，彻底关闭应用并重新打开。
5. 再次播放测试音频，确认声音正常后点击“我已用飞机模式确认离线音频有声”。

不需要安装 Google 文字转语音、AIService TTS 或 vivo TTS。普通 `<audio>` 能播放 MP3 即可。

## 进度保护

- 学习数据保存在 IndexedDB 的 `englishStudioDB` 中。
- `v2.2.0` 只增加 `sentenceAdaptive` 和 `wordErrors` 等新字段；旧的每日计划、任务、听力错误、句子错题、练习记录与单元进度都会保留。
- 新版本等待用户先备份再接管；Service Worker 只替换 `english-studio-shell-*` 缓存与音频缓存。
- 每日首次打开保存本地快照，最多保留最近 10 份。
- 每周导出 JSON；更换浏览器、网址或清理站点数据前必须先备份。

## 诊断入口

- `?selftest=1&nointro=1`：课程数量、词数边界、听写判定、日期模式、复习阶梯、存储自检。
- `?integrationtest=1&nointro=1`：单元通过、分级、错题排期、每日十句、难度调整、逐词听写、错词连续正确和旧数据保留自检。
- `?view=sentences&nointro=1`：直接进入每日十句。
- `?view=settings&nointro=1`：直接进入音频设置。
- `?demo=L1-U1&nointro=1`：直接查看一个 L1 单元练习。

## 当前边界

- 音频必须由 GitHub Actions 在云端生成；本地 PowerShell 环境没有可用的音频合成/输出权限，不能冒充已经生成语音。
- 网站不调用 AI；“复制周报/错题包”后由本人粘贴到 Codex。
- 跟读与复述采用自评，当前版本不保存手机录音。
- 每日句子默认先看英文、再点开中文，以自评为主；选填中文时会按关键词命中率辅助判断，不要求逐字一致。
- 长句词块沿用已有短语录音，块与块之间留约 0.4 秒。
- 不背单词不会自动同步，需要手动打卡或填写实际时长。
