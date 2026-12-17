# 业务错误码

> 本文件由 `pnpm docs:generate` 从 `ErrorCode` 生成，请勿手工维护数值。Flutter 必须按名称分支并保留 unknown fallback。

| 名称 | code | 含义 |
|---|---:|---|
| `SUCCESS` | 0 | 成功 |
| `VALIDATION_ERROR` | 40000 | 参数校验失败 |
| `BAD_REQUEST` | 40001 | 通用业务逻辑错误 |
| `OPTIMISTIC_LOCK_CONFLICT` | 40002 | 乐观锁冲突 |
| `INVALID_DICE_NOTATION` | 40003 | 骰子表达式不合法 |
| `DICE_ROLL_LIMIT_EXCEEDED` | 40004 | 单帖骰子次数超限 |
| `INVALID_DIRECT_MESSAGE` | 40005 | 私聊消息正文或附件不合法 |
| `INVALID_STICKER` | 40006 | 表情来源、格式或正文表情协议不合法 |
| `INVALID_CURSOR` | 40007 | 分页游标无法解析或不属于当前列表 |
| `INVALID_WENYOU_AMOUNT` | 40008 | 温油金额不是受支持的整数升 |
| `UNSUPPORTED_MARKDOWN_FORMAT` | 40009 | 正文包含工具栏能力白名单之外的 Markdown 结构 |
| `DISCUSSION_TARGET_FILTERED` | 40010 | 定位目标可访问，但被当前作者筛选排除；客户端可清筛选重试 |
| `RP_IDENTITY_CHANGED` | 40011 | 发言身份与编辑器确认状态不一致 |
| `RP_MENTION_CHANGED` | 40012 | 结构化提及标签不属于目标账号的帖内身份 |
| `RP_IDENTITY_LIMIT` | 40013 | 每账号每主题的未删除 RP 身份达到十个 |
| `MARKDOWN_CAPABILITY_REQUIRED` | 40014 | 编辑器未声明能够保留 Markdown 6 角色提及源码 |
| `ROLE_MENTIONS_DISABLED` | 40015 | 角色提及新写激活开关尚未开启 |
| `TEXT_COLOR_CAPABILITY_REQUIRED` | 40016 | 编辑器未声明能够保留文本颜色 v1 |
| `TEXT_COLOR_DISABLED` | 40017 | 文本颜色新写激活开关尚未开启 |
| `INVALID_TEXT_COLOR` | 40018 | 文本颜色受控标记不合法 |
| `TEXT_FONT_CAPABILITY_REQUIRED` | 40019 | 编辑器未声明能够保留文本字体 v1 |
| `TEXT_FONT_DISABLED` | 40020 | 文本字体新写激活开关尚未开启 |
| `INVALID_TEXT_FONT` | 40021 | 字体受控标记或字体身份不合法 |
| `UNAUTHORIZED` | 40100 | 未认证 |
| `TOKEN_EXPIRED` | 40101 | Token 过期（access token） |
| `TOKEN_INVALID` | 40102 | Token 无效 |
| `TOKEN_REVOKED` | 40103 | Token 已被撤销（refresh token 轮转盗用检测） |
| `TOKEN_THEFT_DETECTED` | 40104 | Token 盗用检测触发，对应登录终端退出 |
| `ACCOUNT_LOCKED` | 40105 | 账号已锁定（登录失败超限） |
| `ACCOUNT_DEACTIVATED` | 40106 | 账号已注销 |
| `ACCOUNT_SUSPENDED` | 40108 | 账号处于管理员暂停期 |
| `ACCOUNT_BANNED` | 40109 | 账号已被管理员永久封禁 |
| `LOGIN_FAILED` | 40110 | 登录凭据错误 |
| `CODE_EXPIRED` | 40111 | 验证码过期 |
| `CODE_INVALID` | 40112 | 验证码错误 |
| `CODE_ATTEMPTS_EXCEEDED` | 40113 | 验证码尝试次数超限 |
| `NO_CODE_RECORD` | 40114 | 缺少验证码记录（需先获取） |
| `SESSION_NOT_FOUND` | 40115 | 会话不存在 |
| `WRONG_OLD_PASSWORD` | 40116 | 旧密码错误（改密码时） |
| `ADMIN_SESSION_REQUIRED` | 40117 | 需要独立的 Web 管理会话 |
| `ADMIN_SESSION_EXPIRED` | 40118 | 管理会话已过期或被撤销 |
| `ADMIN_CHALLENGE_INVALID` | 40119 | 管理登录或二次验证挑战无效 |
| `APPEAL_TOKEN_INVALID` | 40120 | 仅限申诉接口的访问令牌无效 |
| `FORBIDDEN` | 40300 | 通用权限不足 |
| `NOT_THREAD_OWNER` | 40301 | 非主题帖所有者 |
| `NOT_COLLABORATOR` | 40302 | 非主题帖协作者 |
| `NOT_PLAYER` | 40303 | 非帖内玩家 |
| `CANNOT_MODERATE_OWNER` | 40304 | 越权管理 OWNER |
| `DIRECT_MESSAGE_BLOCKED` | 40305 | 私聊双方存在拉黑关系 |
| `DIRECT_MESSAGE_NOT_ALLOWED` | 40306 | 当前用户不能执行该私聊操作 |
| `TIP_NOT_ALLOWED` | 40307 | 自我打赏、拉黑关系或其他打赏策略拒绝 |
| `ADMIN_REQUIRED` | 40308 | 需要管理员角色 |
| `CANNOT_MODERATE_ADMIN` | 40309 | 不能管理同级或更高等级管理员 |
| `ADMIN_STEP_UP_REQUIRED` | 40310 | 当前管理会话需要重新验证邮箱 |
| `NOT_FOUND` | 40400 | 通用资源不存在 |
| `USER_NOT_FOUND` | 40401 | 用户不存在 |
| `THREAD_NOT_FOUND` | 40402 | 主题帖不存在 |
| `POST_NOT_FOUND` | 40403 | 楼层不存在 |
| `SUBTHREAD_NOT_FOUND` | 40404 | 子贴不存在 |
| `DRAFT_NOT_FOUND` | 40405 | 草稿不存在 |
| `TAG_NOT_FOUND` | 40406 | 标签不存在 |
| `SUBSCRIPTION_NOT_FOUND` | 40407 | 订阅不存在 |
| `INVITE_INVALID` | 40408 | 邀请链接无效或已失效 |
| `MEDIA_NOT_FOUND` | 40409 | 媒体文件不存在 |
| `REPORT_NOT_FOUND` | 40410 | 举报不存在 |
| `DIRECT_CONVERSATION_NOT_FOUND` | 40411 | 私聊会话不存在 |
| `DIRECT_MESSAGE_NOT_FOUND` | 40412 | 私聊消息不存在 |
| `STICKER_NOT_FOUND` | 40413 | 表情资产、收藏或导入记录不存在 |
| `THREAD_CATEGORY_NOT_FOUND` | 40414 | 主题帖分类不存在 |
| `MOMENT_NOT_FOUND` | 40415 | 动态或动态评论不存在 |
| `MODERATION_CASE_NOT_FOUND` | 40416 | 治理案件不存在 |
| `MODERATION_DECISION_NOT_FOUND` | 40417 | 治理决定不存在 |
| `MODERATION_APPEAL_NOT_FOUND` | 40418 | 申诉不存在 |
| `MEDIA_OBJECT_MISSING` | 40419 | 已预留媒体的对象尚未上传或直传未完成 |
| `CONFLICT` | 40900 | 通用冲突 |
| `EMAIL_ALREADY_REGISTERED` | 40901 | 邮箱已被注册 |
| `USERNAME_TAKEN` | 40902 | 用户名已被占用 |
| `ALREADY_MEMBER` | 40903 | 已是参与人 |
| `ALREADY_SUBSCRIBED` | 40904 | 已订阅 |
| `TAG_ALREADY_EXISTS` | 40905 | 标签已存在 |
| `DIRECT_MESSAGE_REQUEST_PENDING` | 40906 | 陌生消息请求仍待处理，不能继续发送 |
| `DIRECT_MESSAGE_REQUEST_DECLINED` | 40907 | 陌生消息请求已被拒绝 |
| `DIRECT_MESSAGE_RECALL_EXPIRED` | 40908 | 私聊消息已超过撤回时限 |
| `DIRECT_MESSAGE_MEDIA_ATTACHED` | 40909 | 图片已绑定到其他私聊消息 |
| `STICKER_LIMIT_REACHED` | 40910 | 表情收藏数量达到上限 |
| `STICKER_COLLECTION_VERSION_CONFLICT` | 40911 | 表情收藏夹版本冲突 |
| `IDEMPOTENCY_KEY_REUSED` | 40912 | 同一幂等键被复用于不同创建请求 |
| `INSUFFICIENT_WENYOU` | 40913 | 温油钱包余额不足 |
| `REPORT_ALREADY_PENDING` | 40914 | 同一用户已对同一目标提交待处理举报 |
| `REPORT_ALREADY_HANDLED` | 40915 | 举报已经结案 |
| `CONTENT_STATE_CONFLICT` | 40916 | 内容当前状态不允许执行隐藏或恢复 |
| `SANCTION_STATE_CONFLICT` | 40917 | 账号处罚当前状态冲突 |
| `THREAD_CATEGORY_ALREADY_EXISTS` | 40918 | 主题帖分类标识或名称已存在 |
| `TAXONOMY_STATE_CONFLICT` | 40919 | 分类或标签已停用，不能用于新内容 |
| `MODERATION_CASE_ALREADY_CLOSED` | 40920 | 治理案件已被其他管理员结案 |
| `APPEAL_ALREADY_SUBMITTED` | 40921 | 同一治理决定已经提交申诉 |
| `APPEAL_WINDOW_CLOSED` | 40922 | 治理决定已超过申诉期限 |
| `ADMIN_INVITE_CONFLICT` | 40923 | 管理员邀请已存在或已经处理 |
| `IMAGE_GALLERY_NOT_READY` | 40926 | 图片历史位置索引尚未回填完成 |
| `REGISTRATION_PAUSED` | 40924 | 注册被站务临时暂停 |
| `CONTENT_WRITES_PAUSED` | 40925 | 用户内容写入被站务临时暂停 |
| `TEXT_FONT_CATALOG_CHANGED` | 40927 | 字体目录分页快照已变化，需从第一页重取 |
| `TEXT_FONT_STATE_CONFLICT` | 40928 | 字体管理修订或当前状态冲突 |
| `TEXT_FONT_RIGHTS_REQUIRED` | 40929 | 字体授权材料尚未完整确认 |
| `TEXT_FONT_SUBMISSION_CONFLICT` | 40930 | 同一简化提交/处理键的不可变输入发生变化 |
| `TEXT_FONT_LIST_CHANGED` | 40931 | 字体管理列表或筛选排序绑定已变化 |
| `TEXT_FONT_WITHDRAWN` | 41001 | 字体版本已撤回，禁止下载与呈现 |
| `THREAD_EXPORT_MEDIA_LIMIT` | 41301 | 仅图片预算超限允许不含图片重试，正文与条数超限不可复用此码 |
| `TEXT_FONT_UNAVAILABLE` | 50301 | 动态字体服务或隔离处理依赖未就绪 |
| `RATE_LIMITED` | 42900 | 请求过于频繁 |
| `AUDIO_ACTIVE_LIMIT` | 42901 | 音频活动上传/处理中名额已满，可保留 mediaId 稍后恢复 |
| `AUDIO_DAILY_BYTES_LIMIT` | 42902 | UTC 当日新音频签发输入预留达到上限 |
| `INTERNAL_ERROR` | 50000 | 服务器内部错误 |
