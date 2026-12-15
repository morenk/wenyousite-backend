# 管理后台后端

## 账号与安全边界

管理员身份继承一个已注册温油账号，不维护第二套用户资料。超级管理员发送邀请，用户以普通 Web 登录接受后获得 `ADMIN`；数据库只允许一个 `SUPER_ADMIN`，其身份只能通过显式移交变更。

管理后台使用独立的 HttpOnly Cookie 会话，普通用户 Bearer JWT 不能调用 `/admin/**`。登录需密码加邮件验证码；登录验证可选 rememberDevice，省略或 false 时会话保持 30 分钟空闲失效、8 小时绝对失效；true 时使用固定 7 天期限，跳过短空闲限制，请求和重新打开浏览器均不延长 expiresAt。Cookie 的 Max-Age 与固定期限一致，HttpOnly、Secure、SameSite 和路径保持既有设置。两种模式都限制每个管理员只有一个活动会话。账号管理、处罚、申诉推翻和运行开关等高风险操作还需最近 10 分钟内完成邮件 step-up。所有后台写请求同时校验 `X-CSRF-Token`。重新打开浏览器后通过现有 session 接口重新取得 CSRF；角色撤销、账号不可用、退出与后续登录均仍立即使旧会话失效。旧数据库会话迁移为 rememberDevice=false，不修改原期限。

前台与移动端的权力性功能使用独立的 `AdminBearerAuth` 边界：复用普通 Bearer 登录态并从数据库实时读取角色，只允许 `ADMIN / SUPER_ADMIN`，不要求独立站务会话、CSRF 或邮件 step-up。该边界只作用于明确声明的客户端权力接口，不放宽 `/admin/**`。

- `ADMIN`：案件、申诉、用户处罚、通知活动、分类标签、运行设置与审计读取。
- `SUPER_ADMIN`：包含全部管理员能力，并管理邀请、管理员撤销和超级管理员移交。
- 不允许处罚自己；普通管理员不能处罚管理员；任何管理员都不能处罚超级管理员。
- 首个超级管理员使用 `pnpm admin:bootstrap -- --email=...` 从已验证账号初始化。

### 事务与并发边界

- 发送邀请前释放同一收件人的过期记录。过期接受先提交过期状态，再返回冲突。邮件失败只撤销仍待接受的邀请，保留审计并允许重发。
- 同一邀请的接受和取消只能成功一次。管理员身份变化与处罚按用户编号顺序锁定参与账号，复核操作人权限。移交只接受未注销、未处于有效处罚中的普通管理员。撤权和移交同时撤销站务会话与普通刷新凭证。
- 案件结案和申诉复核先在事务中确认待办状态，再执行处置与审计。等待期间已结案的新举报进入新案。重复处置返回冲突，事务中途失败可重新处理。
- 后台审计列表与导出均隐藏旧版即时通知元数据里的正文，历史审计原件不变。标签改名、停用和颜色调整同时刷新标签及主题列表、详情缓存。

## 核心 API

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/admin/auth/challenge` | 校验账号密码并发送登录验证码 |
| `POST` | `/admin/auth/verify` | 验证验证码并建立独立站务会话 |
| `GET / POST` | `/admin/auth/session`、`/admin/auth/logout` | 获取或结束站务会话 |
| `POST` | `/admin/auth/step-up/challenge`、`/verify` | 高风险操作近期确认 |
| `GET` | `/admin/cases`、`/admin/cases/:id` | 案件队列与证据详情 |
| `POST` | `/admin/cases/:id/resolve` | 原子结案、处置并生成用户可见决定 |
| `GET / POST` | `/admin/appeals`、`/admin/appeals/:id/resolve` | 申诉复核、维持或推翻决定 |
| `GET` | `/admin/users`、`/admin/users/:id` | 用户与有效处罚 |
| `POST` | `/admin/users/:id/sanctions` | 临时暂停或永久封禁 |
| `POST` | `/admin/users/:id/sanctions/current/revoke` | 解除当前处罚 |
| `POST` | `/admin/content/:type/:id/hide`、`/restore` | 直接隐藏或恢复主题帖、帖子、动态及动态评论 |
| `POST` | `/moderation/content/:type/:id/hide` | 前台/移动端管理员以普通 Bearer 直接隐藏内容 |
| `GET` | `/admin/content/hidden` | 分页读取当前仍由管理员隐藏的内容及恢复可用状态 |
| `GET / POST` | `/admin/accounts`、`/admin/accounts/invites` | 管理员列表与邀请 |
| `DELETE` | `/admin/accounts/:id` | 撤销普通管理员身份和后台会话 |
| `POST` | `/admin/accounts/transfer-super-admin` | 移交唯一超级管理员身份 |
| `POST` | `/admin-invitations/:token/accept` | 当前普通 Web 账号接受邀请 |
| `GET` | `/admin/audit-logs`、`/admin/audit-logs/export` | 筛选审计轨迹或导出最多 10000 条安全 CSV |
| `GET` | `/admin/dashboard/*` | 概览、时间序列和分布统计 |
| `GET / POST / PATCH` | `/admin/thread-categories/*`、`/admin/tags/*` | 分类和标签注册表配置 |
| `GET / POST / DELETE` | `/admin/notification-campaigns/*` | 预览、排期、查询和取消站内通知活动 |
| `GET / PATCH` | `/admin/operations/settings` | 注册、内容写入和维护公告开关 |

完整方法、DTO 和错误响应以 `docs/api-endpoints.md` 与固定 OpenAPI 契约为准。

案件、申诉、用户、审计与通知活动列表均使用不透明游标分页；客户端必须把响应 `meta.cursor` 原样用于下一页，切换任一筛选条件后从第一页重新查询。案件支持状态、目标类型与举报原因组合筛选；申诉支持状态、目标类型与处置动作；用户支持关键词、角色与处罚状态；审计支持动作、目标类型、操作者、目标与时间区间；通知活动支持关键词、发送状态与跳转目标。可选查询参数保持向后兼容，未传时不缩小结果集。

主题帖分类以注册表管理：`slug` 创建时先去除首尾空白并转大写，随后必须符合 `^[A-Z][A-Z0-9_]{0,49}$` 且不可修改，作为主题帖外键和 Web/移动端契约中的稳定标识；管理员可随时修改名称、描述、排序和启停状态。分类是纯文本能力，不定义颜色或新图标/合并语义；旧 `icon / mergedIntoId` 仅作存储与线协议兼容。更新分类会失效主题帖列表和详情读缓存，历史主题帖继续通过原 slug 关联并立即显示新的名称。管理列表与公开发现列表都按 `sortOrder ASC, slug ASC` 稳定排序，后者只返回启用项。

直接内容处置与案件结案复用同一个 `ModerationService`：隐藏只接受当前公开可见且尚未删除的内容，写入 `deletedAt / removalSource=ADMIN / removedById / removalReason`；恢复只接受由管理员隐藏的记录，且父级主题帖、子贴或动态仍须可见。两条路径都会原子写审计，并在提交后失效主题帖排行、楼层/回复或动态投影。作者主动删除的内容不能通过站务接口改写来源或恢复。

当前隐藏内容列表直接聚合四类内容表中 `removalSource=ADMIN` 且 `deletedAt` 非空的记录，不以历史审计动作推断当前状态，因此已经恢复的内容不会残留。列表按隐藏时间使用不透明游标分页；帖子或评论的父级仍不可见时返回 `canRestore=false` 与中文阻塞原因，管理员应先恢复父级内容。

## 案件、决定与申诉

同一目标的未结举报聚合为一个 `ModerationCase`。案件详情保留每份举报的原因、补充说明和提交时证据快照；结案写入 `ModerationDecision`，包含政策代码、公开说明、内部备注和实际动作。举报状态、隐藏内容或用户处罚、会话吊销、决定和审计在同一事务提交。

用户可通过普通 Bearer，或通过账号密码换取的 15 分钟申诉专用 Bearer，读取与自己有关的决定并在决定后 30 天内提交一次申诉。专用凭据不创建普通会话、不能刷新，也不能访问其他业务接口，因此暂停或封禁不会切断法定申诉路径。管理员维持决定时只记录复核结果；推翻时撤销该决定造成的隐藏或处罚，并保留原决定和复核轨迹，不覆盖历史。

## 管理员邀请与席位

管理员列表只统计未撤销且仍在有效时间和闲置上限内的站务会话。过期邀请不再列入待处理，再次邀请时释放旧名额。邮件发送失败会取消仍待处理的本次邀请并记录审计，允许重新邀请。

接受和取消在同一待处理状态竞争，只有先提交的处理生效。撤销与移交会在事务内复核当前超级管理员、目标账号和原角色，再清除受影响账号的站务会话与刷新凭证。请求冲突应刷新核对状态，不能重复提交旧操作。

## 数据看板与运行开关

- 看板日期使用北京时间闭区间；默认最近 30 天，最长 366 天。`previous` 是紧邻当前区间的等长上一周期。
- DAU/WAU/MAU 只统计成功产品请求中的普通用户；管理员、匿名、失败请求和通知轮询不计入。
- 注册暂停只阻止新账号注册；内容写入暂停阻止发帖、动态、私聊和上传。登录、举报、申诉与全部站务接口保持可用。
- 运行设置最多缓存 5 秒。私聊发送使用 `direct-conversations`，会话标记已读不受暂停影响。
- `PATCH /admin/operations/settings` 保留超级管理员二次验证。可带读取时的 `expectedUpdatedAt`，冲突返回 409，重新读取并核对后再提交。省略字段保持原值，显式 `null` 清空，局部更新在同一事务按合并后的窗口验证。
- 维护公告只控制展示窗口，不隐式暂停服务。仅当标题、正文非空且开始时间 ≤ 当前时间 < 结束时间时，`GET /meta` 公开 `maintenanceNotice` 的标题、正文及起止时间。缺失、过期或读取失败时不返回公告。

## 审计与敏感上下文

治理写操作通过 `AuditService` 写不可变 `audit_logs`，记录 actor、动作、目标、理由和脱敏 metadata。永久审计事件不保存 IP 与 request ID；两者进入独立 `AuditSensitiveContext`，设置一年到期时间，避免把排障标识永久化。业务状态与审计同事务提交，且没有修改或删除审计事件的 API。CSV 导出复用 `csv-stringify`，输出 UTF-8 BOM 并启用公式注入转义。

## 通知活动

通知活动先按受众条件预估人数，再保存标题、正文、目标主题和发送时间。调度器每 30 秒领取到期活动。每批最多 500 人，在一个 PostgreSQL 事务内复核领取次数及游标、选择当前可达收件人、幂等写入通知并提交人数与进度。最后一批同时提交完成状态。活动可在发送前取消，状态为 `SCHEDULED / SENDING / SENT / CANCELED / FAILED`。

- 标题与正文去首尾空白，最多 60 和 1000 个字符。即时发送兼容无标题及旧结构化数据，指定用户通过 `GET /admin/users/search?q=` 搜索用户名、邮箱或精确用户 ID，去重后提交 `recipientIds`。每次提交 1 至 100 个 ID，优先于条件筛选，显式空数组或 null 拒绝处理。省略指定范围和条件仍为全站发送。
- `POST /admin/notification-campaigns/preview` 在顶层指定 `roles`；创建时放入 `audience`，空对象代表全站。指定角色时数组不能为空。即时指定用户不走计划接口。立即发送可用当前 ISO 时间，不能早于服务器时间 60 秒以上。
- 计划用 `destinationType=THREAD` 与 `destinationId`，即时发送用 `threadId`。目标提供已公开发布主题的 CUID，链接由客户端核验来源后提取。两种预览均返回可用的 `thread` 摘要，排除注销账户与双向拉黑的收件人；实际数量按最终入库结果记录。
- `GET /admin/notifications/system/history` 只返回可确认的人工通知记录。使用 `source=DIRECT` 可筛选即时发送，响应回显筛选来源。历史按接收者分页，不能将协作者变更或来源未知事件当作人工消息。用户删除自己的通知后该行不再存在。
- 调度器按发送尝试次数保护已领取计划。发送失败后保留游标，租约过期后重试，达到十次或目标不再公开则进入失败终态。重新发送前应核对已送达人次。后台只显示安全提示，不返回内部异常或游标。

### 人数与重试

- `recipientCount` 记录累计成功写入站内收件箱的人数。提交前异常会回滚本批通知和进度，重试时按当前可达范围重新选人。用户在提交后删除消息或变更角色，不回退已确认人数，也不会触发重发。
- 续租时兼容旧执行器留下的未确认批次。连续中断期间受众变化可能留下多批记录，更早的队列版本也没有批次游标。只在续租时通过活动索引核实游标之后人工系统通知的来源、活动编号与收件人事件键，一次汇总实存人数和末位收件人编号。已确认的历史人数不重算，无法追溯纠正旧执行器本身的高估。旧执行器确认前已被彻底删除的尾部记录没有可靠证据，无法从现有数据还原或保证不重发。

## 综合内容管理

`GET /admin/content` 按 type（thread 默认、post、moment、moment_comment）检索；可组合 q、精确 id、authorId、status（ACTIVE/HIDDEN，省略同时包含）、createdAfter/createdBefore。分类 category 和 tagId 仅用于 thread。每页 20 或 50 条，以 createdAt/id 降序；筛选绑定的不透明游标原样回传，修改筛选必须重置。

列表、详情及用户内容计数共用后台可见性策略：只包含已发布公开内容和管理员隐藏项，排除草稿、私密主题、作者删除项及其子项；删除子贴和作者删除父楼层/父评论的子项同样排除。管理员隐藏父级的子项仍可查询，但 parentHidden 为 true，canRestore 为 false。原隐藏列表保留兼容。

`GET /admin/content/:type/:id` 在一致快照内返回正文、上下文编号、绑定媒体和最近 20 条审计。主题帖正文仅取默认子贴 BODY；post 列表和计数只包含 FLOOR，精确详情允许通过相同可见性过滤的 BODY，以兼容旧编号定位；媒体仅来自已授权目标的附件关系，检查 COMPLETED/deletionClaimedAt 后复用 readMediaDisplay。客户端使用安全 Markdown/媒体组件，不通过上传者专用状态接口获取其他人的附件。

`PATCH /admin/content/thread/:id/taxonomy` 接收 version、reason 及可选 category/tagIds。省略保持原值；分类不可清空；空标签数组删除所有标签，最多 5 个且不重复。已有停用项可保留或移除，新绑定必须启用。分类标识去空白转大写。聚合行锁、乐观版本、关系修改和 THREAD_TAXONOMY_UPDATED 前后值审计同事务；过期返回 409/40002，客户端保留输入并提示刷新。提交后失效公开主题列表和详情缓存，不改变内容和可见范围。

用户列表新增精确 id；用户详情增加 bio、level、lastActiveDate（每日活动记录的最近北京时间日期；无记录为 null）与 contentCounts。计数使用和内容列表相同的过滤规则，不代表用户全部历史投稿。看板新增 newMoments/newMomentComments，沿用既有按创建日期统计产出的口径，保留所有旧字段。

这些接口仅使用管理 Cookie 和写入 CSRF，普通 Bearer 不可替代；移动端无需新增管理页面。

登录 verify 使用专用 AdminLoginVerifyDto；step-up 不接收 rememberDevice。verify/session 保留既有字段，session.idleMinutes 反映有效上限：短会话默认 30；记住设备为 10080，表示固定七天期限而非额外滑动空闲计时。并发登录在用户行锁内串行消费挑战、撤销旧会话和创建新会话，同一验证码只能成功一次。
