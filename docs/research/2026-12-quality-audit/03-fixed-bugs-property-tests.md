# 已修复 bug → 性质测试（fast-check）计划

日期：2026-12-04。只读审计，没有改动代码。由子 agent 起草，主 agent 抽查核实。

主 agent 抽查过的结论：

- CI（`.github/workflows/ci.yml`）只跑 `test:finance`、`test:email-reminder`、`test:quote-status`、`test:share-privacy`，另外跑 typecheck、`build:local`、`test:release-budget`。
- f684cf0 和 0cd25ea 的改动文件与下表描述一致。
- `buildAccountValueHistory`、`computeTwr`、`inferTradeFundingFlows` 在 `src/lib/calc` 之外没有调用方。

## 1. 统计范围与分类

`git log -i -E --grep='fix|bug|regression'` 共找到 115 个提交，剔除 16 个非修复提交：

- 11 个只改文档：bc274b3, 34beb67, d17831e, 5b548c9, b2c8fd0, 336c493, d2d9253, bde260b, cfec108, d6ff3bc, 0eecb31
- 5 个是 feat/test：1e43e79, e0d506e, 1d475cf, 8ff006f, 54e06bb

剩下 99 个修复提交：

| 类别 | 数量 | 说明 |
|---|---|---|
| A 纯函数，能写性质测试 | 42 | 其中 9 个（A\*）要先抽纯函数或补 export |
| B SQL/RPC/RLS/migration | 26 | 另有 9 个 A 类提交同时带了 migration |
| C UI/布局/a11y/hook 状态 | 22 | |
| D 外部服务/Worker 编排/配置/脚本 | 9 | |

## 2. 测试运行方式与接入

- 没有测试框架。`scripts/verify-*.{mjs,ts}` 都是 `node --experimental-strip-types` 加 `node:assert/strict` 的普通脚本。
- 接入方式：新建 `scripts/verify-properties-<域>.ts`，里面写 `fc.assert(fc.property(...))`；再加一个 `test:properties` 脚本。
  - `numRuns` 用环境变量控制：CI 跑 100 次，本地压测跑 10k 次。
  - 失败时打印 seed 和 path，方便复现。
- **CI 缺口**：A 类 bug 的现有回归测试大多在下面这些脚本里，但 CI 不跑它们：
  - `test:portfolio-import`、`test:ibkr-ytd`、`test:csv-import`、`test:ui`
  - `test:schwab`、`test:etf-holdings`、`test:stress`
- 能直接 import 的模块：
  - `src/lib/calc/*`、`src/lib/import/*`
  - `src/lib/{schwabTransactions,priceBackfill,quoteStatus}.ts`
  - `workers/quote/src/{nyseCalendar,marketData,etfHoldings}.ts`
  - `workers/email-cron/src/nyse-calendar.ts`
- 不能直接 import 的：
  - `src/lib/quote.ts`：依赖 `import.meta.env` 和 `@/` 别名
  - `src/hooks/*`、`src/app/dashboard/model.ts`、`src/components/*`
  - worker `index.ts` 里没 export 的函数

## 3. A 类明细

覆盖一列：✓CI = 已有示例测试且 CI 会跑；✓非CI = 有示例测试但 CI 不跑；✗ = 没有测试。

| commit | 领域 / 函数 | bug | 能抓住它的性质 | 现有覆盖 |
|---|---|---|---|---|
| f684cf0 | `aggregatePositions` | 同一天卖单排在买单前时被丢掉 | 同日行序和 created_at 随便打乱，结果不变；股数 = 账本余额 | ✓CI（单例） |
| 9f1233f | 同上 | 排序用了交叉相乘；ticker 大小写不同被拆成两个仓位 | 按 estValue 非递增排序；ticker 大小写不影响结果 | ✗ |
| 95274ea | position/history/twr/rebalance | 超卖出现负持仓；入金日期没对齐交易日；NAV 漏了现金；碎股被取整 | 剩余 FIFO lot 之和 = shares ≥ 0；入金当天收益为 0；建议买入额 ≤ 预算 | 部分 ✓CI |
| ca82328 (A\*) | dashboard/model | 已实现盈亏漏掉已平仓的 ticker | 所有仓位的 realized 之和 = 独立算出的 FIFO realized | ✗ |
| 395400e | transactionAmounts/position/xirr | settled 金额、卖出费用、stock_allocation 处理错误 | cashEffect 符号正确；全部平仓时 realized = Σ卖出净额 − Σ成本 | ✓CI + ✓非CI |
| 30b9e9d | `transactionUsdPrice` | 用了原币价格 | 非 USD 时 = source_price×fx；fx 乘 k，NAV 也随之线性变化 | ✓CI |
| 7780f68 | `inferTradeFundingFlows` | 推断入金不是最小值 | 推断出的入金 ≥ 0，且累计现金恒 ≥ 0 | ✓CI |
| 57ade32 | `buildEquityHistory` | 没用每日链接 TWR | 价格恒定时收益恒为 0；金额乘 k，收益不变 | ✓CI |
| 69e6978 | 同上 | 账本没有 cashflow 时曲线为空 | 买入后 NAV > 0，收益为有限值 | 部分 |
| 32fa310 | 同上 | 价格稀疏时 NAV 为 0 | 有持仓的日子 NAV > 0（没有收盘价就用成交价兜底） | ✗ |
| 826d9b1 | 同上 | 1+r ≤ 0 污染累计乘积 | 任意价格路径下累计因子都是有限正数 | ✗ |
| f420a25 | history/twr today | 用了 UTC 日期 | 最后一个点的日期 = 纽约当天日期（覆盖 DST） | ✗ |
| 5a119a3 | `buildAccountValueHistory`（死代码） | 把今天的 NAV 投射到过去 | 因果性：追加未来事件，过去的点不变 | ✗ |
| b8cf63f | 同上 | 类现金 ETF 进了市值线 | 排除某 ticker ≡ 先删掉它的交易 | ✗ |
| 4f37e44 | priceBackfill | 结果被 1000 行截断；回填判定错误 | 分页返回恰好 N 行；判定是否回填与覆盖情况单调 | ✓非CI |
| fcdd9f5 | `fetchHistoryPages` | 分页丢 symbol | 各批并集 = 输入、无重复、每批 ≤ 10 | ✓非CI |
| b8b2120 | `getQuoteTimeLabel` | 报价落后时没显示拉取时间 | 显示「拉取」⇔ 落后超过 5 分钟；输入非法不抛异常 | ✓CI |
| 1d9b8ec (A\*) | `getUsMarketSession` | 节假日显示开盘 | 节假日 → closed；与 worker `usMarketSessionAt` 做差分测试结果一致 | ✗ |
| 4f1a68a | `usMarketSessionAt`/`normalizeSchwabQuote` | session 恒为 unknown | isExtended ⇔ session 属于延长时段 | ✓非CI |
| 40f003d | `usMarketSessionForQuoteTime` | 收盘价被划到下一个 session | 收盘后 60 秒内仍归入刚结束的 session | ✓非CI |
| 6ee46eb | `normalizeSchwabQuote` | 夜盘成交被忽略 | 取 tradeTime 较新的节点 | ✓非CI |
| 601d379 (A\*) | `isUsMarketDataActive` | 夜盘不刷新 | 返回 true ⇔ session ≠ closed | ✗ |
| b4cebb7 | `monthlyReminderCandidate` | 日期基准错了 | 每个月恰好发送一次 | ✓CI |
| 88bb0fe/c159ebb (A\*) | `pctFromV7` | 用阈值启发式判断要不要除以 100 | 一律 x/100（线性）；ticker 规范化幂等 | ✗ |
| 7ac0e13 (A\*) | `historySeriesToSnapshot` | 回填后报价没刷新 | 快照与输入顺序无关，取日期最大的点 | ✗ |
| 00f72a2 | `historyCacheKey` | 缓存 key 不含 provider | provider 不同 ⇒ key 不同 | ✓非CI |
| bb09267 (A\*) | etfHoldings `parseWeight` | 输出双重 % | 输入带不带 % 解析结果一样；输出不含 "%%" | ✓非CI |
| 8bec7d9 | ibkr ACTION_ALIASES | 中文动作没映射 | 别名变换大小写和空白后仍能映射 | ✓非CI |
| d3fdcbb | `dropInternalTransfers` | 内部互转被当成外部现金流 | 加入内部转账对后，外部流量和期末现金不变 | ✓非CI |
| 1bf8db3 | 同上 + .ST | 误配对；已记账的一腿被丢；SEK 代码没加后缀 | 只配对内部描述的行；import_key 保持稳定 | ✓非CI |
| 24efb9c | Stockholm 现金事件 | 股息和预扣税没加 .ST | 同一 symbol 的交易和现金事件 ticker 一致 | ✓非CI |
| 3cd32c2 | FX Translations | 估值调整进了现金 | 加任意 FX translation 行，期末现金不变 | ✓非CI |
| 0cd25ea | `decimalDivide`/`parseIbkrDecimal` | 科学计数法、括号负数解析错；除法舍入错 | 与 BigInt 参考实现一致；符号对称 | ✓非CI |
| d11433d | `withStatementAnchor` | 重叠导入重复计入 FX | 幂等；锚定后期初现金 = 报表值 | ✓非CI |
| ea1f24d | `buildPreviewReconciliation` | 年中开始的文件对账时出现负值 | 分段导入 ≡ 一次性导入 | ✓非CI |
| a3998a2 | schwabLedger | MoneyLink Deposit 被忽略 | 类型由金额符号决定；ignore 行不改变现金 | ✓非CI |
| ea8f44e | `normalizePortfolioTicker` | 没剥掉交易所前缀 | EXCH:SYM → SYM；幂等 | ✓非CI |
| 56a068a | `buildSchwabEtfCashPlan` | 现金暂时为负直接报错 | 只给 warning，日期取现金最低的那天 | ✓非CI |
| a459e9f | Schwab reset 计划 | reset 没整体替换 | reset_all：removed = existing；append 时新旧 key 不相交 | ✓非CI |
| 8600530 (A\*) | `isMissingRpc` | 404 没被识别 | 错误码或状态码命中 ⇔ true | ✗ |
| 6326b13 (A\*) | `downsampleChartRows` | 点数超限、首尾丢失 | 长度 ≤ max；首尾保留；索引严格递增 | ✗ |

## 4. 共享不变量分组（12 组覆盖 42 项）

1. **P-持仓守恒**：f684cf0, 9f1233f, 95274ea, ca82328, 395400e
2. **P-收益中性与尺度不变**：57ade32, 69e6978, 32fa310, 826d9b1, 95274ea
3. **P-因果性与排除等价**：5a119a3, b8cf63f
4. **P-时区与交易日**：f420a25, b4cebb7, 1d9b8ec
5. **P-交易时段一致性**（以前端与 worker 的差分测试为核心）：4f1a68a, 40f003d, 6ee46eb, 601d379, 1d9b8ec
6. **P-导入行序无关与幂等**：1bf8db3, d3fdcbb, 24efb9c, d11433d, ea1f24d
7. **P-现金守恒**：3cd32c2, d3fdcbb, 1bf8db3, a3998a2, ea1f24d
8. **P-十进制参考实现**：0cd25ea
9. **P-金额符号与币种**：30b9e9d, 395400e, 7780f68
10. **P-分页与批次覆盖**：4f37e44, fcdd9f5
11. **P-规范化幂等**：8bec7d9, ea8f44e, c159ebb, a3998a2
12. **P-展示小工具**：b8b2120, 00f72a2, bb09267, 6326b13, 8600530, 88bb0fe

## 5. 不写 fast-check 性质测试的 B / C / D 类

- **B（26）**：5313860, 8d1d710, 28a8557, 61def4e, d02eeb7, 67d9a56, de980a1, a5e4aab, 70c075f, 17db971, e4d5ffb, 34e21d4, a58b831, e80ec21, 88bc5f9, 72606a0, 7564f6c, 36edd37, a8cd421, ba63d59, 2bb350b, 9b500cb, 4fdb9ae, 24b2c9b, e8fce80, af73a4e。
  - 只能在本地 Supabase 上测，或者靠现有的静态扫描。
  - 要做性质测试，唯一可行的办法是把 TS 引擎当作差分 oracle，和 DB 的 RPC 结果对比，需要一个开发库。
- **C（22）**：9121fd6, ba54ce3, d462d36, 6dd71b8, 621be96, dc3433b, a6a1883, ffb6128, 4b21b4b, c0b64dc, d43352a, 1c1d819, c38996a, 81dff51, c21b95e, 605caa1, 14f0ada, 132f67f, 81467b0, f4f5411, 168351d, 9286d22。
- **D（9）**：47079e2, f9a3ae0, 7b981f5, 9b51b04, 82720c3, 001b686, c8c309e, 50057ee, ae39fd6。

## 6. 建议顺序

1. 在 devDependency 里装 fast-check，加 `test:properties` 并接进 CI。同时把 `test:portfolio-import`、`test:ibkr-ytd`、`test:csv-import`、`test:schwab` 补进 CI。
2. 先写 P1、P6、P7、P2，再写 P4、P5、P8、P10、P11。
3. A\* 类需要先抽纯函数或补 export，这是代码改动。
4. 死代码（`buildAccountValueHistory`、`computeTwr`、`inferTradeFundingFlows`）先决定删还是留，再决定要不要写测试。
