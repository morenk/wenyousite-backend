# API 合同变更

## 5.47.0-dev.20261229.1

- 增加本人私有的楼层收藏读写和分页接口，不改变主题与动态收藏。首页为登录用户补充玩家和整帖订阅标记。
- 通知可选未读过滤。已接受私聊支持引用、首条未读 ID 与正向含锚点分页，默认兼容旧版请求。
- 新增收藏表与可空消息关联，不迁移旧消息内容。详见[阅读和消息契约](../docs/api-contract.md#阅读和消息)。

## 5.46.0-dev.20261217.1

- 帖子导出新增 `format=HTML`，始终返回 ZIP；省略格式仍为 BOTH（仅 Markdown + TXT），所有旧选项保留。新 Web / Mobile 入口统一“导出帖子”，默认显式 HTML，常驻只选 HTML / TXT / Markdown。
- 图片上限新增 HTTP 413 / `THREAD_EXPORT_MEDIA_LIMIT`（41301），仅此错误提示不含图片重试；正文/条数上限仍为普通 413，禁止把所有 413 视作图片错误。
- HTML 从完整可见正文渲染而非已去对齐 Markdown；TXT 保留代码、字面符号、换行和帖子层级；邀请脱敏、身份显示副本与 v6 源清单语义不变。完整约束见[帖子导出](../docs/thread-export.md)。首个契约提交的 HTML 503 占位已由静态白名单渲染实现解除；未完成验收/合并/批准部署前不可切换公网。

## 5.45.0-dev.20261215.2

- 即时发送的 `payload` 使用开放对象并保留 `title` 字段说明，兼容已有自定义数据。避免 Dart 生成器把内联固定属性与开放对象组合成无法赋值的类型。服务端标题校验、用户响应的强类型标题与来源不变。
- 新增[隔离站务消费样本](../scripts/fixtures/admin-delivery-consumer.json)，由真实 HTTP 投递与维护公告回归核对。用本版提交统一生成 Web、Flutter 客户端。

## 5.45.0-dev.20261215.1

- 系统通知响应补充可选、可空的 `payload.title` 和 `payload.campaignId`。正文保留在 `content`，旧通知可无标题。导航仅使用服务端投影的 `target`。
- 两种预览返回可选的公开主题摘要。通知计划补齐受众、目标、发送状态时间及安全错误提示。即时通知支持按精确用户 ID 搜索，历史可用 `source=DIRECT` 筛选。拒绝空目标名单、残缺跳转和无效筛选，避免错误广播。
- `GET /meta` 可选返回当前有效的维护公告。站点设置局部更新可带 `expectedUpdatedAt`，冲突返回 409。后台、Web、移动端按已提交的同版契约依次接入，无数据库迁移或旧协议清理。

## 5.44.0-dev.20261024.3

- 自动字体样张统一为 zh/ja `温油文字 Aa 0123`、en/other `Wenyou Aa 0123`；仅新建提交或已有家族的新版本重新选择默认值。已有提交、旧失败任务重试和已发布版本保留不可变快照，自定义样张保留。
- HTTP 字段、授权规则和处理参数版本不变；共享 fixtures 与契约元数据兼容更新。Web 管理页空样张回退、Foundation 和 Windows Mobile 同步已提交 fixtures；无需迁移历史数据或重新发布字体。

## 5.44.0-dev.20261024.2

- FontJobDto 新增可选/可空 submissionId，旧手工任务为空，简化任务返回其准确绑定标识。详情、刷新及历史任务重试据此恢复，不依赖最新提交或浏览器会话缓存。HTTP 仍属兼容 5.44；后续运行实现已解除首阶段新操作的 503 占位，不再改变本版 OpenAPI。
- 交付提交/处理去重、服务器授权证据、原声明提取、版本与产物分别复用、管理筛选分页及完整语言组原子排序。迁移保留历史且遇不可靠发布回填时失败；回退须使用理解新 schema/参数版本的兼容二进制，详见字体管理契约。

## 5.44.0-dev.20261024.1

- 新增后台简化提交创建/恢复/处理、固定 20 条的全量筛选管理列表和原子批量顺序保存；原二进制上传增加可选 submissionId，任务增加可选限制原因。新增 40930 提交幂等冲突与 40931 列表游标变化错误。
- 明确服务端上传确认留证、原字体元数据提取、独立处理参数版本、失败重试不重传、最后当前发布版本和历史资源不变语义；共享 fixtures 随此提交供 Web/Foundation 同步。
- 本切片仅提交可编译契约，新增入口和 submissionId 上传暂时 503 关闭；旧流程保持。后续业务/迁移及隔离门禁完成后解除，不能据此提交部署。详见[字体管理契约](../docs/admin-font-management.md)。

## 5.43.0-dev.20261022.3

- 管理审计查询与响应新增八项字体动作及 `TEXT_FONT` 目标类型；字体 HTTP 端点、正文、状态和预算形状保持 .2 协议。Web/Flutter 同步此提交 OpenAPI 后再生成客户端。
- 完成该兼容版本的独立字体 Worker、私有 S3 持久化、管理上传/处理/预览/发布和 28 款幂等导入实现。冷启动能力探测使用已验证发布事实及一次有界存储检查；全部正文写入口应用同一就绪门禁。公网启用和消费者验收仍分别执行原有门禁。

## 5.43.0-dev.20261022.2

- v2 支持宣告须等待固定映射 28 款导入发布就绪；新写另受开关控制。
- 支持 v2 的消费者通过固定映射对旧 v1 应用相同的停用/撤回状态和网关；未知、404 不回退旧 manifest，最后可信状态及已知墓碑规则见共享 legacyRoutingCases。
- 明确旧 v1 公共 URL、缓存和已注册字形无法被新网关立即收回；不删除旧资源或改写正文。

## 5.43.0-dev.20261022.1

- manifest v2 的 family 语法兼容经过校验导入的原 `WYF1-16hex-shard`；保留其 SHA 与 family，v1/v2 共用累计登记，避免先读旧帖再读导入版本时重复注册。增加零新增注册共享夹具，HTTP DTO/路径不变。

- 新增动态字体正文 v2、v1/v2 混合能力协商、单版本描述符、按发布快照分页轻目录及管理员上传/处理/预览/发布契约。旧字体协议和固定运行策略 v2 保留。
- 新运行策略使用独立路径 `/meta/text-fonts/v2/runtime-policy` 和 policyVersion 3；Web 不固定家族数，Mobile 使用 64 MiB/1024 键累计注册输入账本。目录完整信封按 64 KiB 截页。
- 本切片先提交保源协议和 DTO；动态写开关关闭、运行入口 503，待 Worker/持久化/隔离旅程完成。详见[动态字体协议](../docs/dynamic-text-fonts.md)。

## 5.42.0-dev.20261022.1

- 目录更新为 1.2.0：按用户决定从当前可选项、manifest 和发布集合移除小城，保留 28 款全分片字体（中文 12／日文 10／英文 6）。正文 v1 的小城历史身份、旧 schema／资源和授权证据保留；禁止新增，允许历史范围保留／移除。v2 删除原件专属字段，Web 活动家族为 28，Mobile 固定快照实算为 868 个资产／注册键、184,645,488 字节。

- 未发布的字体运行策略 v2 显式增加 `network.timeoutMode="idle-with-total-cap"`、`timeoutMs=15000`、`maxTransferMs=600000`。Web／Mobile 仅在非空正文数据块到达时重置 idle；排队不计时，总时限不能续期。修复大原件持续慢传输却反复在 15 秒被中断的问题。
- 两端按本次 SHA 严格同步新形状；旧 v1 manifest、limits 和 15 秒总超时语义不变。窗口、并发、元数据 64 KiB 流式上限、状态分类均不扩大；见[运行策略](../docs/thread-font-runtime-policy.md)。

## 5.42.0-dev.20261021.1

- 新增公开只读 `/meta/text-fonts/runtime-policy`，运行策略 v2 绑定完整 manifest SHA，旧目录响应、manifest、累计 limits 和原件预算例外原义不变。
- Web 采用 lease/LRU 活动集合与可续用网络窗口；Mobile 采用固定 manifest 的有限唯一注册账本、串行窗口与资源级退避。原件 Web 独立窗口、Mobile 计入普通 24 MiB；文件字节账本不代表 native/RSS 内存上限。详见[运行策略](../docs/thread-font-runtime-policy.md)。

## 5.41.0-dev.20261021.2

- 字体目录 1.1.0 调整为 29 款（中文 13／日文 10／英文 6），新增 `designLanguage`；移除未发布的小薇候选。
- manifest 增加 `deliveryMode` 与仅限小城固定原 TTF 的 `budgetException`，通用预算不变；明确 Apache-2.0 与项目授权路径。目录 1.1.1 补齐怪盗予告黑体，29 款资产均已构建并核验；HTTP／Markdown schema 不变。


## 5.41.0-dev.20261021.1

- 新增主题帖字体 v1 独立能力、字体/颜色组合 span、旧端安全投影与保存覆盖保护。新增错误码 40019–40021，全部正文 DTO 和读取 Vary 同步。
- 新增 17 家族固定目录、来源锁、可复现离线资源构建与跨端共享语料；字体全集不进入客户端包。详见 [字体契约](../docs/markdown-text-font-v1.md)。

## 5.40.0-dev.20261018.1

- 主题详情新增可选 `bookmarkCount` / `subscriberCount`，新后端始终返回未注销账号的真实收藏与官方 THREAD 显式订阅人数，零值返回 0；旧响应缺失表示未知，不回填为 0。
- 权限与写接口不变，匿名正文缓存不缓存这两个总数；新增两个关系查询索引，无历史数据回填。

## 5.39.0-dev.20261017.1

- 合并文本颜色 v1 与音频准入预算并行扩展，保留两端全部字段、读取头及错误码；统一同版本 fixture 元数据。

## 5.38.0-dev.20261017.1

- 音频新签发增加活动名额与UTC日输入预留，HTTP429业务码42901/42902；同mediaId重签/确认不重复计量，成功响应与正文协议不变。

## 5.38.0-dev.20261016.1

- 新增独立文本颜色 v1 能力、读取头和写 DTO；默认关闭新写，旧端安全去色并拒绝覆盖彩色原文。
- 同步受控 Markdown/剪贴板语料及 40016–40018 业务错误码；不改变 Markdown 5 和角色提及 6。

## 5.37.0-dev.20261016.1

新增可选 audioUpload 能力、RICH_CONTENT_AUDIO 用途、durationMs/failureCode 与正文 mediaAudios；普通无 title 链接保留旧端兼容，旧图片/列表/正文不迁移、不删除。详见[正文音频 v1](../docs/audio-upload.md)。

## 5.36.0-dev.20261005.1

RP 身份新增同主题资料楼层引用，可显式设置/解绑，原省略字段保持；当前可读引用与本人原绑定分离，不修改历史快照。新增 rpIdentityProfileSupported 能力、profilePostStatus 状态与独立作者版本；角色和帖子详情禁止缓存复用权限。接口、错误码和 Markdown 版本保持兼容，详见 [资料引用契约](../docs/rp-identity-profile-post.md)。

## 5.35.0-dev.20261005.1

新增平级角色/显式账号提及、可选header/DTO能力、独立新写开关、稳定target与安全旧读/写保护。Markdown激活仍5；账号范围不再默认投影RP，空白编辑器默认ACCOUNT。详见[Markdown6扩展](../docs/markdown-v6-role-mentions.md)。

## 5.34.0-dev.20261005.1

- 新增每账号每主题最多十个 RP 身份集合 CRUD 和按稳定 identityId 的当前身份卡；已有角色迁移为兼容主身份。
- 四创建 DTO 增加可选 identityId；新客户端冻结 ACCOUNT/RP、角色 ID 与 token。旧省略 ID 只选择兼容主身份，原提及源和 Markdown5 不变。
- 新增 RP_IDENTITY_LIMIT=40013；归档释放名额并保留历史/媒体。角色 B 更新不使 A token 失效；新增全空资料拒绝，逐项清空保留不可发表的角色。
- defaultIdentityId 只初始化无草稿编辑器；历史卡按同一角色查询，删除后不显示另一角色。

## 5.33.0-dev.20261005.1

- 新发言支持逐条 identityMode=ACCOUNT/RP；明确账号模式不受 RP token 变化影响，RP 必须有效身份确认。
- 幂等请求冻结 mode，编辑历史发言不切换身份；ThreadDetail 的可选开关去除生成器会提升为必填的 schema default。

## 5.32.0-dev.20261003.1

- 下载文件 GET 兼容增加服务端持久次数限制，默认随机浏览器标识每天 3 次、单 IP 每天 10 次，北京时间日界、跨构建累计。有效 GET 在最后阶段同时预占次数与字节，Range/中断/主动重试不豁免；HEAD 预检但不扣次数，公开 info 仍表示全局可用性。
- 429 增加 `X-Download-Limit-Reason` 与 `Retry-After` 响应契约；可选 `Set-Cookie` 签发第一方随机签名标识。保留所有路径、operationId、DTO、旧 APP 元数据与无 Cookie 直接 HEAD/GET；无有效 Cookie 仅保证 IP 总次数限制，不宣称物理设备唯一。
- 出站 SQLite v1 必须显式离线升级到 v2，保留既有日/月字节与时钟；密钥持久化、轮换宽限、次数保留及回滚边界见 [下载网关](../docs/app-download-gateway.md)。无 Prisma schema 变化，无协议删除。消费者同步固定提交后处理限额原因，旧客户端可按既有 429/Retry-After 兜底。

## 5.31.0-dev.20261003.1

- 合并已发布的讨论定位基线与匿名下载契约，共 238 个操作；下载 DTO、operationId、路径和响应语义与 5.30.0-dev.20261002.2 一致。Web/Mobile 从本版完整 OpenAPI 重新生成，不覆盖讨论窗口与 replyNumber。
- 交付独立网关、持久预算、私有预热、制品位置登记和合成预览；允许仅在发布私有配置中复用现有存储凭据，不改变其云端权限。

## 5.30.0-dev.20261002.2

- 下载 DTO、路径、operationId 与前版一致；HEAD 在 GET 之前注册，兼容主 API 默认 Fastify 自动 HEAD 行为，避免重复路由阻止启动。生成文档方法顺序相应调整。
- 本提交只修正路由注册与机器文档顺序；独立预算、预热、位置登记和合成下载预览随后在同分支交付。

## 5.30.0-dev.20261002.1

- 兼容新增匿名下载信息 `appDownloadsInfo` 与固定构建 GET/HEAD `appDownloadsFile` / `appDownloadsHead`；DTO、Range、状态码与旧 APP metadata 见 [下载网关契约](../docs/app-download-gateway.md)。
- Android meta 的 updateUrl 允许本站固定构建文件 URL；旧源站发布身份与审计原文保留。先兼容网关/发布工具和预热，再切换消费者，关闭 APK 公共读需独立评审。

## 5.30.0-dev.20261001.1

- 兼容新增固定 replyNumber、主楼/楼中楼有界双向窗口及筛选排除专用错误40010，保留旧分页和帖子ID深链。语义见 [讨论定位](../docs/discussion-navigation.md)。

## 5.29.0-dev.20261001.1

- 兼容新增 PUT /threads/{id}/invite-link（threadsEnsureInviteLink），无请求体、200、现有 InviteLinkResponseDto。仅已发布私帖楼主可用，原子取得或首次创建；重复和并发复制不刷新 token。
- 既有 POST 与 threadsCreateInviteLink 保持主动重置语义；旧链接对所有人统一失效，已有成员仍可从帖子入口访问。无迁移、无成员变更或旧接口弃用。
- Web / Windows Mobile 从已提交契约生成客户端；当前邀请入口只保留点击即复制，每次使用 PUT，只有剪贴板失败才就地显示手动复制链接。当前消费端不提供独立标题、常驻说明、重置 UI 或正常态链接正文；接口失败不调用 POST。POST 继续兼容旧客户端重置，其结果不明时不得自动重发，可通过 PUT 取回当前链接。先后端兼容、再消费者，Foundation 仅同步交互说明。
- 本轮邀请入口简化只修订消费文档；HTTP/OpenAPI、operationId、DTO、版本及旧客户端成员规则均保持，不新增迁移或 API 版本。

## 5.28.0-dev.20260929.1

- PostBaseResponseDto 兼容新增可选 nullable date-time `editedAt`，覆盖楼层、内嵌楼中楼、回复分页、详情与编辑响应；历史与未编辑帖子为 null。
- 只在规范化持久正文实际改变的成功编辑事务中写入服务端时间；无改动保存、失败、置顶、删除恢复及发布骰子结算不改变编辑记录。BODY 写入使用相同语义。
- Web / Mobile 楼层与楼中楼有 `editedAt` 时仅显示“编辑于…”及该时间，否则沿用 `createdAt`；时间格式、排序、`updatedAt` 与乐观锁语义不变。先发布兼容后端，再发布消费者；不删除旧字段。

## 5.27.1-dev.20260928.1

- 修正本人、登录公开及游客公开资料的 `_count.following` / `_count.followers`：排除已注销账号，与同一查看者的关系列表使用相同过滤，保留双向拉黑语义和历史关系。
- 字段、类型、接口与权限不变；OpenAPI 补充计数口径及游客最长五分钟缓存说明，按仓库产物版本门禁递增 PATCH。旧游客缓存自然过期生效，不要求生产清缓存。
- 无数据库迁移或字段弃用。Web / Windows Flutter 同步精确提交的契约快照，继续消费刷新后的计数；无需新增补偿请求或 Foundation 包版本。

## 5.27.0-dev.20260927.1

- 新增公开已发布历史/详情，以及后台草稿、revision 编辑、SUPER_ADMIN 确认接口；纯文本 summary/items，OpenAPI 为机器事实源。
- 保留 `/meta` 既有字段；兼容新增端点提升 MINOR 版本；尚未发布说明不公开。API 冲突使用 40900，非法游标 40007。
- 受限发布通道新增只读 `--preflight`、晋级必填 `--notes-revision` 与中断恢复 `--recover`；配置/数据库/TSV 失败补偿，同 build 重试仍校验说明。
- 新增不可变审计分类 MOBILE_RELEASE_UPDATED/MOBILE_RELEASE；移动 coverage 的公开接口为 planned，后台接口不适用移动端，不冒称客户端已实现。


## 5.26.0-dev.20260922.3

- 兼容新增 OptionalAuth 图集读取 `GET /image-gallery`，五种阅读范围、点击锚点、双向签名游标与 source 定位。详见 [图片图集](../docs/image-gallery.md)。
- 新增 40926 IMAGE_GALLERY_NOT_READY，历史索引未就绪不能伪装完整图集；既有 CONFLICT 表示图片锚点或会话正文已改变。
- 新增正文图片位置索引及有界回填工具，原媒体账本、Markdown、上传与 COMPLETED 语义不变。

## 5.25.0-dev.20260922.2

- 管理登录 verify 新增可选布尔 rememberDevice，省略保持原短会话；独立登录 DTO 不改变 step-up 输入。
- 记住设备固定七天有效并跳过短空闲限制，Cookie 与 expiresAt 一致、不滑动续期；短会话及旧会话仍保持原空闲/绝对期限。AdminSession 新列默认 false，迁移不延长旧会话。
- verify/session 既有字段保留，idleMinutes 表示有效策略（短会话默认30、记住设备10080）；管理认证、CSRF、单会话撤销和十分钟高风险确认不变。并发验证串行消费挑战并替换会话。


## 5.25.0-dev.20260922.1

- 兼容新增 DELETE /users/me/followers/{id}：需写权限，仅解除对方关注本人，幂等且不发通知，保留反向关注和重新关注能力。
- UserFollowRecordResponseDto 新增可选 viewerIsFollowing / viewerIsFollowedBy；仅本人列表（含公开路径 id 为本人）返回当前查看者两个方向的关系。匿名和他人列表省略，消费者缺字段时视为未知。
- 关注、取消关注、移除粉丝使用相同有序用户锁；列表批量查询互关状态并排除软删除账号，无数据库迁移或旧接口删除。

## 5.24.0-dev.20260920.1

- 兼容新增管理内容列表、详情和主题帖分类标签整理接口，operationId 为 `adminContentList`、`adminContentDetail`、`adminContentUpdateTaxonomy`；旧隐藏列表及管理字段保留。
- 新检索仅包含已发布公开内容及管理员隐藏项，排除草稿、私密、作者删除及其子项；绑定媒体经同一可见性策略授权后投影。post 列表/计数仅 FLOOR，精确详情兼容可见 BODY 定位。
- taxonomy 请求省略保持原值、分类不能清空、标签最多 5 个；停用项只允许保留/移除。版本冲突返回 409/40002；更新、版本及新增 THREAD_TAXONOMY_UPDATED 审计同事务，包含兼容枚举 migration。
- 用户详情增加 bio、level、lastActiveDate、contentCounts，用户列表增加精确 id；看板增加 newMoments/newMomentComments，保留旧指标口径。
- Backend 兼容版本先行，Web 按精确提交同步；Mobile 的三个管理接口明确标为 not_applicable，仅同步契约快照。Foundation 不发布新包版本或 Token。

## 5.23.0-dev.20260913.1

- 兼容新增主题帖与动态自定义收藏夹 PATCH/DELETE 管理接口，operationId 为 `bookmarksRenameFolder`、`bookmarksDeleteFolder`、`momentsRenameBookmarkFolder`、`momentsDeleteBookmarkFolder`。PATCH 返回对应现有收藏夹 DTO；DELETE 返回 `DeleteBookmarkFolderResponseDto`。
- 名称 trim 后为 1–24 个字符，同类型目录内唯一；默认夹禁止修改/删除（409），不存在或越权统一 404。删除在单事务补建默认夹、迁移该类型全部收藏并删除目录；包含不可见记录，不取消收藏或改变收藏时间/总数，并发或外键冲突回滚并返回可重试 409。
- 无 Prisma migration、无弃用清理；保留旧目录映射与 `momentBookmarkCount` 兼容字段。新动态管理接口仅接受动态目录的真实 ID。
- Web 与 Windows Flutter 从本版本精确 Git 提交同步 OpenAPI，再分别实现目录管理和缓存刷新；后端先行兼容发布。Foundation 已审查：沿用现有菜单、表单、确认反馈与语义 Token，HTTP 业务契约由后端维护，无需修改 Foundation。

## 5.22.0-dev.20260912.2

- 补齐提及、通知、邀请、用户搜索头像摘要的 `avatarDisplay` 及搜索正文 `mediaDisplays`，字段语义与完整 WebP 展示协议一致。

## 5.22.0-dev.20260912.1

- 所有动画展示场景兼容新增完整 WebP `display`；头像使用 `avatarDisplay`，已授权正文返回 `mediaDisplays` 精确来源映射。保留原 URL、Markdown 和列表播放策略。
- 新 GIF 完成状态要求完整转码成功；历史补处理独立有界、默认只读，尚未执行生产回填或删除原件。消费者必须保持展示与持久来源身份分离。

## 5.21.0-dev.20260912.1

- 主贴发言权限候选合入最新开发基线，保留收藏夹可见总数契约、富文本块边界与行为语料。`defaultSubthreadPostingPolicy` 的可选字段、枚举、省略兼容与原子保存语义不变；无数据库迁移。
- 因合并后的 OpenAPI 同时包含新的收藏夹计数说明，使用新的候选版本；旧主贴权限客户端无需改变请求或响应处理。

## 5.21.0-dev.20260911.1

- `PATCH /threads/{id}/aggregate` 兼容新增可选 `defaultSubthreadPostingPolicy`，复用 `PARTICIPANTS` / `COLLABORATORS` / `PLAYERS`，省略时保留现值。
- 楼主与协作者可统一保存主贴权限、元数据、正文及标签；权限与默认子贴标题合并一次版本更新，事务失败或版本冲突全部回滚。其他子贴权限及创建默认值不变，无数据库迁移。
- Web / Mobile 在已发布主贴现有设置表单接入，读取 `defaultSubthreadId` 对应子贴的真实策略和版本；成功后消费返回的子贴策略及 `postingCapability`。后端兼容版本先发布，消费者随后。

## 5.20.1-dev.20260911.1

- 修复收藏夹数量与空列表矛盾：`GET /bookmarks/folders` 的 `bookmarkCount` 按当前用户可见的已发布、未删除主题计数；私密主题仍须是成员，并应用双向拉黑规则。
- `GET /moments/bookmark-folders` 的 `momentBookmarkCount` 与旧目录的同名动态兼容计数均排除已删除和双向拉黑不可见的动态，保留既有已注销作者历史内容可读规则。
- 数量为该夹可见收藏总数，不受分页影响；状态或权限变化后重新读取即可更新，不删除收藏记录。字段、请求和目录拆分兼容行为不变，无数据库迁移。
- Web / Windows Flutter / Foundation 同步本版本已提交 OpenAPI 及消费者回归；客户端不得用当前页长度伪造总数。候选尚待负责人按原账号场景复验，后端测试不代表移动端验收通过。

## 块边界 v1 组合回归候选

- 精确顶层 v1 center/right marker 自身建立块边界，无需前置空行；统一目标范围、保护区和原始位置，摘要与创作字数不泄漏合法隐藏元数据。
- 新增 `markdown-block-boundary-v1-fixtures.json`（revision 2），覆盖真实解析组合、URL/title 反引号、代码/HTML保护、编辑、复制与原始空格布局；保留历史额外空白行，区分 WJ 源码和可见投影，并固定各端已有 clipboard 投影。客户端从已提交 SHA 同步，Windows/Web 真实验收另行提供。
- 保持 Markdown v5、HTTP DTO/OpenAPI、URL/格式白名单与历史兼容；不迁移、不 trim/collapse 正文。

## 5.20.0-dev.20260909.1

- coverMedia 可选新增 previewVariants（nullable，最多两项 url/width/height/bytes），原 url、posterUrl 与 coverImages 不变。
- 列表按实际绘制尺寸及 DPR 选择最小够用档；旧响应缺字段/无有效档时，仅可信动画且有独立静态 poster 才允许在中心单张规则下回退原图。
- 预览保留完整时间线与循环，不开放动画 WebP 输入。新档位的资源地址在发布后保持稳定，禁止通过随机查询参数破坏缓存；CDN配置不在本次范围。

## 5.19.0-dev.20260909.1

- 帖子列表兼容新增可空 coverMedia（url、animated、posterUrl）；首页、搜索、收藏、个人主页共用同一读模型，保留 coverImages。
- 新上传正文媒体生成保持原比例、最长边 800 的静态首帧 poster；完整上传后随 COMPLETED 登记。历史 GIF 无登记返回 unknown，不猜测动画或派生地址。
- 未知/外部封面及缺 poster 的动图不自动请求原图；旧服务缺字段时消费者同样保守降级。JPEG 和当前静态归一化的 WebP 历史母版可作为静态封面。
- 数据库增加可空 poster_url 与 url 索引，不回填、不转码、不更改 Markdown v5。兼容后端先于消费者发布；参见 docs/deprecation-register.md。

## 2026-09-10 富文本编辑行为测试契约 v1

- fixture revision 2 去除引用结束后顶层空段前无必要的源码分隔空行，独立结构预期不变；并映射已提交移动端的引用跨段退格、Enter 撤销/重做回归。

- 新增独立多步操作、结构预期、合成失败与版本能力样例和结果 schema；复用现有 newline/v7/clipboard 语料。
- 仅用于测试与离线诊断；HTTP/OpenAPI、Markdown v5、Foundation 与持久化字段均不变。
- 已验收 Enter、空 H2/H3、引用标记不重开；未明确组合行为保留决策项，消费者结果和负责人验收分别记录。

## 2026-09-09 普通 Enter 重置正文对齐候选

- newline v1 revision 2 修订 continuation：手动 Enter 建立独立默认左对齐段；自动折行和历史段内 LF 保持整段对齐。
- 增加 27 条首/中/尾连续按键样例及左右对齐边界/旧 LF/自动折行语料；一次 Enter 不增加额外空白行，真实空白仍用 `<br />`。
- 保持 Markdown v5、HTTP DTO/OpenAPI 和旧内容兼容，不执行迁移。消费者需同步 revision 2 并在 Windows/Web 手动验收；保留安全往返校验。

## 2026-09-08 普通回车与引用空白行候选

- HTTP API 与 Markdown v5 版本不变；单层引用中独占的 `> <br />` 按已有空行节点处理，非独占 HTML、属性和脚本继续拒绝。原有正文及请求不需要迁移。
- 新增 `markdown-editor-newline-v1-fixtures.json`：普通正文与引用一次 Enter 增加一行，连续 Enter 保留真实空白，标题和列表保留常规操作；旧引用的空 `>` 分段不能误显示为空白行。
- Web 与 Windows 移动端需共同消费新语料。审查移动端固定为 `e952a23251640bfe537837c6197d7c632ca54197`，该版本尚不支持引用内显式空行；新内容在旧编辑器中可能被字面化，双端验收必须使用更新后的候选。后端检查通过不代表整项已验收。

## 2026-09-06 编辑器测试契约 v7

- HTTP API 仍为 `5.18.0-dev.20260905.1`，正文存储仍为 Markdown v5，无数据迁移或旧客户端接口变化。
- 往返 fixture v7 保留原 30 条语料，增加 48 条行内样式真实插入操作与五类特殊输入；图片对齐 fixture revision 2 增加空段邻接与拒绝样例。
- Web / 后端消费新语料；Flutter 序列化修复和同语料验收留给 Windows，详见移动端接入指南，不以服务端兼容代替移动端修复。

## 5.18.0-dev.20260905.1

- 正文搜索新增可选 `includeBody=true`，覆盖主贴与子贴 BODY；默认仍只返回 FLOOR，结果增加 `kind`，BODY 与楼中楼的 `floorNumber` 为 null。原分页和旧移动端请求保持兼容。
- 补齐双向拉黑权限：双方内容与私聊在分页前过滤，直达 404，新互动 403；历史保留，双方解除后恢复。公开搜索解析可选身份；匿名公开内容仍可访问。
- 搜索 SQL 设定 2 秒超时，超时返回可重试 503。导出实际 HTTP 状态修正为已声明的 200。

## 5.17.0-dev.20260905.2

- 推荐改为鼓励最近七天的实际玩家参与、参与天数、楼主回复与累计有效字数；每十分钟从数据库恢复统计并原子替换排序，缓存丢失时主动恢复，失败返回可重试的 503。排序请求和分页响应形状保持兼容。

## 5.17.0-dev.20260905.1

- 主题档案导出增加 10000 条内容、16 MiB 正文、64 MiB 图片的容量限制（413）与单进程并发限制（429）；现有导出选项与 ZIP 格式保持兼容。
- 媒体回收领取与新增引用由数据库串行化，已领取图片不能重新绑定；发生并发冲突返回 409，客户端重新上传后重试。领取标记不进入 HTTP 响应。
- 状态文案统一为“已停招／已完结”，不改变已有枚举或子贴发言权限；未发布主题创建超过七天硬删除，独立云草稿不适用。

## 5.16.0-dev.20260904.1

- 经验奖励细化为主题帖、楼层/楼中楼回复、动态发布/回复、主题帖获赞和打赏投入/收款等分项日上限；楼主发布公开主题帖奖励 30 经验。
- 私帖创建先只领取日活，首个其他成员有效回复后再给楼主 15 经验；楼主每天按不同回复用户获得最多 5 次回复加成，避免空私帖和同人互刷。
- 动态评论者每天最多获得 5 次回复经验，动态作者按不同评论用户每天最多获得 5 次被回复加成；动态、回复和打赏也可触发当天 2 点日活经验。
- 投喂者按每天 3 个不同收款人、收款者按每天 5 个不同投喂者计经验；所有结算由可靠 Outbox 异步幂等处理，旧客户端无需新增字段或接口。

## 5.16.0-dev.20260903.5

- 新增主楼层置顶与取消置顶接口；楼主/协作者可在所属子贴最多置顶 10 条主楼层，置顶时间通过可选 `pinnedAt` 返回。
- 楼层列表首屏将置顶主楼层放在普通楼层前，后续 cursor 分页仍只读取普通楼层；楼中楼回复不支持置顶。移动端需在 Windows 同步契约后接入。

## 5.16.0-dev.20260903.4

- 主题帖导出 ZIP 及其中的 Markdown/TXT 正文文件统一使用帖子标题生成安全文件名；中文下载名通过 UTF-8 `filename*` 响应头传递，无法使用标题时回退为 `未命名主题帖`。

## 5.16.0-dev.20260903.3

- 导出请求新增 `format`：可选 `TXT`、`MARKDOWN` 或 `BOTH`，默认同时生成两种正文格式；ZIP 仍可附带具有安全扩展名的普通媒体和导出说明。

## 5.16.0-dev.20260903.2

- 导出档案使用动态分类的展示名称，不输出 `DEDUCTION` 等内部 slug；时间统一格式化为北京时间。
- 楼中楼显示“回复”而不伪造楼层号；收藏表情仅保留替代文字，不再生成表情媒体链接或打包表情文件。

## 5.16.0-dev.20260903.1

- 新增 `POST /threads/:id/export`，仅已发布主题帖的 OWNER/COLLABORATOR 可同步导出 `thread.md`、`thread.txt`、可选站内媒体和导出说明 ZIP。
- 导出服务端统一处理楼层/回复排序、作者与时间选项、骰子和站内引用降级；邀请 token 始终脱敏，外链媒体不由服务端抓取。
- 无数据库迁移。移动端仅同步后端 OpenAPI 后可复用该接口，本切片不修改 Flutter 工作区。

## 5.15.1-dev.20260903.1

- `/meta.markdownContractVersion` 激活为 `5`。已审查移动端提交 `6b6083bcdb9eecf799d2357d082ad10fc1a28e00` 同时支持 v3/v4/v5，并实现独立普通图片块的左/中/右对齐、混排拒绝、编辑器、Delta 编解码和剪贴板能力；Web 与后端开放 v5 图片对齐写入。
- Markdown v4 仍是 v5 的兼容子集；无图片对齐标记的历史正文无需迁移，旧客户端通过 `/meta` 能力门控继续安全读写兼容正文。

## 5.15.0-dev.20260902.1

- 新增 `POST /stickers/imports/moment-image`（`stickersImportMomentImage`）和 `POST /stickers/imports/moment-comment-image`（`stickersImportMomentCommentImage`），分别接收 `momentId + mediaId + clientRequestId` 与 `momentCommentId + mediaId + clientRequestId`，返回既有 `StickerImportResponseDto`。
- 动态正文导入要求动态未删除且对当前用户可见，并确认图片属于该动态的 `MomentImage`；评论导入额外确认评论未删除、媒体精确匹配，且评论作者与当前用户不存在任一方向拉黑。父动态不存在或不可见统一返回 `MOMENT_NOT_FOUND`，评论来源不合法统一返回 `STICKER_NOT_FOUND`，不泄露资源存在性。
- 两个端点复用既有异步规范化、容量限制、队列和幂等实现；未增加数据库迁移。Windows 移动端后续同步固定 OpenAPI、重新生成客户端，并把动态正文/评论原图接入既有“图片操作”菜单和原图查看页；VPS 不修改 Flutter 工作区。

## 5.14.1-dev.20260829.1

- `/meta.markdownContractVersion` 从 `3` 激活为 `4`。已审查的 Windows 移动端提交 `6a14e84a3cd58ed7705e645a4e590e52ab57f2e2` 同时接受 v3/v4，并已实现 Markdown v4 块对齐、编辑能力门控与 clipboard v2；Web 在读取到 v4 后开放正文对齐入口。
- Markdown v4 语法、正文存储字段、数据库结构和既有 API 形状均不变；本切片只结束旧移动端兼容窗口并发布已经向前兼容部署的能力声明。

## 5.14.0-dev.20260829.1

- 正文契约升级为 Markdown v4：普通段落与 H2/H3 可通过紧邻前置的 `[wenyousite-align-v1-center|right]: #` 隐藏引用定义保存对齐；左对齐不写标记。列表、引用、普通图片、分隔线、协议空段、孤立或未知版本标记仍被拒绝，提及、骰子和收藏表情继承合法父段落。
- 编辑器往返黄金契约升级为 v6，剪贴板契约升级为 v2：本站结构片段保留合法块对齐，`text/plain` 与外部粘贴不携带或推断对齐；v2 读取器继续接受不含对齐的 v1 envelope。Foundation 正式依赖版本为 `v6.7.0`。
- 后端先向前兼容接受 v4 正文，激活前 `/meta.markdownContractVersion` 继续返回 `3`，因此旧移动端不会被锁出且 Web 不开放对齐写入。该兼容窗口已由 `5.14.1-dev.20260829.1` 结束。
- 新增可选鉴权端点 `GET /threads/:threadId/posts/latest`（`postsFindLatestInThread`），一次返回主题全部存活子贴内按 `createdAt DESC, id DESC` 定位的最新有效主楼层或楼中楼回复；编辑旧内容不会改变定位结果。
- 响应 `LatestThreadPostResponseDto` 只包含 `id / threadId / subthreadId / parentPostId / createdAt`，客户端可直接复用主楼层与楼中楼稳定链接，不需要遍历子贴或分页。正文 `BODY`、已删除帖子、已删除子贴和父楼已删除的回复均不参与定位。
- 接口复用主题可见性与 404 防泄漏语义；主题内暂无楼层或回复时返回 `POST_NOT_FOUND`。这是向后兼容新增，旧 Web 与移动端无需迁移；Windows 移动端接入留给独立契约同步切片。

## 5.13.2-dev.20260828.1

- 编辑器往返黄金契约升级为 v5：新增 `* / _ / ~~` 行内定界符在标点或符号边界紧邻正文时的语义恢复与安全规范输出，覆盖粗体、斜体、粗斜体、删除线及下划线别名；转义、代码、空白边界与普通单词内下划线仍保持字面文本。正文 Markdown 版本继续为 v3，HTTP API、OpenAPI、字段和数据库均不变。
- 新增 `editor-clipboard-v1-fixtures.json`，固定 Web 与 Flutter 的阅读选区、整篇菜单和编辑器复制入口，以及本站片段、外部文本/HTML、拖放、传送门网址例外和失效标记回退。阅读端传送门、提及和骰子保留语义，图片与表情标签化；编辑器内部媒体继续保留。正文 Markdown 版本和 HTTP API 均不变，Flutter 实现留给 Windows 独立切片。

## 5.13.1-dev.20260827.1

- `GET /moments` 的发现流与关注流统一改为纯顶帖顺序：按最后一条未删除评论时间倒序，无评论时按动态发布时间倒序；点赞、收藏、加油和编辑不再影响排序，删除最新评论后按剩余评论自动回落。
- 两种主 Feed 共用“顶帖时间 + 动态 ID”的不透明游标。升级前的发现快照游标和关注流发布时间游标会返回 HTTP 400 / `40007 INVALID_CURSOR`，客户端应从首页重载；响应字段、路径、鉴权和分页 envelope 不变。
- 发现流不再依赖 Redis 排名快照，也不再因快照读写失败返回专属 HTTP 503。搜索、用户主页动态与动态收藏继续保持各自原排序。

## 5.13.0-dev.20260826.1

- 主题帖夹与动态夹拆为两套独立目录：新增 `moment_bookmark_folders`，动态收藏外键只能引用动态夹；同一账号可在两套目录中分别创建同名条目，各自拥有默认夹、唯一约束、计数和筛选范围。
- 新增 `GET /moments/bookmark-folders`（`momentsBookmarkFolders`）与 `POST /moments/bookmark-folders`（`momentsCreateBookmarkFolder`）。原 `GET/POST /bookmarks/folders` 明确只管理主题帖夹；原响应中的 `momentBookmarkCount` 标记为旧客户端兼容字段，新客户端不得据此合并目录。
- 迁移把既有目录等 ID 复制到动态夹表，旧无请求体动态收藏继续进入动态默认夹；旧客户端传原主题帖夹 ID 时只映射到独立的同名动态夹，不会让动态收藏引用主题帖夹。公开收藏响应、`showBookmarks`、收藏计数与内容可见性不变。

## 5.12.3-dev.20260826.1

- 他人在主题内发表新主楼层时，主题楼主现在收到 `type/action=reply` 的直接互动通知，`replyTargetUserId/replyTargetName` 指向楼主；客户端因此显示“发送者 回复了你”并归入“互动”。
- 同一主楼层对非作者协作者和实际订阅者仍使用 `type/action=new_post` 与“发布了新楼层”，继续归入“订阅”；子贴正文和 5.12.2 的楼中楼原因分流保持不变。显式提及仍优先，拉黑与 PRIVATE 成员过滤、导航目标和接收范围均不扩大；历史通知不回填。

## 5.12.2-dev.20260826.1

- `POST /subthreads/:subthreadId/posts` 收紧楼中楼父级不变量：携带 `replyToPostId` 时必须同时携带 `parentPostId`，且回复目标必须是该主楼层本身或其直属楼中楼回复；非法组合返回 HTTP 400，现有合法请求不变。
- 楼中楼通知按 `mention → reply → new_post` 原因去重。直接被回复者继续收到 `reply/action=reply`；楼主、协作者、THREAD 订阅者及对应 USER 订阅者改收 `new_post/action=new_reply`，兼容正文为“发布了楼中楼回复”。每个用户对同一次发言最多收到一条通知。
- 新帖 Outbox 重试复用已持久化的完整提及快照与稳定通知键；首次提及投递失败后不会丢失，也不会降级成重复的回复或订阅通知。历史通知不补发。

## 5.12.1-dev.20260826.1

- `DELETE /threads/:id`、`POST /threads/:id/like` 与 `DELETE /threads/:id/like` 现在都先经过统一主题访问校验，再读取所有权、发布状态或互动数据。不存在、已删除、他人草稿及 PRIVATE 非成员统一返回 HTTP 404 / `THREAD_NOT_FOUND`，不会通过 403 或“草稿暂不支持点赞”泄露主题存在性。
- 已获访问权但非楼主的删除请求继续返回 403；楼主对本人草稿点赞或取消点赞继续返回 400。响应字段、邀请加入、提及过滤、通知范围和媒体对象访问策略均未改变。

## 5.12.0-dev.20260826.1

- `NotificationPayloadResponseDto` 向后兼容新增可选、可空 `replyTargetUserId` 与 `replyTargetName`。新建 `reply` 通知固定写入实际被回复帖作者的 ID 和用户名；`schemaVersion=1`、`type/action=reply`、导航目标与通知分类保持不变。
- 回复目标优先取 `replyToPostId`，省略时取 `parentPostId`；兼容正文改为“发送者 回复了目标用户：预览”。历史通知不回填，新客户端遇到缺少回复目标的旧 payload 必须使用不指向当前用户的中性文案。

## 5.11.3-dev.20260825.1

- 编辑器往返黄金契约升级为 v4：分隔线规范为 `正文\n\n---\n\n正文`，并新增实际块语义断言；历史 `正文\n---` 继续按 Setext H2 解析，编辑保存后规范为 `## 正文`。正文 Markdown 版本、HTTP API 与字段均不变。

## 5.11.2-dev.20260825.1

- 编辑器往返黄金契约升级为 v3，新增“粗体后普通软换行”的跨端用例；正文存储继续使用 Markdown v3，API、字段与显式硬换行拒绝规则均不变。

## 5.11.1-dev.20260825.1

- 动态主评论列表的 `order` 只控制主评论；每条主评论内嵌的最早三条楼中楼固定按 `createdAt ASC, id ASC` 返回，不再随主评论倒序。
- 独立楼中楼列表继续默认 `OLDEST` 并保留显式 `NEWEST` 的兼容能力；响应字段、游标格式和 API v1 路径不变。

## 5.11.0-dev.20260825.1

- `NotificationTargetResponseDto` 向后兼容新增必填 `state=ACTIVE|CONTENT_DELETED|USER_DEACTIVATED|NO_TARGET`。删除或注销目标保留为历史通知，但返回 `kind=none`、清空导航 ID、强制视为已读且不能标回未读；目标恢复后历史通知仍保持已读。
- 通知列表按当前主题成员资格隔离 PRIVATE 内容；未获邀请的用户既看不到对应历史记录，也不会计入未读。所有帖子、提及、点赞和订阅通知在最终落库/推送前再次验证目标存活与收件人权限；私密主题发布不再向楼主的关注者发送 `thread_created`。
- 管理员隐藏主题、帖子、动态或动态评论时，同一事务把相关通知标为已读。被隐藏主楼层下的存活回复不再可通过详情、搜索或回复入口访问；管理员隐藏动态主评论时其回复子树同样不可访问，作者自行删除主评论的既有墓碑语义保持不变。
- 普通主题详情、楼层和互动入口继续对未获邀请的 PRIVATE 用户返回与不存在一致的 404；只有持有有效邀请 token 的预览端点返回加入所需的最小概要，正式加入后才开放完整内容。

## 5.10.0-dev.20260823.1

- `POST /media/upload-url` 向后兼容新增可选 `purpose`（`AVATAR / PROFILE_COVER / DIRECT_MESSAGE / MOMENT / MOMENT_COMMENT / RICH_CONTENT / STICKER_SOURCE / LEGACY`）。旧客户端省略时使用 `LEGACY`，继续生成原有三种派生图；业务绑定接口接受同用途或历史 `LEGACY` 媒体。
- 新上传先写随机临时对象，图片 Worker 校验真实格式后将静态图旋转归正、最长边限制为 2560px、清除元数据并写为 WebP 标准化主图；正式 URL 不再保存静态原件。GIF 在帧数、时长、尺寸与累计像素限制内保留动画原件。处理成功或终态失败后立即删除临时对象，定时任务补偿清理。
- `MediaResponseDto` 向后兼容新增必填 `purpose` 与 `animated`；私聊和动态媒体响应新增必填 `animated`，动态媒体同时补齐既有可空 `contentType`。派生图按用途最小化生成，客户端只使用响应给出的非空 URL，不再猜测对象键。

## 5.9.0-dev.20260823.1

- 新增 `GET /users/me/collaborated-threads`（`usersGetMyCollaboratedThreads`）：只返回当前用户角色为 `COLLABORATOR` 的已发布、未删除主题，PUBLIC 与 PRIVATE 均可读；按 `updatedAt DESC, id DESC` 使用不透明复合游标分页，非法游标返回 `40007`。
- `ThreadDetailResponseDto.subthreads[]` 向后兼容新增必填 `postingCapability: { canPost, denialReason }`。拒绝原因固定为 `AUTHENTICATION_REQUIRED / BLOCKED_RELATION / COLLABORATOR_REQUIRED / PLAYER_REQUIRED`；允许发言时 `denialReason=null`。详情展示与楼层/回复写入共用同一策略。
- 双向拉黑不隐藏仍有权限读取的主题或协作列表，但优先禁止发言；原写接口继续使用既有 401、`NOT_COLLABORATOR(40302)`、`NOT_PLAYER(40303)` 与拉黑 403 语义。
- `PARTICIPANT ↔ COLLABORATOR` 的真实角色转换新增可靠 Outbox 事件，并向目标用户发送幂等 `system` 通知。payload 携带 `action/threadId/threadTitle/actorId/actorName/oldRole/newRole`；同角色重放和仅修改玩家标记不产生任免通知。

## 5.8.1-dev.20260823.1

- 动态卡片与详情向后兼容新增可选 `canInteract`；已注销作者的历史动态在详情、显式搜索和旧收藏中保留墓碑阅读，但禁止新增点赞、评论、收藏、移动收藏和加油。既有点赞/收藏可取消，评论可按正常权限删除或治理。
- 发现与关注流隐藏已注销作者；`GET /users/:id/moments` 对已注销用户继续返回 404。动态、评论不存在统一为 `40415`，无效游标为 `40007`，幂等键载荷冲突为 `40912`，编辑版本冲突为 HTTP 409 / `40002`。
- 动态和动态评论的媒体参数改为 CUID 校验；非搜索列表最多每页 50 条，搜索仍为 20 条。`GET /moments` 每 IP 每分钟 10 次，`POST /moments` 每 IP 每分钟 5 次。
- 发现流快照的 ZSET 与 TTL 改为 Redis 原子事务写入；快照读写失败返回 HTTP 503 / `50000`，过期或无效快照游标仍返回 HTTP 400 / `40007`。

## 5.8.0-dev.20260823.1

- 所有主题帖列表、草稿、详情、邀请预览与订阅响应向后兼容新增必填可空 `categoryInfo: { slug, name, isActive } | null`；原 `category: string | null` 保留。已停用分类仍返回注册表当前名称，未知历史 slug 返回同名且 `isActive=false` 的安全读模型。
- 分类 slug 统一为去除首尾空白并转大写后的 `^[A-Z][A-Z0-9_]{0,49}$`，发现与管理列表按 `sortOrder ASC, slug ASC` 稳定排序；公开 `/thread-categories` 继续只返回启用分类。
- 分类定为纯文本能力：`icon`、`mergedIntoId` 仅为数据库和旧线协议兼容字段并在 OpenAPI 标记废弃，新 `categoryInfo` 不包含二者。分类黄金契约升级为 `thread-category-v3-fixtures.json`。
- 管理员分布统计的 `threadsByCategory` 新增当前 `name` 与 `isActive`，分类写入后失效线程列表和详情读缓存。

## 5.7.0-dev.20260823.1

- 草稿创建向后兼容新增可选 UUID v4 `clientRequestId`；同一用户以相同键重放相同规范化正文与槽位时返回原草稿，复用到不同载荷返回 `40912 IDEMPOTENCY_KEY_REUSED`。
- 新增 `GET /drafts/state`，从同一数据库快照返回 `drafts / usedSlots / maxSlots / slots`；原 `/drafts` 与 `/drafts/slots` 保持可用。
- `DELETE /drafts/:id` 向后兼容新增可选 `version` 查询参数：版本落后返回 `40002 OPTIMISTIC_LOCK_CONFLICT`，相同删除重放幂等成功。GET/PATCH 不存在或越权草稿统一返回 `40405 DRAFT_NOT_FOUND`。
- 携带旧 `version` 的 POST 在目标槽位已删除时不再降级为新建，避免离线设备复活草稿。旧的 POST 槽位覆盖暂留兼容；客户端应改用 `PATCH /drafts/:id`，待移动端迁移后再移除。

## 5.6.0-dev.20260823.1

- 新增 `GET /subthreads/:subthreadId/posts/authors`，只返回当前子贴中实际发布过未删除主楼层的楼主、协作者与已标记玩家，供主楼层“只看某人”提前筛选候选。
- 新增 `GET /posts/:id/replies/authors`，只返回指定主楼层下实际发布过未删除楼中楼回复的同类角色作者；不会把主题帖其他楼层的成员混入候选。
- 两个候选接口沿用对应列表的可见性检查与 404 语义，响应按楼主、协作者、玩家及用户名稳定排序。现有列表参数和旧客户端行为不变。

## 5.5.0-dev.20260822.1

- `GET /subthreads/:subthreadId/posts` 向后兼容新增可选 `authorId`，只筛选由当前主题楼主、协作者或已标记玩家创建的主楼层；普通参与者不属于可选角色范围并返回空页。
- `authorId` 与 `order`、cursor 属于同一主楼层查询范围；切换筛选后客户端必须从第一页重新读取。省略参数时原有排序、游标与响应行为不变。
- 作者筛选不传入每层内嵌的最早 5 条楼中楼预览，因此目标主楼仍展示不同作者的既有回复。参数接受当前 CUID 用户 ID，并兼容 UUID 形态。

## 5.4.0-dev.20260821.1

- 新增 `POST /media/:id/upload-url`：仅为本人仍处于 `UPLOADING` 的媒体重新签发 PUT 地址，保持原 `mediaId`、对象 key 和公开 URL，不重复创建记录或计入小时上传配额。
- `POST /media/upload-done` 在对象尚不存在时返回 HTTP 404 / `MEDIA_OBJECT_MISSING`，客户端可据此重签并重传同一媒体；确认的幂等和处理状态响应保持不变。
- 媒体引用新增头像、帖子正文和草稿正文的结构化关系，并以 `Media.orphanedAt` 维护已完成媒体的引用宽限期；现有 URL 响应与私聊、PRIVATE 内容访问语义不变。

## 5.3.0-dev.20260820.1

- 站内传送门 v1 接受 `wenyou.site`、`www.wenyou.site` 与相对坐标并统一规范化为相对地址；命名标签支持反斜线和方括号转义，裸地址要求完整边界。
- 同一主题坐标同时含 `post` 与 `subthread` 时固定以 `post` 为准并清理多余参数；分享地址只携带内容坐标，不携带排序等界面状态。
- 私聊 `contentPreview` 字段形状不变，语义调整为去除传送门语法、规范化空白并隐藏邀请 token 后的 120 字符纯文本；完整消息正文保持原字符串。Outbox 与 FCM 仍只携带必要 ID。
- 站内传送门 fixture 新增 `www`、转义标签、裸地址边界、精确坐标优先级和私聊预览脱敏用例；旧字符串正文无需迁移。

## 5.2.0-dev.20260818.1

- 动态收藏接入私有收藏夹：`POST /moments/:id/bookmark` 可选传 `folderId`，新增 `PATCH /moments/:id/bookmark` 移动收藏，`GET /moments/bookmarks` 可按 `folderId` 筛选并仅在本人响应附带 `bookmarkFolderId`。
- 收藏夹响应向后兼容新增 `momentBookmarkCount`；原 `bookmarkCount` 继续表示主题帖收藏数量。旧客户端不传动态收藏请求体时仍进入默认收藏夹，重复旧请求不会覆盖已有分类。
- 新增 `GET /users/:id/moment-bookmarks` 公开动态收藏分页，复用 `showBookmarks`、动态软删除和双向拉黑可见性；公开响应不暴露收藏记录或收藏夹信息。

## 5.1.0-dev.20260817.1

- `GET /bookmarks`、`GET /users/:id/bookmarks`、`GET /users/:id/created-threads` 与 `GET /users/:id/played-threads` 向后兼容补齐首页主题帖卡片字段：默认子贴、正文摘要、首张普通图片封面、主题标签及玩家计数。
- 首页、主题帖搜索、收藏和用户主页列表改为复用同一主题帖查询投影与白名单 mapper；搜索继续额外返回可选 `relevance`，本人收藏继续额外返回 `bookmarkId` / `bookmarkFolderId`。
- 动态发现、搜索、收藏和用户主页列表确认继续复用同一 `MomentCardResponseDto`；路由、权限、筛选、排序和各自的不透明游标语义均未改变。

## 5.0.0-dev.20260816.1

- 破坏性删除主题帖分类的 `color` 字段：数据库列、公开与管理响应、创建/更新请求以及分类黄金夹具均不再包含该字段。
- 分类黄金契约升级为 `thread-category-v2-fixtures.json`；客户端必须改为 Foundation 统一中性呈现。
- 数据库迁移同时清理分类审计元数据中的历史颜色值；旧客户端继续发送 `color` 时会因未知字段返回 400。

## 4.14.0-dev.20260816.1

- `GET /subthreads/:subthreadId/posts` 向后兼容新增可选 `order=OLDEST|NEWEST`，默认 `OLDEST`，支持主楼层按 `floorNumber` 正序或倒序的稳定游标分页。
- 主楼层顺序不影响每层内嵌的最早 5 条楼中楼回复；旧客户端省略新参数时行为不变。

## 4.14.0-dev.20260815.1

- 用户身份统一为“游客 / 已注册用户”：注册验证码验证成功后才创建 `User`，移除 `User.emailVerified`、未验证账号守卫和邮箱验证/重发端点。
- 管理通知受众不再按邮箱验证状态筛选；个人资料、写操作和私聊只区分是否登录，移动端与 Web 需同步移除冗余邮箱状态消费。
- 现有数据库中的未完成旧账号会在迁移中吊销会话并软注销；相关计划通知取消，验证码记录清理后删除旧字段。契约保持 v4.x，版本升级为 `4.14.0-dev.20260815.1`。

## 4.13.1-dev.20260815.1

- 站内传送门 v1 新增 `editorPasteCases` 机器旅程，固定单独粘贴主题或私密邀请地址时的规范化、选区名称、默认名称，以及非法邀请、混合文本和站外链接的普通粘贴降级。
- 移动 V1 黄金旅程新增 `momentCommentNavigation`，固定主评论、楼中楼、墓碑主评论、404 与临时失败的定位状态；`momentsCommentContext` 单独提升为移动 V1 planned 能力。
- 移动接入指南明确邀请 token 的凭据边界和动态通知定位流程；手写文档不再复制易漂移的 operationId 总数。HTTP 字段、状态码和旧客户端行为不变。

## 4.13.0-dev.20260815.1

- 新增 `GET /moments/:id/comments/:commentId/context`，按主评论或楼中楼 ID 返回可直接定位的 `root`、`target` 与当前可见 `replyCount`，客户端无需遍历评论分页。
- 接口沿用动态、软删除与双向拉黑可见性；目标不存在、已删除或不可见时返回 404，主评论已删除但目标楼中楼仍可见时保留墓碑主评论。
- 现有动态评论分页、通知字段与旧客户端行为保持不变；Web 可继续兼容 `comment` / `reply` 深链接参数。

## 4.12.0-dev.20260814.1

- 正文协议升级为 Markdown v3：只有 Foundation 主栏与“更多”中的能力可成为结构化正文；表格、任务列表、代码块、额外标题、显式硬换行、原始 HTML、未知协议节点和超过三层列表不再属于产品能力。
- 所有帖子、主题聚合、子贴正文与云草稿写入口在任何骰子、图片、提及和持久化副作用前统一校验；直接 API 提交不支持结构返回 HTTP 400、`UNSUPPORTED_MARKDOWN_FORMAT = 40009`，消息指出首个类型。
- 新增三份 Markdown v3 跨端黄金语料和默认 dry-run 的幂等迁移命令；客户端对不支持结构静默保留为字面文本，历史阅读数据采用同一防御降级。
- 站内传送门 v1 增补 16 位私密邀请坐标 `/join/{token}`；同源绝对邀请地址规范化为相对地址，查询参数、片段和非法 token 继续拒绝。HTTP 接口与数据库字段不变。

## 4.11.0-dev.20260814.1

- `GET /search/threads` 改为与动态搜索一致的游标分页响应，在原有主题帖字段之外向后兼容补齐首页主题帖卡片的状态、正文摘要、标签、默认子贴、互动统计和温油字段；旧客户端继续读取 `data`，新客户端通过 `meta.cursor/hasMore` 加载更多。
- 主题帖搜索继续只匹配公开已发布帖的标题、允许单字符，并保留已注销楼主的公开历史内容；结果改按标题相关度、创建时间和 ID 稳定排序。
- 省略 `limit` 时仍最多返回 50 条以兼容既有移动端；分页客户端应显式传入每页条数。兼容聚合搜索仍返回不带分页元数据的主题帖数组。
- 首页与搜索改用同一白名单卡片 mapper，实际响应只输出 OpenAPI 声明字段，不再夹带幂等请求哈希等未声明的数据库内部列。

## 4.10.0-dev.20260814.1

- 个人主页背景扩展为同源双画幅：保留电脑端 3:1 字段，并新增可空的移动端 2:1 资产；历史背景继续兼容为 `mobile: null`。
- `PATCH /users/me/profile-cover` 新增可选 `mobileMediaId`，新客户端同时绑定两套已完成媒体，旧客户端省略时清空移动裁切；移除背景会同时解除两套引用。
- 移动 V1 黄金旅程新增双画幅选择、Web 回退、原子替换、旧请求和双清理用例；Flutter 业务入口仍保持 planned。

## 4.9.0-dev.20260814.2

- 新增 `POST /moderation/content/:type/:id/hide`，供前台与移动端管理员直接使用普通 Bearer 登录态隐藏内容；服务端实时校验 `ADMIN / SUPER_ADMIN` 角色，不要求独立站务 Cookie、CSRF 或邮件 step-up。
- `/admin/**` 站务台认证边界保持不变；新入口与站务台隐藏、案件处置继续复用同一内容状态、审计与缓存失效事务。

## 4.9.0-dev.20260814.1

- 新增 `GET /admin/content/hidden`，按当前数据库状态分页返回仍由站务隐藏的主题帖、帖子、动态与动态评论，并提供作者、处置人、理由及父级可见性导致的恢复阻塞信息。
- 管理端隐藏/恢复写接口保持不变；新列表只使用独立站务 Cookie 会话，普通用户与移动端契约不受影响。

## 4.8.0-dev.20260813.2

- 新增 `GET /users/:id/activity-summary`，按当前查看者的可见范围返回动态、创建主题、玩家身份参与主题和楼层回复总数。
- `playedThreadCount` 与 `replyCount` 在对应资料隐私关闭且查看者非本人时返回 `null`；动态统计继续遵守双向拉黑过滤，主题统计继续遵守公开/私密可见性。

## 4.8.0-dev.20260813.1

- 当前用户与公开用户资料向后兼容新增可空的 `profileCover`，包含原图、中图和原始尺寸；已注销用户仍只返回最小墓碑资料。
- 新增 `PATCH /users/me/profile-cover` 与 `DELETE /users/me/profile-cover`，复用现有媒体上传链路，以本人已完成的 3:1 jpg/png/webp 媒体设置或移除个人主页背景图。

## 4.7.0-dev.20260811.1

- 新增 `POST /moderation/appeal-token`：账号密码校验成功后签发 15 分钟、仅限申诉接口使用的 Bearer JWT。普通有效会话与该专用凭据均可读取本人近 30 天决定并提交申诉，被暂停或封禁账号不再因普通 JWT 的处罚前置检查而失去申诉入口。
- `GET /moderation/decisions/mine` 与 `POST /moderation/appeals` 新增 `appeal` 认证模式，并以 OpenAPI 的两个可选 security requirement 明确普通 `bearer` 与 `appealBearer` 是“二选一”，不是同时携带。
- `POST /moderation/appeals` 的成功响应现按声明返回必填 `decision` 与 `appellant`，且只投影公开字段；修正生成客户端收到 201 后仍可能反序列化失败的问题。
- 可选认证端点只在完全未携带 Authorization 时匿名放行；主动携带的过期或无效 Token 返回稳定 `TOKEN_EXPIRED` / `TOKEN_INVALID`。刷新响应补齐既有必填 `user.level`。

## 4.6.0-dev.20260811.1

- 新增 `wenyousite-internal-reference` v1 黄金契约，固定主题帖、子贴、楼层、楼中楼讨论和具体回复的规范地址；同源绝对地址统一规范化为相对地址。
- 动态正文与评论字段仍为字符串且长度边界不变，但客户端可选择性识别 `[名称](站内主题坐标)` 与裸站内主题坐标；其他 Markdown 继续按普通文本显示，旧客户端无需迁移。
- 动态列表的 `contentExcerpt` 将显式传送门降级为其名称、裸传送门降级为“传送门”；服务端不解析目标标题或权限元数据，不新增批量解析接口。

## 4.5.2-dev.20260811.1

- `GET /threads` 首页发现列表不再返回已注销楼主的主题帖；`GET /search/threads`、`GET /search/posts` 与兼容聚合搜索仍可显式找到这些公开历史内容。响应字段形状不变。

## 4.5.1-dev.20260810.1

- 首页主题帖列表和公开主题帖搜索的 `coverImages` 仅返回默认主贴正文中的第一张普通图片；字段继续保持数组形状，无图时返回空数组。

## 4.5.0-dev.20260809.1

- 新增 29 个 operationId：收藏夹分类 3 个；独立管理认证、管理员账号邀请/移交、聚合治理案件、申诉复核、站务开关、通知活动和审计导出共 26 个。移动端覆盖清单把全部 196 个接口唯一分类为 V1 92、deferred 54、管理端不适用 49、基础设施 1。
- 公开用户资料向后兼容新增 `accountStatus=ACTIVE|SUSPENDED|BANNED`；只暴露当前处罚类别，不返回原因或截止时间。
- 主题帖收藏新增私有收藏夹 `id/name/isDefault/bookmarkCount/createdAt`，收藏记录新增 `folderId`，列表支持可选分类筛选与移动；`POST /bookmarks` 的 `folderId` 可选，旧客户端不传时自动归入默认收藏夹。
- 管理端主题分类列表合并公开展示字段与内部状态字段，治理案件响应合并目标、证据、举报计数、决定及处置动作，避免客户端跨接口拼装同一行数据。
- 管理员申诉列表向后兼容新增目标类型与处置动作筛选，继续使用同一不透明游标语义。
- 管理员通知活动列表向后兼容新增关键词、状态与主题帖跳转目标筛选。
- 新增 `ADMIN_SESSION_REQUIRED`、`ADMIN_SESSION_EXPIRED`、`ADMIN_CHALLENGE_INVALID`、`APPEAL_TOKEN_INVALID`、`ADMIN_STEP_UP_REQUIRED`、治理资源不存在/冲突、管理员邀请冲突、`REGISTRATION_PAUSED` 与 `CONTENT_WRITES_PAUSED` 等具名错误码。
- 新增移动端 V1 协议黄金 fixture，固定认证状态机、退出清理、重试矩阵、游标、动态分类、媒体降级、幂等和未知枚举行为；OpenAPI 内容变化必须同时改变版本，禁止同版本不同内容。
- 所有新增查询参数均为可选；用户端举报、决定与申诉契约不变，既有 Web/移动端调用无需迁移。

## 4.4.0-dev.20260809.1

- `/meta` 向后兼容新增 Android/iOS 分平台最低支持构建号、推荐构建号和更新地址；未配置时显式返回 `null`。
- `/auth/logout` 优先按 access token 的稳定终端 ID 撤销整个当前终端，旧客户端继续兼容 Cookie 或请求体 refresh token；无法识别终端时不再静默成功。
- 新增动态主题帖分类 v1 黄金用例，固定重命名、未知历史 slug、空分类和服务端排序的跨端降级行为；HTTP 字段不变。

## 4.3.0-dev.20260808.1

- 动态评论向后兼容新增可选 `mediaId` / `stickerAssetId`；正文、图片、表情至少提供一项，图片与表情互斥且每条最多一个媒体。
- 动态评论响应新增互斥的 `media` / `sticker`，删除评论不再暴露其媒体；普通图片必须属于评论者且处理完成，表情必须来自当前收藏夹。

## 4.2.0-dev.20260808.1

- 帖子楼中楼与动态评论新增 `order=OLDEST|NEWEST` 和可选 `authorId`，排序、筛选与游标分页保持同一查询范围。
- 新增动态评论作者候选接口；帖子作者筛选仅接受当前帖的玩家、楼主或协作者。

## 4.1.0-dev.20260808.1

- 新增动态瀑布流、发布编辑、图片封面、点赞、收藏、两层楼中楼评论、用户动态与动态搜索接口。
- 动态支持沿用钱包规则的“加油”，钱包目标类型新增 `MOMENT`，动态公开累计加油总额。
- 媒体响应新增 480px 信息流衍生图；通知、举报和管理员内容治理新增动态目标。
- 首页主题帖列表和公开主题帖搜索响应新增 `coverImages`，从默认主贴正文按顺序返回最多三张普通图片。

## 4.0.0-dev.20260808.1

- 主题帖分类从固定 Prisma 枚举迁移为管理员可新增、排序和停用的数据库配置，旧 `DEDUCTION / NATION / RPG` 数据原样保留。
- 新增公开分类发现接口 `GET /thread-categories`，发帖与分类筛选改用稳定的动态 `slug`；草稿可暂不选择分类，发布时必须选择启用项。
- 新增管理员分类与标签管理接口；平台标签增加描述、排序和启停状态，停用项不能再被新主题帖选用。
- 分类字段由固定枚举类型改为可空字符串，生成客户端需要重新生成类型。

## 3.3.0-dev.20260808.1

- 新增管理员看板概览、按日时间序列和分布统计接口，统一使用北京时间日期区间。
- 概览同时返回等长上一周期、DAU/WAU/MAU、用户增长、内容产出和治理快照。
- 普通用户的成功产品请求按“用户 + 北京时间日期”去重形成活跃事实；不采集访问路径、IP、管理员和失败请求。

## 3.2.0-dev.20260808.1

- 将搁置的举报原型重构为 `USER / THREAD / POST` 类型化举报、证据快照、游标队列和原子结案。
- 新增管理员用户查询、临时暂停/永久封禁、解除处罚、内容隐藏/恢复、角色管理与不可变审计接口。
- 管理员认证统一支持 `ADMIN / SUPER_ADMIN` 两级；账号处罚立即作用于登录、刷新和现有 Access Token。
- 移除未被客户端消费的旧管理员举报列表/处理端点；`GET /admin` 由公开状态改为受保护能力查询。

## 3.1.0-dev.20260807.1

- 新增 Lv.1～Lv.9 用户等级与本人经验进度字段，用户摘要公开等级。
- 新增温油钱包、北京时间每日签到、用户/主题帖打赏和私密收支流水接口。
- 主题帖公开累计收到的温油总额；用户主页公开累计被打赏总额与次数。
- 新增 `tip`、`level_up` 通知和温油相关业务错误码；主题帖智能排序纳入温油贡献。

## 3.0.0-dev.20260807.2

- 修正 ValidationPipe 参数错误为 `40000 VALIDATION_ERROR`，与已发布错误码契约一致。
- OpenAPI 为所有响应声明请求 ID 和契约版本头，429 额外声明 `Retry-After`。
- 新增 FCM data v1 JSON Schema 与黄金样例，固定通知/私聊的最小导航载荷。
- 澄清移动端 `X-Client-Platform` 必传规则和私聊推送能力，HTTP 路由与业务响应字段不变。

## 3.0.0-dev.20260807.1

- 变更分类：生成接口破坏性、HTTP 线协议向后兼容。
- 固定 lowerCamel operationId、server、鉴权模式和具名成功 envelope。
- 分页 meta 在分页操作中改为必填；清零匿名响应和空查询 schema。
- 新增移动端元数据、设备注册、媒体衍生地址、通知 target，以及创建幂等字段。
- 现有 REST 路由和旧响应字段不删除；后端先部署，Web 随后重新生成类型。

## 2.3.0-dev.20260807

- 向后兼容新增用户表情收藏和 Markdown v2 协议。

## 2.2.0-dev.20260807

- 向后兼容新增主题帖标签精确筛选。

## 2.1.0-dev.20260806

- 向后兼容新增一对一私聊。

## 行内组合测试契约 v1

- 新增独立 32 种 marks / 1,024 个有序邻接组合语义 fixture 与 schema，保留 v7 原有 48 条操作。
- 允许行内代码外层组合粗体、斜体、删除线与链接，覆盖边界、字面定界符、实体、空格与反向选择。
- API/OpenAPI、Markdown v5 编号和 Foundation Token 均无变化，不生成新 SDK。

## 5.33.0-dev.20261004.1

新增帖内 RP 身份 v1、独立身份设置和角色卡、历史发言和提及快照、409 身份确认及兼容头像引用；见 [接口语义](../docs/thread-identity.md)。
