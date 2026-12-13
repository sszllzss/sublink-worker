# Sub-Store 融合：第一阶段

本阶段接通「Sub-Store 处理订阅 → 节点适配 → Sublink 完整 Clash 配置」，保留账号、聚合器、手工节点、优选 IP、规则和旧输出链接。Sub-Store 管理其订阅与组合订阅，Sublink 只保存资源链接和最近一次有效节点快照，不反向修改 Sub-Store 数据。

## 使用已有 Sub-Store

1. 在 Sub-Store 中创建单条订阅或组合订阅，配置过滤、重命名等处理步骤。
2. 生成允许输出 JSON 的分享链接。也支持自用实例的下载链接。不要使用 `/api/collections` 等管理接口地址。
3. 打开 Sublink 的 `/agg`，登录并新建或编辑聚合器。
4. 在「机场订阅」中添加来源，把「来源类型」改为 **Sub-Store**，粘贴链接。可配置独立名称、前缀和 User-Agent。
5. 点击「获取名称/前缀」验证读取，保存后手动刷新。需要时，在同一聚合器中添加手工节点组和优选 IP 组。
6. 使用原有 `/agg/:id/clash` 输出链接，得到包含策略组、规则、DNS 和节点的完整配置。

支持以下路径，前面可以包含实例的自定义私有路径：

```text
https://example.com/private/share/col/组合名称?token=...
https://example.com/private/share/sub/订阅名称?token=...
https://example.com/private/download/collection/组合名称
https://example.com/private/download/订阅名称
```

适配器保留分享 token，移除路径末尾的客户端格式以及冲突的 `platform`、`produceType` 参数，强制 `target=JSON` 和 `ignoreFailedRemoteSub=disabled`。因此完整执行 Sub-Store 已配置的处理链，再读取节点结果；组合内的远程订阅失败时，要求 Sub-Store 返回错误，而非返回缺少失败来源的列表。

分享 token 必须允许 JSON 输出，分享内容应为未加密的节点数组。返回 HTML、加密文本、错误对象或空列表会被视为失败。节点来源信息仅用于 Sublink 分组，不写入 Clash 节点参数。

## Docker 同机部署

已有 Sub-Store 时无需启动第二份实例。需要一起部署时：

```powershell
Copy-Item .env.sub-store.example .env.sub-store
# 编辑 .env.sub-store，把 SUB_STORE_BACKEND_PATH 换成自己的随机路径。
docker compose --env-file .env.sub-store -f docker-compose.yml -f docker-compose.sub-store.yml up --build -d
```

Sub-Store 前端在宿主机 `http://127.0.0.1:3001`，数据保存在独立的 `sub-store-data` 卷。Sublink 容器读取 Sub-Store 时，应使用 Docker 服务名而非容器内的 localhost，例如：

```text
http://sub-store:3001/你的私有路径/download/collection/你的组合名称
```

浏览器管理 Sub-Store 时使用宿主机地址。可用「获取名称/前缀」确认所选链接可从 Sublink 容器访问。前端生成的 localhost 链接要相应替换主机名和端口，保留路径与 token。通过远程域名访问时，应同步设置 `SUB_STORE_CORS_ALLOWED_ORIGINS` 为实际前端 origin。

Compose 使用官方文档指向的 `xream/sub-store` 镜像；`latest` 只作为初次验证的默认值。确认可用后，把 `.env.sub-store` 中的 `SUB_STORE_IMAGE` 固定为已验证 tag 或 digest，并记录版本，避免两个项目同时滚动升级。此覆盖文件不发布裸后端的 3000 端口。

参考：[Sub-Store 官方安装文档](https://sub-store-org.github.io/doc/guide/installation)、[官方文档指向的镜像说明](https://hub.docker.com/r/xream/sub-store)。

## API

现有创建和更新聚合器的 API 增加一种来源类型，原有来源无需迁移：

```json
{
  "name": "Sub-Store 组合",
  "airportSources": [
    {
      "type": "sub-store",
      "url": "https://example.com/share/col/MyCollection?token=YOUR_TOKEN",
      "prefix": "Sub",
      "name": "我的组合",
      "userAgent": "clash.meta"
    }
  ]
}
```

沿用原有会话 cookie 调用 `POST /api/aggregators` 或 `PUT /api/aggregators/:id`；用 `POST /api/aggregators/:id/refresh` 刷新。`POST /api/aggregators/resolve-airport-meta` 可接收上面的单个来源对象。来源链接按用户原有聚合器归属保存，不配置所有用户共用的 Sub-Store 管理凭证。

## Snell V6

把 Throne 明文链接或小火箭 Base64 链接直接粘贴到 Sublink 转换页或聚合器的手工节点组。两种格式都要带 `version=6`。下面的示例仅用于测试格式。

```text
snell://example-snell-secret@192.0.2.1:11184?version=6&reuse=true&mode=default#Demo
```

小火箭链接的主体是 `chacha20-ietf-poly1305:密码@地址:端口` 的 Base64。明文链接中的特殊字符需要按 URI 编码。密码按 UTF-8 计算为 12 至 255 字节。支持 `reuse`、`tfo` 和 `udp` 的布尔或 0/1 写法，`mode` 可选 `default`、`unshaped` 和 `unsafe-raw`，需与服务端一致。

如果上游 Sub-Store 版本无法识别 Snell 分享链接，可以在本地订阅中使用以下 YAML，再把单条订阅或组合的分享链接添加为 Sublink 的 Sub-Store 来源。

```yaml
proxies:
  - {name: Demo, type: snell, server: 192.0.2.1, port: 11184, psk: example-snell-secret, version: 6, mode: default, reuse: true, udp: true, tfo: true}
```

| 输出 | 使用说明 |
| --- | --- |
| `/clash` | 使用支持 [Snell V6 的 Mihomo](https://wiki.metacubex.one/config/proxies/snell/) 内核，旧版 Clash 不适用。 |
| `/surge` | [Surge iOS 5.20.0 或 Mac 6.7.0 起](https://manual.nssurge.com/policies/snell.html)支持 V6，[UDP 由客户端自动处理](https://manual.nssurge.com/policies/udp.html)。 |
| `/singbox` | 使用 [sing-box 1.14.0 或更新版本](https://github.com/SagerNet/sing-box/blob/v1.14.0/docs/configuration/outbound/snell.md)。显式指定旧版本或识别到旧版客户端时跳过 Snell。 |
| `/xray` | 返回 Base64 分享链接列表。可附加 `snell_format=throne` 或 `snell_format=shadowrocket`，也会识别这两个客户端的 User-Agent。该接口不提供 Xray 内核的 Snell 出站。 |

聚合器对应的路径为 `/agg/:id/clash`、`/agg/:id/surge`、`/agg/:id/singbox` 和 `/agg/:id/xray`。例如小火箭可使用 `/agg/:id/xray?snell_format=shadowrocket`。未选择格式且未识别到客户端时，保留原始 URI，结构化节点默认生成 Throne 链接。

## 支持范围与失败行为

当前节点适配覆盖 SS、VMess、VLESS、Trojan、Hysteria2、TUIC、AnyTLS、普通 SOCKS5 和 Snell V6。VMess 支持 TCP/WS/HTTP/H2/gRPC，VLESS 支持 TCP/WS/gRPC/XHTTP，Trojan 支持 TCP/WS/gRPC。

重点覆盖 TLS/SNI、Reality 公钥和 short-id、客户端指纹、ALPN、UDP、常见传输参数、SS 插件、TUIC 拥塞控制、HY2 混淆和 XHTTP 下载设置。未知协议、不支持的传输、链式代理、已启用的 smux、ECH 和 SOCKS over TLS 等会明确报错。适配器不承诺支持 Sub-Store 所有扩展字段；新增字段应先增加映射与回归测试，再用于正式订阅。

沿用仓库现有回归约束：普通 Trojan 的 Clash 输出不启用客户端指纹；因此 Sub-Store 来源中明确要求该参数的普通 Trojan 节点会报错，避免悄悄改变握手行为。VLESS、VMess、AnyTLS 的已支持指纹映射和 Trojan Reality 仍按各自构建器处理。

HTTP 错误、超时、解析错误、空列表或不支持的节点均使整个 Sub-Store 来源刷新失败，保留该来源上一份有效缓存；同一聚合器中的其他成功来源照常更新。单个请求有 15 秒超时，并在超时时取消 fetch。新日志中的 Sub-Store 错误不打印完整资源链接、token 或上游响应正文。

本阶段主要验收完整 Clash 输出。其他格式仍通过现有构建器输出，其协议和字段限制继续适用，不能据此推断新增协议已经支持所有客户端。

## 验证

```text
npm run test:node
npm test -- --run
npm run build:node
npm run build
```

Node 和 Workers 使用相同测试用例，Node 配置不替代 Workers 运行时验收。Sub-Store 测试覆盖下载接口约定、字段映射、来源编辑、手动/定时刷新、失败缓存和通过真实 Hono 路由生成完整 Clash 配置；上游 HTTP 在测试中使用可控响应，不代表真实机场连通性测试。

使用真实 Sub-Store 官方发布包进行可重复的本地验收：

```text
npm run test:sub-store -- /path/to/sub-store.bundle.js
```

脚本在临时数据目录启动仅监听 loopback 的后端，创建合成订阅和组合，执行 Sub-Store 正则重命名，再通过 Sublink 账号/聚合器/Clash 路由验证完整输出，最后关闭后端验证缓存保留。完成后自动清理临时进程和数据，不接触现有 Sub-Store 实例。

本阶段已使用官方 **2.44.1** 发布包完成上述验证：[发布包](https://github.com/sub-store-org/Sub-Store/releases/download/2.44.1/sub-store.bundle.js)。包的 SHA-256 为 `4cc7e39bfff92ef7b31334840b5d135857948bec3025f92d531c969b0a60e933`。这验证了后端处理与配置生成，不代表真实机场或代理连接已测通。

## 后续迁移边界

1. 固定本阶段版本，在自用 Sub-Store 和真实客户端上验证样本；升级上游时复跑接口约定测试。
2. 建立旧聚合器到 Sub-Store 订阅/组合的显式映射和可重复执行的迁移工具，保留旧 ID、旧链接与快照；先导出备份，再逐个切换，避免双向写入。
3. 以独立的 Sub-Store 前端仓库增加优选 IP、分流模板和聚合来源状态界面。多用户模式需设计后端资源所有权，不能只用组合名称隔离用户。
4. 评估把节点输出交给 Sub-Store 各客户端 producer，Sublink 构建器只负责完整配置组装，逐步减少重复协议实现。

当前通过 HTTP 接口协作，没有复制 Sub-Store 实现代码。后续若迁入或修改其后端/前端代码，需要分别遵守其许可证，并保留 Sublink 原有 MIT 版权声明。[Sub-Store 后端许可证](https://github.com/sub-store-org/Sub-Store/blob/master/LICENSE)、[前端仓库](https://github.com/sub-store-org/Sub-Store-Front-End)。
