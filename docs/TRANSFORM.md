# 转换引擎（Transform Engine）

订阅转换解决的是「节点 → 客户端」的翻译，但真实需求通常还多三层：

1. **源里没有规则**——base64 链接订阅只装节点，规则是客户端侧概念，无处可插；
2. **源里有规则但不能改**——机场的 `rules` 是别人的，想加一条内网直连只能整份重写；
3. **组结构不可控**——节点名由机场决定，想按「地区 × 协议 × 倍率」重新编组只能手工抄。

转换引擎把这三种操作抽成一个与目标客户端无关的管线。

## 架构

```
客户端配置 --toIR--> IR --(规则 / 分组 / 节点)--> IR --fromIR--> 客户端配置
```

IR 里只有三样东西：

- `proxies`：`{ name, type, raw }`
- `groups`：`{ name, type, members, options }`
- `rules`：`{ terms: [{type, value}], target, params }`，外加 `final`（不是规则，而是收口目标）

`MATCH` 被单独建模成 `final`：Clash/Surge 里它是一条规则，sing-box 里它是 `route.final`，放进规则列表就必然要为目标做特例，抽出来两边都干净。

规则手术因此只写一遍，各目标只负责方言：

| 目标 | 规则形态 | 分组形态 | 收口 |
|---|---|---|---|
| Clash / mihomo | 字符串 `TYPE,payload,target` | `proxy-groups` | 末尾 `MATCH,target` |
| sing-box | 对象 `{domain_suffix:[…], outbound}` | `outbounds` 里的 selector / urltest | `route.final` |
| Surge | INI 文本 `TYPE,payload,target` | `[Proxy Group]` 行 | 末尾 `FINAL,target` |
| Xray | 无 —— `/xray` 输出的是分享链接列表，没有规则/分组模型，带 `transform` 直接 400 | | |

## 参数

`GET /clash?...&transform=<URL 编码 JSON>`
`GET /singbox?...&transform=<URL 编码 JSON>`
`GET /surge?...&transform=<URL 编码 JSON>`

| 段 | 字段 | 说明 |
|---|---|---|
| `proxies` | `include` / `exclude` | 正则，作用于节点名 |
| | `rename` | `[{match, replace}]` |
| | `dedupe` | 结构化去重 |
| `groups` | `replace` | `true` 时整体替换原组 |
| | `dimensions` | `region` / `protocol` / `tier` 任意组合 |
| | `leaf.name` | 叶子组命名，支持 `{region}` `{protocol}` `{tier}` |
| | `templates` | 父组；`members` 支持 `<all>` `<leaf>` `<existing>` `<region:HK>` `<protocol:vless>` |
| | `fallback` | 目标悬空时的兜底组 |
| | `remap` | 旧名 → 新目标的显式别名 |
| `rules` | `prepend` / `append` | Clash 方言字符串，内部统一转换 |
| | `rewrite` | `[{match:{type,value,target}, target?, params?}]` |
| | `drop` | 同 matcher 结构 |
| | `dedupe` | 默认开启 |
| | `ensureMatch` | 收口目标（Clash 写 MATCH，sing-box 写 route.final） |
| `rule-providers` | — | 仅 Clash：浅合并，并登记为已知规则集 |

`match` 的每个字段都是正则，`type` 可传数组。

## 示例

```json
{
  "proxies": { "exclude": "剩余流量|到期|重置", "dedupe": true },
  "groups": {
    "replace": true,
    "dimensions": ["region", "protocol"],
    "leaf": { "name": "{region} · {protocol}" },
    "templates": [
      { "name": "🚀 节点选择", "type": "select", "members": ["<leaf>", "DIRECT"] },
      { "name": "⚡ 自动选择", "type": "url-test", "members": ["<all>"], "interval": 300 }
    ],
    "fallback": "🚀 节点选择"
  },
  "rules": {
    "prepend": ["DOMAIN-SUFFIX,corp.example.com,DIRECT"],
    "append":  ["IP-CIDR,10.0.0.0/8,DIRECT,no-resolve"],
    "ensureMatch": "🚀 节点选择"
  }
}
```

同一份 spec 打到 `/clash` 与 `/singbox`，输出分别是：

```yaml
rules:
  - DOMAIN-SUFFIX,corp.example.com,DIRECT
  - ...
  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve
  - MATCH,🚀 节点选择
```

```json
{ "route": { "final": "🚀 节点选择", "rules": [
    { "domain_suffix": ["corp.example.com"], "outbound": "DIRECT" },
    { "ip_cidr": ["10.0.0.0/8"], "outbound": "DIRECT" } ] } }
```

## raw 模式：保留订阅方的原始配置

默认路径是「解析节点 → 重新生成配置」，订阅方自带的分组和规则集不会保留。要保留它们，加 `raw=1`：

```
/clash?config=<订阅>&transform=<spec>&raw=1
```

此时服务端以 Clash UA 取回订阅方的 YAML，**只在其上执行 transform**，其余原样返回。

同一份订阅的实测对比：

| 模式 | 节点 | 分组 | 规则 | 首条规则 |
|---|---|---|---|---|
| 默认（重新生成） | 37 | 6 | 7 | 自定义那条 |
| `raw=1`（原始配置） | 51 | 12 | **3386** | `DOMAIN,pincht.sbs,DIRECT` |
| `raw=1` + 追加一条 | 51 | 12 | **3387** | `DOMAIN-SUFFIX,hinswu.top,DIRECT` |

`raw=1` 下 `selectedRules` / `customRules` / `include_auto_select` 都不生效——那些是「重新生成」的参数。上游若返回 base64 而不是 YAML，会明确返回 400，不会静默降级成另一种配置。

界面里是转换引擎卡片顶部那个勾选框：**保留订阅原始配置（只改规则）**。

## 只追加，不改动原有配置

大多数时候想要的只是「加一条规则」，不是换一套分组。空着「分组重组」不填，引擎就只做追加：

```json
{ "rules": { "prepend": ["DOMAIN-SUFFIX,hinswu.top,DIRECT"] } }
```

实测同一份订阅，前后对比：

```
节点   base 40 | new 40 | 完全一致 True
分组   base 12 | new 12 | 完全一致 True
规则   base 6  | new 7  | 新增 DOMAIN-SUFFIX,hinswu.top,DIRECT
其余规则逐条一致 True
```

三条保证：

1. **不去重**。`rules.dedupe` 默认关闭——引擎动的是别人的规则表，没被要求就不该删行。要显式开启才去重。
2. **不改组**。没有 `groups` 段就不会碰 `proxy-groups`，原组的名字、顺序、成员逐字节保留。
3. **不重映射**。目标组仍然存在时，`remap` 不会触发；只有整组被替换、目标消失时才会介入。

界面里对应的是：只填「规则追加」，分组重组全部留空；顶部多了一个 **仅追加一条** 预设，一键填出上面那份 spec。

## 目标重映射

`groups.replace: true` 之后旧组名消失，原规则会指向不存在的组。处理顺序：

1. 仍存在 → 保留；
2. `groups.remap` 显式别名；
3. 名字含 `拦截/广告/block/reject` → `REJECT`；
4. 名字含 `直连/国内/local/私有/china/cn` → `DIRECT`；
5. 否则 → `groups.fallback`。

第 3、4 条不是装饰：整份替换后把「国内服务」一律兜底到代理组，等于把国内流量全送进代理，属于功能性事故。

## 目标方言差异（已处理）

| 差异 | 处理 |
|---|---|
| sing-box `urltest.interval` 只接受时长字符串 | 数字秒自动转 `"300s"` |
| sing-box 没有保留名 `DIRECT`/`REJECT` | 按 outbound `type: direct/block` 的 tag 解析 |
| sing-box group 与 proxy 同处 `outbounds` | 往返时按 `type` 分流，特殊 outbound 只保留一份 |
| 重复 tag 会让 sing-box 拒绝启动 | 去重并计数告警 |
| sing-box 规则集必须事先声明 | 引用未声明的 `RULE-SET` 直接丢弃并告警 |
| Clash `no-resolve` 在 sing-box 无对应 | 丢弃参数（sing-box 自行决定解析） |
| Surge 是 INI 文本，不是对象 | 只替换 `[Proxy]`/`[Proxy Group]`/`[Rule]` 三段，其余段落原样保留 |
| Surge 的 `RULE-SET` 值是 URL 而非名字 | 跳过规则集存在性校验（`ruleSetNames = null`） |
| Surge 不支持 VLESS | 节点由 Surge builder 自己筛掉，引擎不做补偿 |
| Surge 的 `FINAL` 必须在最后 | 由 `final` 统一收口，与 Clash 的 MATCH 同源 |

## Web 界面

首页「高级选项」里多了一块**转换引擎**编辑区，默认是**表单视图**（JSON 视图作为逃生口保留，两边可互相转换）：

| 分组 | 控件 |
|---|---|
| 节点处理 | 只保留 / 排除（正则）、合并端点相同的节点 |
| 分组重组 | 替换原分组、维度勾选（地区 / 协议 / 倍率）、子组模板、主选择组 / 自动测速组 / 兜底组命名 |
| 规则追加 | 插到最前、追加到末尾（每条一行）、`MATCH` 目标 |
| 规则重写 | 类型 + 匹配值（正则）+ 目标组，可增删多行 |
| 规则丢弃 | 类型 + 匹配值，可增删多行 |

表单默认是**中性**的：没填的部分不会出现在 spec 里（所以一上手不会莫名改掉你的节点）；点「填入示例」会填出一套可直接用的配置。

JSON 视图里手写、而表单没有建模的键（例如 `rule-providers`）会被原样保留，切回表单不会丢。

右下角实时显示**将生成的拓扑**（`39 节点 · 18 组 · 7 规则 · 5 条告警`）。
生成链接时它会 `POST /transform` 换回 `transformId` 再拼进 `/clash`、`/singbox`、`/surge` 三个链接——所以 spec 再长也不占 URL；`/xray` 不带该参数（它没有规则模型）。

预览走 `GET /clash?...&preview=1`，服务端跑**同一条管线**后只回 `{proxies, groups, rules, warnings}`，不在浏览器里复刻引擎——复刻出来的数字一周后就会和真实输出对不上。

预览会真的去拉一次订阅，输入是远端 URL 时前端做了 700ms 防抖；生产部署建议在 nginx 侧对 `/clash` 开 `proxy_cache`。

## 长配置：transformId

`transform` 走 query，spec 一大就撞 URL 长度上限。存一份、用 id 引用：

```bash
curl -X POST https://sub.example.com/transform \
  -H 'content-type: application/json' \
  -d '{"spec":{"proxies":{"exclude":"剩余流量"},"rules":{"ensureMatch":"PROXY"}}}'
# → {"transformId":"transform_sQ3sofYI","hint":"append &transformId=... to /clash"}

curl 'https://sub.example.com/clash?config=<订阅>&transformId=transform_sQ3sofYI'
```

- id 形如 `transform_XXXXXXXX`，**前缀、字符集、长度都严格校验**：`getConfigById` 是按 key 直读的，不限制前缀就能用它读走别人存的 base config。
- 非法 id → 400，不存在/已过期 → 400。
- 单份 spec 上限 256 KB。
- 三个端点（`/clash`、`/singbox`、`/surge`）都支持 `transformId`；`transform` 与 `transformId` 同时给时前者优先。

## 规则集托管：/ruleset

自定义规则集不必依赖第三方 CDN：

```bash
curl -X POST https://sub.example.com/ruleset \
  -H 'content-type: application/json' \
  -d '{"name":"corp","behavior":"domain","payload":["+.corp.example.com","intranet.example.com"]}'
# → {"rulesetId":"ruleset_xxx","url":"/ruleset/ruleset_xxx",
#    "provider":{"type":"http","behavior":"domain","format":"yaml",...}}
```

把返回的 `provider` 放进 transform 的 `rule-providers`，再用 `RULE-SET,corp,DIRECT` 引用即可。引擎会把 spec 里声明的 provider 登记为已知规则集，因此不会被「未知规则集」剪枝。

同一份 payload 按扩展名出四种格式，`POST /ruleset` 的响应里直接给全：

| URL | 消费者 | 形态 |
|---|---|---|
| `/ruleset/:id` 或 `.yaml` | mihomo | `payload:` 列表 |
| `/ruleset/:id.conf` | Surge | `DOMAIN-SUFFIX,host` / `IP-CIDR,cidr,no-resolve` 行 |
| `/ruleset/:id.json` | Xray | `{ "domain": ["domain:host"] }` / `{ "ip": [...] }` |
| `/ruleset/:id.txt` | 其他 | 纯值列表 |

```yaml
payload:
  - "+.corp.example.com"
  - "intranet.example.com"
```

```ini
# /ruleset/:id.conf（Surge RULESET 文件，行内不带策略）
DOMAIN-SUFFIX,corp.example.com
DOMAIN-SUFFIX,intranet.example.com
```

未知扩展名返回 400，而不是回落到 YAML——回落会让 `RULE-SET` 拿到一堆解析不了的规则行。

## 限制

- `/xray` 输出的是分享链接列表，没有规则/分组可改，带 `transform` 返回 400。
- `rule-providers` 段仅 Clash 生效；sing-box 的 `rule_set` 由它自己的生成逻辑维护。
- `/ruleset` 只存文本（域名 / CIDR 列表），不生成 `.mrs` 二进制，也不校验条目语义。
- 引擎不下载、不校验规则集内容，只保证引用关系自洽。
