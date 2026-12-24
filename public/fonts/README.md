# 字体说明

全部字体随项目打包，由 `fonts.css` 统一声明，`index.html` 只引用这一个文件。所有字体均为 SIL Open Font License 1.1，许可证见同目录 `LICENSE-*.txt`。

| 用途 | 字体 | 文件 | 来源 |
| --- | --- | --- | --- |
| 正文 / 控件（拉丁） | Barlow 400–900 | `barlow-*.woff2` | Google Fonts，经 `@fontsource/barlow` 5.3.0 |
| 标题（拉丁） | Saira Semi Condensed 400–900 | `saira-semi-condensed-*.woff2` | Google Fonts，经 `@fontsource/saira-semi-condensed` 5.3.0 |
| 中文（正文与标题） | 思源黑体 Noto Sans SC，可变字重 100–900 | `noto-sans-sc/*.woff2`（101 个切片） | Google Fonts，经 `@fontsource-variable/noto-sans-sc` 5.3.0 |
| 胜负大字、技能名牌、动画里的大字 | 得意黑 Smiley Sans Oblique v2.0.1（子集） | `smiley-sans-oblique-ui-subset.woff2` | atelierAnchor/smiley-sans |
| 原有展示字体 | Orbitron / Oswald / Rajdhani / Teko | 对应 `*.woff2` | Google Fonts，经 `@fontsource/*` 5.3.0 |

拉丁字体只保留 latin 与 latin-ext 子集。思源黑体保留全部切片：浏览器按 `unicode-range` 只下载页面实际用到的部分，玩家昵称里的生僻字也能正常显示。

注意：Saira 的许可证声明了保留字体名 "Saira"，这里的文件未做任何修改，不要自行裁剪或改名后再以 Saira 的名义分发。

## 重新生成得意黑子集

得意黑用于结算 / 整场结束的胜负大字（见 `salon.css` 中 `.settle-header h2`、`.game-over-panel h2`），以及技能名牌、终局大字和动画里的倍率（见 `skill-fx-art.css`、`skill-fx-engine.js`）。子集包含 ASCII 字符、`×½−·！：→＋`，以及 `public/i18n/catalog-zh-CN.js` 和 `skills-zh-CN.js` 里出现的全部汉字，改动这些文案后通常无需重新生成。如果新文案或新技能名用到了目录里没有的字，按下面的步骤重新生成：

```bash
pip install fonttools brotli
# 1. 下载 SmileySans-Oblique.ttf（https://github.com/atelier-anchor/smiley-sans/releases）
# 2. 提取所需字符
python -c "import string;t=''.join(open('public/i18n/'+f,encoding='utf-8').read() for f in ('catalog-zh-CN.js','skills-zh-CN.js'));s=set(string.printable.strip())|set(' ×½−·！：→＋')|{c for c in t if '　'<=c<='鿿' or '＀'<=c<='￯'};open('chars.txt','w',encoding='utf-8').write(''.join(sorted(s)))"
# 3. 生成子集
pyftsubset SmileySans-Oblique.ttf --text-file=chars.txt --flavor=woff2 --layout-features='*' --output-file=public/fonts/smiley-sans-oblique-ui-subset.woff2
```
