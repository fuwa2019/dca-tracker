# 可删代码审计

日期：2026-12-04。只读审计。子 agent 用 knip 和 grep 交叉核对，并在仓库副本里实际删除后跑了校验，主 agent 做了抽查。

主 agent 抽查过的结论：

- `CostBasisToggle`、`EquityCurveChart` 在 src 和 scripts 里没有被引用。
- `ExposureGauge`、`PositionCard`、`TargetProgressRing` 只被 `scripts/verify-ui-behavior.mjs` 当成文本读取。
- `date-fns`、`zustand`、`lightweight-charts`、`react-virtuoso`、`@radix-ui/react-toast` 在 src、scripts、workers 里都没有被 import。
- `calc/twr`、`ui/tabs` 没有被 import。

## 结论

| 范围 | 行数 | 占全仓（约 65k 行）比例 |
|---|---|---|
| A 类：在副本里删过、校验都通过 | 约 1,050 行代码，加 6 个依赖 | 约 1.6% |
| A 类加上 B 类（B 类要逐项做产品决策） | 约 10–11k 行 | 约 16% |
| 要求的 50% | 约 32k 行 | 不可行 |

不可行的原因有三个：

- migrations 有 13k 行（占 20%），只能追加，不能删。
- src 里没有别的死文件了。
- scripts 里每个脚本都被 package.json 引用，属于门禁。

再往下删就只能砍在用的功能。

## 各区域行数

| 区域 | 行数 |
|---|---|
| src | 25,309（其中 lib 10.2k，calc 3.0k） |
| workers | 3,671（quote/src/index.ts 1,945） |
| scripts | 7,899（34 个脚本，全部被 package.json 引用） |
| supabase | 13,196（migrations 13,028，只能追加） |
| docs | 9,807 |
| artifacts/x-content | 1,955 |
| 根目录 md | 1,730（HANDOFF.md 1,029） |

## A 类：可以安全删除

| 路径 | 行数 | 备注 |
|---|---|---|
| src/components/CostBasisToggle.tsx | 33 | 无引用 |
| src/components/EquityCurveChart.tsx | 286 | 无引用 |
| src/components/ExposureGauge.tsx | 161 | 要同时删掉 verify-ui-behavior.mjs 第 337 行 |
| src/components/PositionCard.tsx | 77 | 要同时删掉 verify-ui-behavior.mjs 第 339 行 |
| src/components/TargetProgressRing.tsx | 58 | 要同时删掉 verify-ui-behavior.mjs 第 336 行 |
| src/components/ui/tabs.tsx | 40 | 无引用 |
| src/lib/calc/twr.ts | 126 | 旧版 TWR，无引用 |
| src/lib/import/schwab.ts | 7 | 兼容性 re-export，无引用 |
| history.ts：`buildAccountValueHistory`（46–141 行）、markers 相关（371–441 行） | 167 | 只被已死组件引用 |
| xirr.ts：`computeXirr`、`buildLedgerXirrEvents` | 55 | 无引用 |
| cashBalance.ts：`calculateLedgerCashBalance` | 19 | 无引用 |
| usePortfolio.ts：`usePositions` | 6 | 无引用 |
| 零碎导出：num4/ymOf、isPlainCashEvent、SETTINGS_PANES、CardFooter、SelectGroup、resetRateLimiterForTests | 约 20 | 这一行没在副本里删过、没跑校验 |

副本里删除后，以下校验全部通过：

- `typecheck`、`build:local`、`test:release-budget`
- `test:finance`、`test:ui`、`test:csv-import`、`test:share-privacy`
- `test:email-reminder`、`test:quote-status`、`test:symbols`

**未使用的依赖**：`@radix-ui/react-toast`、`date-fns`、`lightweight-charts`、`react-virtuoso`、`zustand`，另外 `@radix-ui/react-tabs` 在删掉 tabs.tsx 后也没人用了。

- 这些依赖本来就没打进 bundle，删掉不影响打包体积。
- PROJECT.md 的 Technology 一节要同步修改。

**knip 误报，不要删**：

- 测试通过动态 import 使用的导出（quoteStatus、workers/quote marketData）。
- `IbkrPerformancePanel`：实际以别名被使用。
- `src/types/xirr.d.ts`。

## B 类：需要产品决策

| 候选 | 行数 | 决策点 |
|---|---|---|
| 旧版 Schwab 导入（`SchwabTransactionTools.tsx` 及专用函数） | 约 1,200 | 只在 `VITE_LEDGER_IMPORT_V2=0` 时渲染。删掉就等于放弃这个回滚开关 |
| `test:stress`（verify-30y-stress、generate-30y-fixtures，约 3MB fixtures） | 884 | 这个脚本不 import 项目代码，测的是它自己另写的一套实现。但 PROJECT.md 把它列为 scoped check |
| X 内容工具 | 约 3,700 | 和运行时无关，更适合迁到单独的仓库 |
| 历史文档（archive、migration、tasks、design），以及精简 HANDOFF.md | 约 3–4k | 不影响代码，但要检查文档之间的链接 |
| netlify.toml | 6 | quote worker 的 ALLOWED_ORIGINS 里还有一个 Netlify 入口，要确认它还在不在用 |

## C 类：有风险，不建议为了减行数去做

- **新旧两套计算引擎**：`buildEquityHistory` 等函数现在主要只有离线 demo 和 fixtures 测试在用。合并能省约 400 行，但这部分是 CI 门禁内的财务逻辑。
- **三份 NYSE 日历**：这是有意保留的副本，由 `test:nyse-calendar-sync` 保证一致。
- **未审计的部分**：workers/quote/src/index.ts 里函数级别的死分支，以及 index.css 里的死样式。

## 已有问题

`test:portfolio-import` 依赖 `docs/research/competitive/2026-08/fixtures/ibkr-transaction-history-header-data-multicurrency.csv`，而这个文件现在没被 git 跟踪。所以在干净检出上这个测试会失败。它不在 CI 里，CI 看不到这个失败。解决办法二选一：提交这个 fixture，或者让测试在缺文件时跳过。

数据库和部署影响：无。
