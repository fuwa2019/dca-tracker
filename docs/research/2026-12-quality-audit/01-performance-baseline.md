# 性能基线与瓶颈

日期：2026-12-04。只读审计。测量环境：Apple Silicon 桌面、Node v24.22.2。由子 agent 实测，主 agent 抽查了证据行。

标注：**[实测]** 是本次跑出来的数据；**[估算]** 是推算或读代码得出的。手机 CPU 一般比桌面慢 3–6 倍（估算）。

主 agent 抽查确认的代码事实：

- `fetchAllRows` 按页串行 await（`src/lib/priceBackfill.ts:48-58`）。
- `localData.ts` 在模块顶层 import 数据集，并在顶层执行 `buildEquityHistory`。
- `useLedger` 调用 `buildLedgerSeries` 时没有传 `fxRates`。
- `usePortfolio` 查 transactions 时没有分页。
- quote Worker 先读 snapshot，再查 KV。

## 一、基线

### 生产包 [实测]

`test:release-budget` 通过。首屏 JS 174.9 / 182 KiB gz，剩余约 7 KiB；CSS 11.5 / 14；请求数 8 / 9。

| chunk | gzip | 加载时机 |
|---|---|---|
| react | 53.6 KB | 首屏 |
| supabase-js | 53.6 KB | 首屏 |
| framer-motion | 38.4 KB | 首屏（`MotionConfig`） |
| 入口 index | 27.0 KB | 首屏 |
| recharts | 107.0 KB | dashboard、performance、share 路由 |
| localData（demo 数据集占 33.8 KiB） | 43.2 KB | 生产环境下几乎所有数据路由 |
| transactions | 39.0 KB | /transactions |

各路由合计（gzip）：

| 路由 | 合计 |
|---|---|
| dashboard | 356 KiB |
| performance | 350 KiB |
| share | 339 KiB |
| transactions | 313 KiB |
| login | 179 KiB |

### 计算 [实测，5 次取中位数，单位 ms]

| 函数 | 2000 笔交易 / 30 标的 / 10 年 | 8000 笔 / 5 个外币标的 |
|---|---|---|
| buildLedgerSeries | 19.8 | 39.4（传入 fxRates 后 22.5） |
| 一次报价 tick 的完整重算 | 19.0 | 41.9 |
| simulateQqqmGoal（4000 条路径） | 49.9 | |
| 其余函数（ledger、XIRR、positions、checks） | < 1.1 | |

没有发现真正的 O(n²)。只有一处降级路径：`fxFor` 和 `priceFor` 用 `reverse().find` 查找（`portfolioLedger.ts:426,446`）。因为调用方没传 fxRates，外币标的每天都会走这条路径。

### 测试 [实测]

- 20 个 `test:*` 全部通过，合计 7.6 s。
- CI 等价命令集约 6.5 s，不含 `npm ci`。
- 测试本身已经很快，不值得优化。

## 二、Top 5 瓶颈

1. **价格按 1000 行一页串行拉取**
   - 证据：`priceBackfill.ts:48-58`、`useDailyPrices.ts:37-50,134,146`。
   - 规模 [估算]：30 标的 × 10 年约 79 次串行往返，耗时 8–16 s。
   - 改法：先改成并行分页；最终做一个按 ticker 聚合的 RPC（需要新 migration），再加 IndexedDB 持久化和增量拉取。
   - 风险：中。
2. **生产环境的路由加载了 demo 数据集，并在模块顶层执行计算**
   - 证据：`localData.ts:10,226,275`，被 8 个模块静态 import。
   - 改法：在 `LOCAL_MODE` 分支里动态 import。
   - 收益：每个路由少约 34 KiB gz，主线程少阻塞 20–120 ms。
   - 风险：低。
3. **dashboard 为一条迷你曲线加载整个 recharts（107 KiB gz）**
   - 证据：`WorkbenchDashboard.tsx:15,116-128`。
   - 改法：换成手写 SVG，或者把图表组件单独 lazy 加载。
   - 收益：dashboard 从约 356 KiB 降到约 215 KiB（与第 2 条合计）。
   - 风险：低到中，需要保留可访问性处理。
4. **每次报价 tick（约 30 s 一次）都全量重算 10 年序列和蒙特卡洛**
   - 证据：`useLedger.ts:136-147`、`dashboard/model.ts:180-195`。
   - 耗时：每次 tick 约 70–90 ms [实测]，手机上约 200–450 ms [估算]，会拖累 INP。
   - 改法：报价变化时只更新最后一个点；蒙特卡洛只在输入变化时重跑。
   - 风险：中，需要一个全量计算与增量计算结果逐位相等的快照测试。
5. **Worker 读路径上有串行的 Supabase 往返**
   - 证据：`workers/quote/src/index.ts:437-451`（先读 snapshot 再查 KV），以及 `:913-928`（history 接口串行读写）。
   - 改法：先查 KV；history 的两个读请求并行；写操作放进 `ctx.waitUntil`。
   - 风险：中。

次要问题：

- framer-motion 进了首屏，可以改用 LazyMotion，但涉及 19 处 import。
- `symbolsNeedingBackfill` 每次渲染都要排序。

## 三、"100 倍"的可行性

| 环节 | 现实可达 | 能到 100 倍吗 |
|---|---|---|
| 报价 tick 重算 | 改成增量后 < 0.5 ms | 能 |
| 大组合取价的往返次数 | 从 79 次降到 1 次，回访时 0 次 | 按往返次数算是数十倍 |
| 冷启动序列计算 | 3–5 倍 | 不能 |
| 首访 JS | 约 1.7 倍 | 不能 |
| Worker 单次请求 | 2–3 倍 | 不能 |
| 测试套件 | 已经很快 | 不必优化 |

端到端"页面快 100 倍"不现实。现实目标有两个：

- 冷启动后首屏数据可见的时间缩短 2–5 倍，大组合可能更多。
- 回访靠数据持久化做到接近瞬时。

## 四、顺带发现的正确性疑点（需要核实）

- `useLedger.ts:138` 和 `workers/quote/src/ledgerPerformance.ts:132` 都没有传 `fxRates`。外币标的（例如 .ST/SEK）因此全部按成交当天的汇率估值。
- `usePortfolio.ts` 查 transactions 和 cashflows 时没有分页。如果 PostgREST 的 `max_rows` 是默认的 1000，交易超过 1000 笔后会被**静默截断**。这个配置要去 Supabase 控制台核实。

## 未测

- 真实浏览器下的 LCP / INP。
- 真实的 Supabase 往返时延。
- 生产环境的 `max_rows` 配置。
