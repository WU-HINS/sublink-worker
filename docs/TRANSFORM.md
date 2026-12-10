# 转换引擎（Transform Engine）

订阅转换解决的是「节点 → 客户端」的翻译，但真实需求通常还多三层：

1. **源里没有规则**——base64 链接订阅只装节点，规则是客户端侧概念，无处可插；
2. **源里有规则但不能改**——机场的 `rules` 是别人的，想加一条内网直连只能整份重写；
3. **组结构不可控**——节点名由机场决定，想按「地区 × 协议 × 倍率」重新编组只能手工抄。

转换引擎在**成品配置对象**上做后处理，不碰解析、不碰协议，因此对任何输入格式都成立。

## 设计

管线固定五阶段，顺序不可调（后一阶段依赖前一阶段的产物）：

```
proxies → groups → rules → rule-providers → 引用校验
```

- **proxies**：按正则过滤、重命名、结构化去重（只差标签的节点视为同一端点）
- **groups**：多维重组，叶子组由维度笛卡尔积生成，父组由模板声明
- **rules**：重写 → 丢弃 → 目标重映射 → 前置/追加 → 去重 → 钉住 MATCH
- **rule-providers**：浅合并，已有键不被覆盖
- **引用校验**：删除悬空引用；规则指向不存在的组时按语义兜底，绝不静默留下死引用

## 参数

`GET /clash?...&transform=<URL 编码的 JSON>`

| 段 | 字段 | 说明 |
|---|---|---|
| `proxies` | `include` / `exclude` | 正则，作用于节点名 |
| | `rename` | `[{match, replace}]`，正则替换 |
| | `dedupe` | 结构化去重，默认关闭 |
| `groups` | `replace` | `true` 时用生成结果整体替换原组 |
| | `dimensions` | `region` / `protocol` / `tier` 的任意组合 |
| | `leaf.name` | 叶子组命名模板，支持 `{region}` `{protocol}` `{tier}` |
| | `templates` | 父组；`members` 支持 `<all>` `<leaf>` `<existing>` `<region:HK>` `<protocol:vless>` |
| | `fallback` | 规则目标悬空时的兜底组 |
| | `remap` | 旧组名 → 新目标 的显式别名，优先级最高 |
| `rules` | `prepend` / `append` | 规则字符串数组 |
| | `rewrite` | `[{match:{type,value,target,raw}, target?, params?}]` |
| | `drop` | 同 matcher 结构 |
| | `dedupe` | 默认开启 |
| | `ensureMatch` | 把 `MATCH` 钉到最后一行的目标 |
| `rule-providers` | — | 浅合并进 `rule-providers` |

`match` 的每个字段都是正则（`type` 可传数组），因此 `value` 写 `\\.example\\.com$` 这类锚点最稳。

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
      { "name": "⚡ 自动选择", "type": "url-test", "members": ["<all>"], "interval": 300 },
      { "name": "🐟 漏网之鱼", "type": "select", "members": ["🚀 节点选择", "DIRECT"] }
    ],
    "fallback": "🚀 节点选择"
  },
  "rules": {
    "prepend": ["DOMAIN-SUFFIX,corp.example.com,DIRECT"],
    "append": ["IP-CIDR,10.0.0.0/8,DIRECT,no-resolve"],
    "rewrite": [{ "match": { "type": "GEOIP", "value": "^CN$" }, "target": "DIRECT" }],
    "ensureMatch": "🐟 漏网之鱼"
  }
}
```

生成的组：

```
🚀 节点选择 / ⚡ 自动选择 / 🐟 漏网之鱼
HK 香港 · vless      HK 香港 · hysteria2
US 美国 · vless      US 美国 · hysteria2
...
```

## 目标重映射

`groups.replace: true` 之后旧组名全部消失，原规则会指向不存在的组。引擎按下面顺序处理：

1. 仍存在的目标 → 原样保留；
2. `groups.remap` 显式别名 → 使用；
3. 名字含 `拦截/广告/block/reject` → `REJECT`；
4. 名字含 `直连/国内/local/私有/china/cn` → `DIRECT`；
5. 其余 → `groups.fallback`。

第 3、4 条不是装饰：整份替换组后若把「国内服务」一律兜底到代理组，国内流量会被送进代理，属于功能性事故。

## 限制

- 目前仅接入 `target=clash`；sing-box 的规则是对象而非字符串，需要独立适配器。
- `rule-providers` 只合并不生成，规则集文件仍需自行托管。
- 引擎不下载、不验证规则集内容，只保证引用关系自洽。
