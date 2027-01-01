# Wordles

用 Wordle 的方式练习自定义英语词表。

在线访问：https://eamonyuuzen.github.io/wordles/

## 功能

- **内置词库**：包含基础词、四六级进阶词、程序员词、论文词，以及自动收录未猜出词条的错词本。
- **词表导入**：支持拖拽 `.txt / .csv` 或粘贴文本（兼容 `单词 词性 释义`、制表符/逗号分隔与纯单词），支持含空格释义、逐行校验和去重，保存在浏览器本地。
- **段落抽词**：粘贴任意英文段落或摘要，本地按词频过滤停用词，勾选候选词直接生成练习。
- **拼写与交互**：支持变长单词、自定义猜测次数（3–10 次）、盲猜/看释义拼写切换、大小写切换、渐进提示、浏览器原生朗读、浅色/深色主题和战绩网格复制。

## 目录结构

```text
src/
├── core/
│   ├── evaluator.ts  # 两遍判色算法、键盘状态合并与战绩格式化
│   ├── parser.ts     # 多格式词表解析与逐行校验
│   ├── extractor.ts  # 英文段落分词、停用词过滤与词频排序
│   ├── storage.ts    # localStorage 持久化与 JSON 导入导出
│   └── types.ts
├── data/
│   └── decks.ts      # 内置词库与示例文本
├── styles/
│   └── main.css
└── main.ts
tests/                # Vitest 单元测试
```

## 本地运行

```bash
npm install
npm run dev
npm test
npm run build
```

## License

[MIT](./LICENSE)
