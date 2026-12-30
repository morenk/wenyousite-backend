# 通知模块

## 概述

站内通知的列表查询、未读计数、标记已读/未读、单条删除、一键全部已读、按类型过滤。关注、发帖、点赞、@提及和管理员活动通过 `NotificationProducer` 等待通知直接、幂等地写入 PostgreSQL；可靠业务事件在通知提交后才由 Outbox 确认。本模块同时提供查询、标注和删除。系统通知使用 `system` 类型；站务通知的 `fromUserId` 可为 null，协作者任免通知则指向实际操作者。响应中的 `type` 使用 OpenAPI 枚举，Web 与 Flutter 必须对未来新增的未知值安全降级。

## 涉及的模型

| 模型           | 用途                                                                     |
| -------------- | ------------------------------------------------------------------------ |
| `Notification` | 通知实体（userId + type + content + payload + 导航字段 + 稳定 eventKey） |

| 枚举               | 值                                                                            |
| ------------------ | ----------------------------------------------------------------------------- |
| `NotificationType` | reply, mention, new_post, thread_created, follow, like, tip, level_up, system |

## API 端点

| Method | Path                           | Guard    | 描述                                                           |
| ------ | ------------------------------ | -------- | -------------------------------------------------------------- |
| GET    | `/notifications?cursor=&type=` | AuthRead | 通知列表（Cursor 分页，支持按类型过滤，如 type=mention,reply） |
| GET    | `/notifications/unread`        | AuthRead | 未读通知数量                                                   |
| PATCH  | `/notifications/:id`           | AuthRead | 标记单条通知阅读状态（Body: { isRead: boolean }）              |
| DELETE | `/notifications/:id`           | AuthRead | 硬删除单条通知                                                 |
| POST   | `/notifications/read-all`      | AuthRead | 一键标记全部未读为已读                                         |

所有端点统一使用 `@AuthRead()` 守卫。

## 核心业务规则

- 通知列表按 createdAt DESC、id DESC 排序，Cursor 分页（默认 20 条/页，最大 50）
- 列表查询 include 关联关系：post（id/floorNumber/parentPostId/deletedAt）、thread（id/title/deletedAt）、fromUser（id/username/avatar/deletedAt），供前端拼接跳转 URL 并识别已删除的跳转对象。系统通知 fromUser 为 null
- 人工系统通知的 `payload.title` 是可选标题，正文仍为完整 `content`。历史标题缺失、空白或类型异常时按无标题处理，`payload.campaignId` 仅表示来源。
- 已投递的人工通知仅当 `target.kind=thread` 且 `target.state=ACTIVE` 时可跳转至 `target.threadId`。目标被隐藏、撤回、转私密或出现拉黑时保留站务标题和正文，清空跳转与关联摘要，按不可用目标处理。协作者变更等其他系统事件仍按内容权限过滤整条消息。
- 删除目标的通知记录继续保留在历史列表中；`target.state` 固定为 `CONTENT_DELETED` 或 `USER_DEACTIVATED`，`kind=none` 且所有导航 ID 为 null。响应强制显示为已读，数据库也在内容隐藏事务、迁移或首次读取时收敛为已读，且不能再标回未读
- `target.state=ACTIVE` 才能导航；真正没有业务目标的系统通知使用 `NO_TARGET`，仍可正常参与未读。PRIVATE 主题相关历史先按当前成员资格过滤，未获邀请者不会从通知数量、列表或内容字段获知主题存在
- 支持按类型过滤（`?type=mention,reply` 逗号分隔多个），兼容旧类型 `new_floor` / `subthread_created`（自动映射为 `new_post`）
- 未读数只统计当前仍可导航的目标和真正无目标的系统通知；删除、注销及无权读取的 PRIVATE 目标不计入角标
- `setReadStatus` 支持标记已读和标记未读，但不可用目标不能标回未读
- `remove` 为硬删除，使用 `deleteMany`（where id + userId），即使不存在也不报错；系统通知同样支持删除
- 通知创建由 `NotificationDeliveryService` 执行，`NotificationProducer` 是业务模块的统一应用入口；最终落库和移动推送前统一复核帖子父级、子贴、主题、动态、评论父级及 PRIVATE 成员资格，上游误算收件人也不会越权投递
- 通知创建时的结构化导航字段（postId / threadId / fromUserId）在创建时写入，查询时直接关联返回
- 新建楼中楼按原因分流：直接被回复者收到 `reply/action=reply`，payload 写入 `replyTargetUserId/replyTargetName`；其他管理者与有效订阅者收到 `new_post/action=new_reply`，兼容正文为“发送者 发布了楼中楼回复：预览”。历史通知不回填
- 他人发表新主楼层时，主题楼主因内容归属收到 `reply/action=reply`，回复目标就是楼主；同一楼层对非作者协作者和实际订阅者仍使用 `new_post/action=new_post`。显式 mention 继续覆盖两类次级通知
- `eventKey` 是同一业务事件的稳定幂等键，实际按 `userId + eventKey` 唯一；队列重试、编辑重试、关注/发布/点赞/系统通知重投不会重复插入
- 站务计划的每批通知和发送进度在同一事务提交。提交成功后才为本批新增的通知尽力排队发送设备提醒。排队失败或进程在提交后中断时，站内记录仍可读取，设备可能没有收到提示。设备提醒不决定送达人数，也不触发站内消息重发。
- 用户侧把 `eventKey` 视作不透明标识。新即时站务事件键仅含类型、随机事件编号和收件人编号。旧版即时键仅在读取时剔除管理员编号，保留库内原件、重放幂等与推送任务键，操作人仍可通过后台审计追溯。
- 协作者任命/撤销发送 `system` 通知，目标为主题且 `fromUserId` 是操作楼主。`action` 分别为 `thread_collaborator_added` / `thread_collaborator_removed`，payload 固定携带 `threadId/threadTitle/actorId/actorName/oldRole/newRole`；通知 eventKey 由真实角色转换的唯一事件 ID 派生，Outbox 重放只复用原通知
- 同一篇帖子按 `mention → 直接 reply → 管理者/订阅 new_post` 优先级去重，每个用户最多一条；同一批通知写入使用 `skipDuplicates` 兜底并发重试
- 新帖提及在 Outbox 重试时返回已持久化的完整 `PostMention` 快照并沿用 `mention:{postId}`，首次通知失败不会丢失或降级为回复/订阅通知
- 点赞通知按主题帖聚合；聚合事务使用 Serializable 隔离级别，并在 payload 中保留最近事件键，避免并发丢计数或重试重复累加
- 定时清理任务每天凌晨 4 点清理 90 天前已读的通知
- 响应把历史 `payload` 规范化为带 `schemaVersion=1` 的类型结构，并额外给出 `target.kind/state` 及相应 ID；新版 Web/Flutter 仅在 `state=ACTIVE` 时按 target 导航，`content` 继续作为旧数据和未知类型的降级字段
- 通知落库后按稳定事件键尽力进入 `mobile-push` 队列；FCM 只发送通用隐私提示，客户端回到 API 拉取权威内容。推送入队失败不会回滚或删除已提交通知，只输出不含正文和用户资料的结构化告警；推送本身允许延迟、折叠或丢失
- 通知摘要先把 Markdown 图片语法替换为 `[图片]`，再剥离其他 Markdown 标记；纯图片回复仍有可识别预览，同时图片 alt（包括 Milkdown 的 `1.00` 比例占位）不会进入通知文案
- 通知摘要会把顶层空段落协议标记（`<br />` 及历史变体）转换为空白并折叠，避免空行撑高或标签泄漏
- 摘要把 Milkdown 转义的字面标点（`\<` `\>` `\*` `\_` `` \` `` `\~` 等）统一替换为私有区占位符再交给 remove-markdown，清理后还原：字面字符完整保留、不残留孤立 `\`，且不会被强调/删除线/行内代码等正则误删；普通反斜杠路径（如 `C:\temp`）不受影响
- 字面 `<` 也被占位保护，避免跨行 `<...>` 被误判为 HTML 标签整段吞掉（回复只有 `<` 与 `>` 时预览会变空）；真实引用块（`> 文本`）与真实 Markdown 语法仍被清理
- Milkdown 硬换行（行尾反斜杠 `\` + 换行）还原为普通换行，避免预览残留字面 `\`

## 设计决策

- **权威状态不依赖 Redis 队列**：业务请求先写 Outbox，后台监听器等待通知直接落库后才确认事件；Redis 故障不会让已经提交的业务事件与站内通知永久脱节
- **结构化导航字段 + payload**：在 Notification 表冗余存储 postId / threadId / fromUserId 以及 payload JSON，API 映射为版本化 payload 与具名 target，客户端无需猜测字段组合
- **内容兼容**：保留 `content` 纯文本字段作为降级渲染，`payload` 为可选 JSON 字段供新版客户端使用
- **Cursor 分页而非偏移分页**：通知列表高频查询且数据持续增长，Cursor 分页避免 offset 在大数据量下性能衰减
- **硬删除而非软删除**：通知是可丢弃的 transient 数据，硬删除减少存储开销，无需维护 deletedAt 状态
- **系统通知混在列表**：系统通知与社交通知共用同一列表，通过 `type=system` 区分；`fromUserId` 仅在存在实际操作者时填写
- **定时清理**：90 天已读通知自动删除，防止表无限增长

## 仅未读

`GET /notifications` 可传布尔 `unreadOnly`。默认 false 返回历史，true 按与未读数相同的可达规则在分页前过滤，可同时传 `type`。切换筛选需重置游标。未读游标按时间和 ID 共同定位，原样回传，不依赖上一页尾行仍然存在。`POST /notifications/read-all` 仍然标记本人的全部通知，和私聊分开。
