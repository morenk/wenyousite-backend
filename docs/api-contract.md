# API 契约发布流程

## 阅读和消息

兼容版本 `5.47.0-dev.20261229.1` 先发布后端，再接入客户端。既有接口字段、默认参数、Markdown 协议和旧消息均保持兼容。回退客户端可继续使用原接口，回退服务保留新增表和可空外键。

- [私有楼层收藏](modules/bookmarks.md)使用单独的 `/post-bookmarks` 资源，主楼层与楼中楼均按稳定 ID 定位。
- [首页](modules/threads.md)为登录用户提供本人已参与和整帖订阅状态，非首页场景沿用原卡片。
- [通知](modules/notifications.md)支持 `unreadOnly`，全部已读仍覆盖所有分组。
- [私聊](modules/direct-messages.md)发送时可选 `replyToMessageId`，授权读取时提供 `replyTo`。会话详情的 `firstUnreadMessageId` 和消息页的 `fromMessageId` 可定位跨页未读消息。

帖子导出兼容版本 `5.46.0-dev.20261217.1` 新增 HTML ZIP 与独立图片限额错误码，省略 format 的 BOTH 默认不变。Web / Mobile 使用显式 HTML 默认；包结构、静态渲染和重试边界见[帖子导出](thread-export.md)。

## 站务通知与维护公告

`5.45.0-dev.20261215.2` 即时发送请求保留开放的 `payload` 对象与可选标题校验，响应通过 `NotificationPayloadResponseDto.title` 读取。生成客户端不得将任意键与内联固定属性混为同一类型。[真实接口消费样本](../scripts/fixtures/admin-delivery-consumer.json)只替换隔离运行产生的标识与时间。

`5.45.0-dev.20261215.1` 为用户端补齐系统通知标题与来源，计划及即时通知均可校验并关联公开主题。已发送的站务正文独立于目标可见性，跳转只读 `target`。后台受众、计划、历史和设置语义见[管理后台](modules/admin.md)，已读及失效规则见[通知](modules/notifications.md)。`GET /meta` 的可选 `maintenanceNotice` 只包含当前生效的公示字段。Web 与 Flutter 按已提交 OpenAPI 生成类型，缺失新字段时沿用原流程。

Android 匿名下载 JSON、固定构建 GET/HEAD、范围请求和迁移见 [下载网关契约](app-download-gateway.md)。字段以已提交 OpenAPI 的 `AndroidDownloadInfoDto` 为准。`5.32.0-dev.20261003.1` 增加可选随机浏览器 Cookie、持久设备/IP 每日尝试次数和 `X-Download-Limit-Reason` 响应头；HEAD 仅预检，GET 与字节预算原子预占。无 Cookie 旧 APP 仍可直接 HEAD/GET，受 IP 总次数限制；info 的 release/status 不受当前访客次数影响。

## 事实源与优先级

字体后台 `5.44.0-dev.20261024.3` 新增简化提交、恢复、20 条管理列表与原子批量顺序接口；流程、幂等和兼容边界见[字体管理契约](admin-font-management.md)。FontJobDto 的可选/可空 submissionId 返回准确任务绑定；详情或刷新用它恢复处理，不猜最新提交。运行实现接入提交账本、独立版本处理器及原子目录事务；本轮接口形状固定，部署仍另行批准。

1. `src/**` DTO、控制器装饰器与统一响应拦截器定义运行时和源 schema。
2. `contracts/openapi.json` 是经过评审、供 Web/Flutter 生成代码的固定契约产物。
3. `docs/api-endpoints.md` 与 `docs/error-codes.md` 是自动生成的人类索引。
4. 手写模块文档只解释跨请求流程和业务语义，不复制完整 schema。

若四者冲突，先修正运行时代码或装饰器，再重新生成产物；不得手工修改生成文件掩盖差异。

## 版本规则

- `MAJOR`：删除/重命名字段或端点、收紧必填、改变认证或响应语义。
- `MINOR`：向后兼容的新端点、可选字段、错误码或能力。
- `PATCH/dev`：文档、schema 精度和非破坏性修正。

每次契约内容变化必须更新 `API_CONTRACT_VERSION` 与 [`contracts/CHANGELOG.md`](../contracts/CHANGELOG.md)。`openapi:check` 会与 Git 中上一份冻结产物比较，拒绝同版本不同内容；运行时通过 `/api/v1/meta` 与 `X-API-Contract-Version` 暴露版本。

## 本地流程

```bash
pnpm contract:generate
pnpm docs:generate
pnpm openapi:check
pnpm docs:check
```

`openapi:check` 同时检查实时导出与已提交产物一致，因此忘记重新导出会直接失败。生成文件必须随实现提交；现有 Web 仓库通过同步脚本固定同一份字节内容，Flutter 仓库建立后必须采用等价门禁。

## OpenAPI 约束

- OpenAPI 3.0.x、稳定且唯一的 lowerCamel `operationId`。
- 每个操作显式标注 `public` / `optional` / `authenticated` / `appeal` / `admin` 认证模式。`appeal` 的两个 Bearer security requirement 是二选一。
- 每个成功响应引用具名 envelope component；分页 envelope 必含 `meta.cursor` 和 `meta.hasMore`。
- 错误统一为 `ApiErrorEnvelope`，业务代码只依赖 `BusinessErrorCode`。
- 每个响应显式声明 `X-Request-ID` 和 `X-API-Contract-Version`；显式 429 响应额外声明 `Retry-After`。
- 查询参数不允许空 schema，本地与生产 server 均显式声明。
- 未知响应字段必须被客户端忽略；可扩展枚举在客户端必须有 unknown fallback。

## 客户端消费

Web 与 Flutter 不直接下载线上 `/api/docs-json`。发布分支同步固定的 `contracts/openapi.json` 后再生成客户端，生成器版本也应锁定。生成结果的 diff 属于契约评审的一部分；出现非预期删除、nullable/required 变化或大量匿名模型时阻止合并。

移动端范围以 [`mobile-v1-operation-coverage.json`](../contracts/mobile-v1-operation-coverage.json) 为唯一覆盖清单，以 [`mobile-v1-golden-fixtures.json`](../contracts/mobile-v1-golden-fixtures.json) 固定跨端协议旅程。OpenAPI 中的全部 operationId 必须在生成清单中且仅分类一次；状态改为 `implemented` 时必须记录自动测试证据，手写文档不复制容易漂移的接口总数。

合同 `5.15.0-dev.20260902.1` 起，登录客户端可使用 `stickersImportMomentImage` 或 `stickersImportMomentCommentImage`，分别提交动态/评论 ID、`mediaId` 和稳定的 UUID v4 `clientRequestId`，并轮询既有 `StickerImportResponseDto`。Windows 移动端同步 `contracts/openapi.json` 后再生成客户端；父动态不可见按 `MOMENT_NOT_FOUND` 处理，评论来源不合法按 `STICKER_NOT_FOUND` 处理，VPS 不修改移动端生成物。

合同 `5.15.1-dev.20260903.1` 起，`/meta.markdownContractVersion` 声明为 `5`。Web 与已审查的移动端可为独立普通图片块写入左、中、右对齐标记；v4 客户端继续通过能力门控读写无图片对齐标记的兼容正文。

合同 `5.16.0-dev.20260903.1` 起，已发布主题帖的 OWNER/COLLABORATOR 可通过 `POST /threads/:id/export` 获取包含 Markdown 与 TXT 的同步 ZIP 档案；移动端暂不在本切片接入该能力。

合同 `5.16.0-dev.20260903.2` 起，导出档案使用分类展示名称、北京时间和“回复”层级文字；表情仅保留文字，不打包表情媒体。

合同 `5.16.0-dev.20260903.3` 起，导出请求可选择仅 TXT、仅 Markdown 或两者都要，默认两者都要。

合同 `5.16.0-dev.20260903.4` 起，导出 ZIP 及正文文件使用安全化后的帖子标题命名；Web 优先读取 UTF-8 `filename*`，中文标题可正确保存。

合同 `5.16.0-dev.20260903.5` 起，楼主和协作者可通过 `POST /posts/:id/pin` 与 `DELETE /posts/:id/pin` 管理所属子贴的主楼层置顶；每个子贴最多 10 条，楼层列表首屏优先返回置顶楼层，楼中楼不支持置顶。移动端需在 Windows 同步契约后接入。

合同 `5.16.0-dev.20260904.1` 起，签到的 `experienceAwarded` 在日活经验已由首次有效行为领取时返回 `0`；主题帖、私帖激活、楼层/回复、动态评论、获赞和打赏经验由服务端按北京时间分项限额、按不同互动用户去重，旧客户端无需新增接口或字段。

合同 `5.17.0-dev.20260905.1` 为导出增加 413/429 边界，媒体绑定发生回收冲突返回 409。既有请求形状和状态枚举保持兼容，Windows 客户端应提供重试提示，并统一“已完结”文案。

合同 `5.17.0-dev.20260905.2` 改变推荐排序策略，保持原有枚举、查询参数和分页形状；推荐缓存恢复失败返回 503，客户端沿用错误态与重试入口。

合同 `5.18.0-dev.20260905.1` 新增可选 `includeBody` 与响应 `kind`。默认 FLOOR 的字段和值保持原样，显式开启的 BODY 与原有楼中楼结果都允许空楼层号。搜索采用 OptionalAuth；匿名仍可用，有效身份按已有拉黑关系过滤，无效凭证遵循统一 401。双向隐藏是补齐已有权限承诺，沿用 404/403 错误 envelope；本切片以兼容的 5.x MINOR 演进，避免触发旧移动端仅支持主版本 5 的启动门控。Windows 跟进与验证证据见 [本轮交付记录](backend-hardening-20260905.md)。

### 普通回车与引用空行候选

2026-09-08 补齐单层引用中独占 `<br />` 的安全空行语义，HTTP DTO 与 Markdown v5 版本不变；非独占或带属性 HTML 继续拒绝。输入及阅读预期固定于 [回车语料](../contracts/markdown-editor-newline-v1-fixtures.json)。已有请求保持兼容；新引用空行的编辑需更新后的 Web 与 Android，双端结果仍待负责人验收。

普通正文对齐回车的输入规则修订为 newline v1 revision 2：Enter 新段恢复左对齐，自动折行保留整段对齐；继续使用现有 Markdown v5 段落边界和空段标记，HTTP DTO/OpenAPI 无变化。详见 [精确排版示例](modules/markdown-content.md#普通正文手动-enter-的对齐边界newline-v1-revision-2) 与 [Windows 同步说明](mobile-client-guide.md#revision-2-同步与-windows-验收)。


## 帖子列表封面播放读模型

列表 `preview` 从原始正文识别合法对齐元数据后生成紧凑纯文本；有封面时省略可见图片节点，不重复显示 `[图片]`。首图默认左对齐、居中或居右均不泄漏合法对齐标记；代码、转义及非法或孤立标记保持字面身份。Web 与 Mobile 直接消费同一摘要，无需客户端清理标记或迁移正文；此修复不改变 HTTP 字段、Markdown v5 或封面选择规则。

HTTP 契约 `5.19.0-dev.20260909.1` 在所有主题帖列表卡片增加 `coverMedia`，保留 `coverImages`（最多一张）兼容旧客户端。首页（含推荐/最新等排序）、搜索主题帖、本人/公开收藏、用户创建/参与和本人协作主题帖均使用相同读模型。仅取可见默认主贴正文的第一张普通图片，跳过代码与站内表情；不改变既有权限过滤、排序和分页。

| 字段 | 含义 |
| --- | --- |
| `coverMedia: null` | 没有普通封面图片 |
| `coverMedia.url` | 与 `coverImages[0]` 相同的原始播放 URL，不意味着应立即加载 |
| `coverMedia.animated: boolean \| null` | 可信动画属性；无法确定时为 `null` |
| `coverMedia.posterUrl: string \| null` | 静止状态专用首帧静态图，无法确定时为 `null` |

新处理的 `RICH_CONTENT` / `LEGACY` 媒体增加 `_poster.webp`：固定第一帧、最长边 800、保持原比例且不放大小图；客户端按卡片布局裁切。不复用方形 thumbnail，通用媒体接口仍只暴露原有 thumbnail/feed/medium。Worker 在全部对象上传成功后与 `COMPLETED` 一起登记 `Media.posterUrl`；失败、重复领取和删除中记录不能提前宣布可播放，回收原媒体时同时删除 poster。

列表按精确原始 URL 去重并批量查询媒体，不逐条请求数据库或对象存储，不推断外链、签名参数或相似路径。无完成登记的历史 GIF 即使 `animated=false` 也返回 `animated=null, posterUrl=null`；历史 JPEG 或现有静态归一化 WebP 且 `animated=false` 可返回母版静态 URL。PNG 等无法证明为静态的旧记录保持未知。重复 URL、处理中、删除中或找不到的媒体同样保持未知。

消费者不得根据文件后缀判断动画，不得把未知 `posterUrl` 回退成原 GIF。缺字段的旧响应、未知或外部图片应展示占位并保留进入详情的操作，不在列表请求原图。已登记动画只有在停稳后选中时加载播放 URL，未选中只加载 poster。契约示例见 [共享语料](../contracts/thread-cover-media-v1-fixtures.json)。

新增 nullable 列与索引，无生产数据回填；匿名首页缓存使用新 shape 版本并拒绝缺少字段的旧缓存。兼容后端先上线，消费者随后；代码回滚保留新增列及已有对象，禁止通过删列回退。历史缺 poster GIF 的补生成另行评审。


### 可选列表动画预览（5.20）

`coverMedia.previewVariants` 为 optional + nullable，最多两项，每项仅含 `url`、单帧 `width` / `height` 及完整文件 `bytes`（均为正整数），按单帧像素面积升序。目标档位长边 480 / 800，不放大原图，同实际尺寸去重；只发布比原 GIF 更小且保留逐帧时长、循环与画面语义的有效动画 WebP。该字段不改变正文原图 `url` 或静态 `posterUrl`，不表示支持动画 WebP 上传。

客户端根据封面绘制宽高乘设备像素比，选择宽高均够用的最小档；没有够用档则取最大有效档。只允许中心选中的一张加载动画。旧服务省略字段或没有有效档返回 `null`，只有 `animated=true` 且独立 `posterUrl` 已确认的媒体可受控回退原图；未知/外部媒体仍只显示占位。预览加载失败同样先回静态首帧，避免无限重试或把所有候选原图预取。

预览是可选优化：基础原件与必需首帧先成功，再在共享截止时间内生成/上传变体；预算同时考虑队列等待及客户端处理窗口。超预算或优化失败不让基础上传失败。资源采用策略版本和独立尝试 key，发布后 URL 固定，沿用该媒体当前公开缓存语义，不改对象存储权限、域名或 CDN；原图与旧对象不删除。

失败补偿通过独立尝试账本记录精确对象 key；发布与媒体完成在同一事务内确认，清理先取得状态领取权，不能删除已发布或新尝试的资源。删除失败及可能迟到的对象仍保留重试证据，基础媒体最终回收包含所有尝试资源。契约兼容语料同时覆盖无该字段的前一阶段服务、null、单档和双档。

块边界 v1 将无前置空行的精确对齐标记作为顶层边界，组合预期见 [共享语料](../contracts/markdown-block-boundary-v1-fixtures.json)。HTTP DTO、错误码、OpenAPI 和 Markdown v5 均保持不变，无数据库迁移；错误行映射原始源码，不把解析分隔写入正文。

## 收藏夹可见数量

契约 `5.20.1-dev.20260911.1` 修正收藏夹计数：`GET /bookmarks/folders` 的 `bookmarkCount` 表示当前用户在该夹可见的主题帖收藏总数，使用与 `GET /bookmarks?folderId=...` 相同的已发布、未删除、私密成员及双向拉黑规则。`GET /moments/bookmark-folders` 的 `momentBookmarkCount` 使用与动态收藏列表相同的未删除及双向拉黑规则；已注销作者历史动态仍按既有规则可读。旧主题目录的 `momentBookmarkCount` 继续按本人同名动态夹计算，但也只计可见条目，无同名夹为 0。

计数不受 `limit`、游标或当前页长度影响。收藏、取消、移动或内容/权限变化后，客户端应重新获取相应目录与列表；独立请求之间若发生状态变化，可能短暂反映不同时间点。数量变为 0 不代表删除了历史收藏；恢复可见性后重新读取会重新计入。默认夹排序、目录归属校验、公开收藏隐私和旧目录 ID 映射保持不变。

Web 与 Flutter 应同步本版本固定 OpenAPI，验证“数量 0 + 空列表”、跨页总数、状态变化后刷新，以及主题/动态目录独立性；不得用第一页条数替代服务器总数。Foundation 同步接口说明；Flutter 生成与设备验收只在 Windows 执行。

后端回归入口为 `pnpm test:integration:bookmark-count`：由[隔离 runner](e2e-isolation.md)启动独立 PostgreSQL/Redis 进程，随机数据库迁移及应用角色查询均限定于本次登记的进程，结束后清理本次资源。`DATABASE_URL` 和 `BOOKMARK_COUNT_TEST_APP_URL` 由 runner 私下生成，不得传入公网运行环境凭据。

## 富文本测试契约与 HTTP 边界

[富文本多步行为与结果契约](modules/rich-text-behavior.md)复用现有 Markdown 正文，仅增加合成用例、独立结构预期及离线校验。HTTP DTO/OpenAPI、持久化字段和运行 `/meta` 均不变。后端对未知协议、原始 HTML 和非法业务节点继续通过现有校验拒绝；客户端不能将安全阅读降级的结果静默覆盖原文。

## 主贴发言权限的聚合保存

聚合事务的数据库锁等待超过 2 秒时，确认事务回滚后沿用 HTTP 409 / `OPTIMISTIC_LOCK_CONFLICT(40002)`；客户端保留输入，刷新版本再由用户重试。服务端不自动重放事务，未知 `P2028` 或其他数据库故障仍走既有 500 envelope。请求／响应 DTO、业务错误码及 OpenAPI 无新增字段。

`PATCH /threads/{id}/aggregate` 接受可选 `defaultSubthreadPostingPolicy`，枚举复用子贴发言策略。`PARTICIPANTS` 允许有权访问的登录用户，`COLLABORATORS` 允许楼主和协作者，`PLAYERS` 另允许已标记玩家；可见性、拉黑等限制继续生效。

楼主和协作者通过已有管理授权保存；协作者仍不能提交 `visibility` / `published`。权限与元数据、正文和标签处于同一事务，沿用 `version`、`defaultSubthreadVersion`、`bodyVersion`；标题与权限同时改变时默认子贴版本只递增一次。省略权限字段保留现值，其他子贴不更新。

客户端从详情 `defaultSubthreadId` 对应子贴读取 `postingPolicy` 和 `version`，纳入各端现有设置页统一保存；不将缺失值当作开放权限覆盖。成功后用最新详情刷新策略、版本及 `postingCapability`；409 或校验失败保留本地输入。仅新增发布后的设置入口，创建流程与默认开放策略不变。

## 完整动画展示资源兼容演进

新增统一 `display` / `avatarDisplay` 与正文 `mediaDisplays`；来源身份和旧字段保留，历史补处理及删除原件尚未执行。详细字段、跨场景选择和发布边界见[完整动画 WebP 展示契约](media-display.md)。

## 自定义收藏夹重命名与删除

契约 `5.23.0-dev.20260913.1` 兼容新增以下 `@Auth()` 写接口（路径均带 `/api/v1` 前缀）：

| 路径 | PATCH operationId / 响应 data | DELETE operationId / 响应 data |
| --- | --- | --- |
| `/bookmarks/folders/{id}` | `bookmarksRenameFolder` / `BookmarkFolderResponseDto` | `bookmarksDeleteFolder` / `DeleteBookmarkFolderResponseDto` |
| `/moments/bookmark-folders/{id}` | `momentsRenameBookmarkFolder` / `MomentBookmarkFolderResponseDto` | `momentsDeleteBookmarkFolder` / `DeleteBookmarkFolderResponseDto` |

PATCH 请求 `{ name: string }`，trim 后必须为 1–24 个字符，否则 400；两类目录分别唯一，可跨类型同名。成功 200，返回对应现有目录 DTO 和可见计数。DELETE 成功 200，`data` 明确包含 `deletedFolderId`、`destinationFolderId`，不是空响应；在单一事务内确保默认夹存在并迁移所有收藏，包含当前不可见项，不取消收藏、不修改收藏时间或内容收藏总数。

默认夹保护、重名返回 409；不存在或非本人目录统一 404；并发/外键冲突整体回滚，返回可重试 409。未登录返回 401；写权限由认证层控制。新动态管理接口只使用真实动态目录 ID，旧收藏调用的主题目录兼容映射保留。无 migration、无弃用或清理，Foundation 审查理由及消费端刷新规则见[收藏模块](modules/bookmarks.md#自定义收藏夹管理)。Web 与 Windows Flutter 必须消费本版本已提交 OpenAPI，VPS 后端验证不代表移动端门禁通过。


### 综合管理后台兼容扩展

新增管理内容检索、详情、主题分类标签整理，以及用户详情活动日/可管理内容计数、看板动态产出指标。完整参数、安全排除与事务语义见[管理后台后端](modules/admin.md#综合内容管理)。旧隐藏列表及既有字段继续保留；消费者先接入兼容后端，再发布 Web。Mobile 只同步已提交 OpenAPI 快照及操作覆盖表。

管理登录 `POST /admin/auth/verify` 的可选 `rememberDevice` 默认为 false，true 选择固定七天 Cookie/会话期限并跳过短空闲检查。仅登录验证接受此字段，step-up 不变；`session.idleMinutes` 返回有效上限（30 或 10080），后者不表示滑动续期。旧会话不自动延长，详细规则见 [管理后台](modules/admin.md)。

## 本人关注与粉丝管理

契约 5.25.0-dev.20260922.1 新增 DELETE /users/me/followers/{id}（路径带 /api/v1 前缀），使用 @Auth() 写权限。路径 id 是粉丝，列表所有者固定取登录身份；只删除对方 → 本人的关注，保留本人 → 对方。不发送通知，允许对方重新关注，关系不存在也返回 MessageResponseDto 成功。取消关注继续使用 DELETE /users/follow/{id}，回关使用 POST /users/follow/{id} 及原关注通知规则。

GET /users/following、GET /users/followers 和 /users/{id}/following|followers 在 id 为当前查看者时，为每行返回 viewerIsFollowing、viewerIsFollowedBy 两个布尔值，分别表示本人 → 行用户和行用户 → 本人。匿名和查看他人列表省略字段。两个字段在 schema 中可选以兼容旧服务，缺失不是 false。列表批量投影，沿用双向拉黑可见性且排除软删除账号。

GET /users/me 与有效用户的 GET /users/{id} 中，`_count.following` / `_count.followers` 使用同一查看者下对应列表的过滤口径：排除已注销账号，登录查看时排除与查看者双向拉黑的账号；匿名查看没有查看者拉黑条件。注销不会删除历史关注关系，但这些关系不再计入人数。`5.27.1-dev.20260928.1` 为既有统计口径纠错，字段与类型不变；OpenAPI 说明发生变化，按产物版本门禁递增 PATCH。

本人及登录公开资料直接查询数据库；游客公开资料沿用最长五分钟缓存，命中期间可能与实时列表不同。部署此纠错后，旧游客缓存自然过期再采用新过滤，不要求生产清缓存；关注、取消和移除操作的游客缓存失效机制不在此次变更范围。

取消关注、移除粉丝和关注按同组有序用户行锁串行写入；最终状态取决于锁后实际提交顺序。成功后消费者刷新本人资料、相关主页、列表和计数；网络超时先读取核对，不自动重放移除请求。本人列表的行内管理、统一细描边按钮与移除确认依 Foundation 交互规范实现。

## 全屏图片连续浏览

兼容契约 5.26.0-dev.20260922.3 新增 [图片图集查询](image-gallery.md)。Mobile 先显示点击图片，再接入双向分页；Web 保留原查看交互，新增契约只同步类型与夹具。共享位置测试见 `contracts/gallery-image-occurrences.json`，重复 URL 按位置保留，贴纸仅按 title 前缀排除。权限丢失 404 必须清除对应缓存图，40900 重新打开会话，40926 保留当前图片并提示稍后再试。

## Android 版本说明（兼容增量）

`/meta` 既有结构与升级策略不变，兼容契约版本提升至 `5.27.0-dev.20260927.1`。版本说明独立保存，身份为 `platform=android`、`versionName`、`buildNumber`；同平台/build 唯一；从未确认的草稿可在 PATCH 中修正 versionName，首次确认后身份固定。目前拒绝 iOS，本功能不新增推送。Mobile 更新前／升级后提醒由客户端消费公开详情并管理本机展示状态，见 [客户端接入要求](mobile-client-guide.md#android-更新前与升级后提醒)；App 独立历史入口移除不改变以下 HTTP 契约或历史数据，不新增服务端已读字段，契约版本保持不变。

- `GET /mobile-releases?platform=android&limit=20&cursor=...`：匿名可读，按 build 倒序，仅公开已成功晋级的确认快照；分页为 `data: PublicMobileReleaseDto[]` 和 `meta: {cursor,hasMore}`。空历史返回空数组。
- `GET /mobile-releases/android/:buildNumber`：公开详情，不存在与未发布均返回 404；包含平台、版本名、build、摘要、逐条内容、revision、首次发布时间，不返回草稿、管理身份或下载 URL。
- `GET /admin/mobile-releases?platform=android`、`GET /admin/mobile-releases/:id`：后台 Cookie 管理会话可读草稿、确认和已发布快照。
- `POST /admin/mobile-releases`：ADMIN/SUPER_ADMIN 创建，HTTP 201；提交身份、summary、items。
- `PATCH /admin/mobile-releases/:id`：提交完整 summary/items 和最后读取的 revision，可选 versionName 仅用于从未确认草稿纠错，HTTP 200；普通管理员只能编辑尚未发布记录。编辑增加 revision，保留旧确认和公开快照。
- `POST /admin/mobile-releases/:id/confirm`：SUPER_ADMIN 提交 revision，HTTP 201；确认当前草稿。未发布版本进入 READY，等待受限发布通道；已发布版本原子替换公开文案，首次 publishedAt 保留。同 revision 重复确认幂等并保留 confirmedAt。此操作不构建、上传或晋级安装包。

所有管理写操作复用 `X-CSRF-Token`。summary 最多 200 字符；items 为 1–30 条，每条最多 500 字符；全部必须包含非空白字符，服务端去首尾空白。纯文本不解析 Markdown/HTML，客户端必须按文本渲染。

管理 DTO 的 `status=DRAFT|READY|PUBLISHED`，`hasUnconfirmedChanges` 表示草稿 revision 与确认 revision 不同；`confirmed` 和 `published` 是可空快照，`publishing` 表示受限通道正在处理，期间拒绝编辑/确认。状态 PUBLISHED 不代表正在编辑的草稿已经公开。

重复 build、revision 竞争或发布锁统一为 HTTP 409 / `CONFLICT=40900`；非法游标为 HTTP 400 / `INVALID_CURSOR=40007`。权限不足为 403，客户端不可把 409 自动覆盖提交。审计枚举新增 `MOBILE_RELEASE_UPDATED` / `MOBILE_RELEASE`，记录操作及 revision，不保存文案正文；Web 操作日志需提供“移动版本说明”标签。

## 楼层与楼中楼编辑时间

契约 `5.28.0-dev.20260929.1` 在 PostBaseResponseDto 新增可选、可空 ISO 8601 `editedAt`。创建与历史记录为 null；正文编辑（包括 BODY upsert 和聚合保存）只在规范化后实际持久正文改变且事务成功时设置服务端时间。无改动保存保留既有 editedAt；失败、取消、置顶、删除恢复与发布骰子结算不会产生编辑记录。迁移仅新增可空列，不根据 updatedAt 推算或回填历史。

字段覆盖楼层列表、内嵌回复、回复分页、帖子详情、创建和编辑响应。Web / Mobile 的主楼层、楼中楼预览和独立回复页使用 `editedAt ?? createdAt`，存在 editedAt 时仅显示“编辑于…”并沿用现有时间格式与时区；字段缺失或 null 保留原发布时间展示。读屏、悬停及 time 元素同样使用所显示的时间。主题信息、子贴正文与最新回复摘要的展示范围不变，列表继续按既有楼层号或 createdAt 排序；updatedAt 和 version 不用作编辑依据。兼容后端先发布，消费者随后接入，旧消费者忽略新增字段。

## 私帖邀请链接重复分享

契约 `5.29.0-dev.20261001.1` 新增无请求体的 `PUT /threads/{id}/invite-link`（`threadsEnsureInviteLink`），返回 200 与现有 `InviteLinkResponseDto`；认证与归属沿用敏感写操作，仅已发布私帖楼主可用。重复、并发及跨设备取得同一个当前 token；不存在时才原子创建，不修改成员。

当前 Web / App 只保留点击即复制的“复制邀请链接”操作，每次向服务端调用 PUT 取得当前链接；不显示独立标题、常驻说明、重置按钮或重置确认，正常态和复制成功后不展示链接正文。接口失败仅提示获取失败，不调用 POST；剪贴板失败才就地展示本次已取得的链接供手动复制，区分接口错误与复制失败。

请求期间禁止重复操作；开始新请求、关闭、切号、离开或失去分享资格时清理内存中的邀请凭据，不写日志或独立持久缓存。Web 与 Windows Mobile 按精确提交记录接入文档来源；HTTP/OpenAPI、DTO 和契约版本仍为 `5.29.0-dev.20261001.1`，本轮交互简化不要求新增机器契约或生成物。Foundation 只补充交互说明，不发布组件或 Token 版本。

`POST` / `threadsCreateInviteLink` 继续兼容旧客户端主动重置，本轮不删除接口或改变其语义；当前消费端不提供该操作。旧客户端重置结果不明时不得自动重发 POST，可通过 PUT 取回当前链接。重置后旧链接预览、加入对所有人均失效；已有成员仍从帖子入口访问。

## 大讨论串定位

固定编号、有界双向窗口、置顶去重与筛选错误语义见 [讨论定位契约](discussion-navigation.md)。

## 帖内 RP 身份

新增兼容身份设置、发言确认、历史作者和提及投影；详见[帖内身份 v1](thread-identity.md)。

## 帖内身份逐条选择

`5.33.0-dev.20261005.1` 为新发言与首次 BODY 增加可选 identityMode=ACCOUNT/RP；账号模式独立于 RP 确认状态，RP 模式必须有效 token，成功请求幂等比对包含 mode。已有正文编辑保留发表身份，缺省 mode 继续兼容。完整权限、错误与历史规则见 [帖内身份契约](thread-identity.md)。

## 每帖多角色兼容扩展

`5.34.0-dev.20261005.1` 新增每账号每帖十角色集合/身份卡，四创建 DTO 增加可选 identityId。旧 single 身份、账号级 @、Markdown5 与 userId 筛选继续兼容。稳定角色 ID、归档/配额、默认选择、确认 token 和幂等规则见 [帖内身份](thread-identity.md)。

## 平级身份提及兼容扩展

`5.35.0-dev.20261005.1` 提供 Markdown6 能力协商，激活版本仍5。八个正文/草稿 DTO、平级候选与显示投影见 [角色提及契约](markdown-v6-role-mentions.md)。

## RP 身份资料楼层引用

可选能力、profilePostId/clearProfilePost、当前可读状态与原文读取规则见 [资料楼层契约](rp-identity-profile-post.md)；不改变原帖权限或 Markdown 源。

## 正文音频兼容扩展（5.37.0-dev.20261016.1）

新增可选 audioUpload 能力、RICH_CONTENT_AUDIO 用途、durationMs/failureCode 与正文 mediaAudios；普通无 title 链接保留旧端兼容，旧图片/列表/正文不迁移、不删除。详见[正文音频 v1](audio-upload.md)。

音频准入兼容扩展5.38.0-dev.20261017.1：签发新增HTTP429业务码42901活动名额/42902 UTC日输入预留；重签、晚确认可返回42901，同mediaId不重复扣费。成功DTO与Markdown不变，详见[音频预算](audio-upload.md)。

## 文本颜色 v1

主题正文/楼层/回复与草稿独立声明 `textColorVersion: 1`；读取头 `X-Text-Color-Version: 1` 与原 Markdown 6 头并行，响应 Vary 包含两者。能力、关闭新写、格式白名单、错误码及旧端覆盖保护见 [文本颜色 v1](markdown-text-color-v1.md)。

合并版本5.39.0-dev.20261017.1同时包含文本颜色v1和音频准入预算，兼容保留双方能力、成功字段及错误码。

文本颜色旧端展示副本的对齐边界兼容修复见[颜色契约](markdown-text-color-v1.md)：DTO、header、meta 和 OpenAPI 均不变；新增回归语料不构成新写能力扩展。

文本颜色与安全空段兼容修复复用既有块边界，保留合法空段后的彩色标题、列表、引用与对齐内容；DTO、能力、错误码及 OpenAPI 均不变。具体语料与拒绝边界见[颜色契约](markdown-text-color-v1.md)。

## 主题底栏互动总数

详情新增可选 `bookmarkCount` / `subscriberCount`；新后端始终返回真实非负值，旧响应缺失必须保留为未知。写成功后重新读取详情；具体范围和升级顺序见[主题互动人数](thread-action-counts.md)。

## 文本字体 v1

主题正文与草稿新增独立 `textFontVersion: 1` / `X-Text-Font-Version: 1`，与颜色在同一受控 span 组合。旧端读取安全降级、覆盖历史字体正文返回 409/40019。能力、新写门控、错误码、目录和迁移顺序见[字体契约](markdown-text-font-v1.md)。

历史字体目录扩展 `5.41.0-dev.20261021.2` 引入 `designLanguage` 与 manifest 的 `deliveryMode`／`budgetException`；目录 1.1.1 曾包含 29 款已核验资产。该格式与旧不可变资源继续保留，当前 28 款目录及消费者同步方式以下节为准，详见[字体资源事实源](thread-font-assets.md)。

## 字体运行策略

HTTP `5.42.0-dev.20261022.1` 的独立 `GET /meta/text-fonts/runtime-policy` 绑定目录 1.2.0 的 28 款全分片 manifest。Web 活动集合为 28 家族；Mobile 快照为 868 个唯一资产／注册键、184,645,488 字节。当前 v2 删除 `originalAsset`、`originalWindowBytes`、`originalSfntBytes`，不为原件开放额外槽。小城退出当前可选目录；历史 ID／正文及旧不可变资源保留，按系统字体回退。

两端 `network` 必须包含 `timeoutMode: "idle-with-total-cap"`、`timeoutMs: 15000`、`maxTransferMs: 600000`：仅非空正文数据块重置 idle，实际请求开始后总传输最多 10 分钟，排队不计时。窗口、并发、元数据 64 KiB 流式上限和错误分类不变；未发布 v2 原型按同一 SHA 严格同步新形状。旧 v1 limits 及 15 秒总超时原义保持，未知策略回退旧限额。字段、拒绝边界和夹具见[运行策略](thread-font-runtime-policy.md)。文件输入账本不是 native/RSS 上限，Flutter 设备验收仍由 Windows／Android 完成。

## 动态字体 v2 兼容阶段

HTTP `5.43.0-dev.20261022.1` 新增独立动态目录、版本描述符、运行策略 v3 和正文 `data-wenyou-font-v2`。声明 `textFontVersion:2` 包含 v1/v2 混合保源；旧客户端不能覆盖含 v2 的原文。旧 v1 目录、资源和固定 manifest 策略 v2 保留。迁移字段、状态、预算和契约阶段可用性见[动态字体协议](dynamic-text-fonts.md)。

HTTP `5.43.0-dev.20261022.2` 明确 v1 导入撤回边界：支持 v2 的消费者须通过固定映射共用版本状态和本站网关，未知/404 不回退旧 manifest；28 款导入发布完成后才宣告 v2 支持。旧 v1 公共 URL/缓存无法立即收回，详见[兼容边界](dynamic-text-fonts.md#v1-导入后的撤回边界)。

HTTP `5.43.0-dev.20261022.3` 扩展管理审计动作和目标枚举，运行实现接入独立 Worker、私有对象存储和真实管理上传/处理/预览/发布链路。`textFontV2Supported` 取决于固定 28 款历史发布记录与有界私有存储探测，`textFontV2WriteEnabled` 还要求显式开关；帖子、讨论串、主题、聚合创建和草稿统一应用就绪门禁。关闭新写仍允许保留或移除原有引用。实现与隔离验收入口见[运行与历史导入](dynamic-text-fonts.md#运行与历史导入)，公网启用另按部署门禁执行。
