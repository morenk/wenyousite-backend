import * as fs from 'node:fs';

const coveragePath = 'contracts/mobile-v1-operation-coverage.json';
const fixturePath = 'contracts/mobile-v1-golden-fixtures.json';
const coverage = JSON.parse(fs.readFileSync(coveragePath, 'utf8')) as Record<string, any>;
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as Record<string, any>;
const failures: string[] = [];

const expectedCounts = { total: 275, v1: 130, deferred: 66, notApplicable: 75, infrastructure: 4 };
for (const [name, expected] of Object.entries(expectedCounts)) {
  if (coverage.counts?.[name] !== expected) {
    failures.push(
      `coverage.counts.${name} 应为 ${expected}，实际为 ${String(coverage.counts?.[name])}`,
    );
  }
}

const rows = Array.isArray(coverage.operations) ? coverage.operations : [];
for (const [operationId, method, path] of [
  ['postBookmarksFindAll', 'GET', '/api/v1/post-bookmarks'],
  ['postBookmarksStatus', 'GET', '/api/v1/post-bookmarks/{postId}'],
  ['postBookmarksSave', 'PUT', '/api/v1/post-bookmarks/{postId}'],
  ['postBookmarksRemove', 'DELETE', '/api/v1/post-bookmarks/{postId}'],
]) {
  const operation = rows.find((row: Record<string, unknown>) => row.operationId === operationId);
  if (operation?.disposition !== 'v1' || operation?.module !== 'social'
    || operation?.method !== method || operation?.path !== path) {
    failures.push(operationId + ': 私有楼层收藏须纳入移动端 V1');
  }
}
const textFonts = rows.find((row: Record<string, unknown>) => row.operationId === 'textFontsGetCatalog');
if (textFonts?.disposition !== 'v1' || textFonts?.module !== 'editor'
  || textFonts?.method !== 'GET' || textFonts?.path !== '/api/v1/meta/text-fonts') {
  failures.push('字体目录必须纳入移动端 V1 编辑器只读接口');
}
const fontRuntime = rows.find((row: Record<string, unknown>) => row.operationId === 'textFontsGetRuntimePolicy');
if (fontRuntime?.disposition !== 'v1' || fontRuntime?.module !== 'editor'
  || fontRuntime?.method !== 'GET' || fontRuntime?.path !== '/api/v1/meta/text-fonts/runtime-policy') {
  failures.push('字体运行策略必须纳入移动端 V1 编辑器独立只读接口');
}
for (const operationId of ['adminContentList', 'adminContentDetail', 'adminContentUpdateTaxonomy', 'adminTextFontsManagement', 'adminTextFontsCreateSubmission', 'adminTextFontsSubmission', 'adminTextFontsProcessSubmission', 'adminTextFontsReorder']) {
  const operation = rows.find((row: Record<string, unknown>) => row.operationId === operationId);
  if (operation?.disposition !== 'not_applicable' || operation?.module !== 'admin') {
    failures.push(`${operationId}: 综合管理接口不能纳入移动端功能范围`);
  }
}
const removeFollower = rows.find((row: Record<string, unknown>) => row.operationId === 'usersFollowRemoveFollower');
if (removeFollower?.disposition !== 'v1' || removeFollower?.method !== 'DELETE'
  || removeFollower?.path !== '/api/v1/users/me/followers/{id}') {
  failures.push('移除本人粉丝必须纳入移动端 V1 写接口');
}
const ensureInvite = rows.find((row: Record<string, unknown>) => row.operationId === 'threadsEnsureInviteLink');
if (ensureInvite?.disposition !== 'v1' || ensureInvite?.method !== 'PUT'
  || ensureInvite?.path !== '/api/v1/threads/{id}/invite-link') {
  failures.push('私帖邀请复用必须纳入移动端 V1 PUT 接口');
}
for (const [operationId, path] of [
  ['postsFindFloorWindow', '/api/v1/subthreads/{subthreadId}/posts/window'],
  ['postsFindReplyWindow', '/api/v1/posts/{id}/replies/window'],
]) {
  const operation = rows.find((row: Record<string, unknown>) => row.operationId === operationId);
  if (operation?.disposition !== 'v1' || operation?.method !== 'GET' || operation?.path !== path) {
    failures.push(operationId + ': 讨论直接定位必须纳入移动端 V1 有界读取');
  }
}
for (const [operationId, method, path] of [
  ['threadIdentitiesMine', 'GET', '/api/v1/threads/{threadId}/identity'],
  ['threadIdentitiesUpdate', 'PUT', '/api/v1/threads/{threadId}/identity'],
  ['threadIdentitiesClear', 'DELETE', '/api/v1/threads/{threadId}/identity'],
  ['threadIdentitiesFindUser', 'GET', '/api/v1/threads/{threadId}/identities/{userId}'],
  ['threadIdentitiesSetEnabled', 'PATCH', '/api/v1/threads/{threadId}/identity-settings'],
]) {
  const operation = rows.find((row: Record<string, unknown>) => row.operationId === operationId);
  if (operation?.disposition !== 'v1' || operation?.module !== 'threads' || operation?.method !== method || operation?.path !== path) failures.push(operationId + ': 帖内身份必须纳入移动端 V1');
}
const seen = new Set<string>();
for (const row of rows) {
  if (seen.has(row.operationId)) failures.push(`重复分类 operationId: ${row.operationId}`);
  seen.add(row.operationId);
  if (!['v1', 'deferred', 'not_applicable', 'infrastructure'].includes(row.disposition)) {
    failures.push(`${row.operationId}: disposition 无效`);
  }
  if (!['implemented', 'planned', 'deferred', 'not_applicable'].includes(row.status)) {
    failures.push(`${row.operationId}: status 无效`);
  }
  if (row.disposition === 'v1' && !['implemented', 'planned'].includes(row.status)) {
    failures.push(`${row.operationId}: V1 操作只能是 implemented/planned`);
  }
  if (row.disposition === 'deferred' && row.status !== 'deferred') {
    failures.push(`${row.operationId}: deferred 操作状态不一致`);
  }
  if (
    ['not_applicable', 'infrastructure'].includes(row.disposition) &&
    row.status !== 'not_applicable'
  ) {
    failures.push(`${row.operationId}: 非移动功能状态必须为 not_applicable`);
  }
  if (row.status === 'implemented' && (!Array.isArray(row.evidence) || row.evidence.length === 0)) {
    failures.push(`${row.operationId}: implemented 缺少自动测试证据`);
  }
}

if (coverage.contractVersion !== fixture.contractVersion) {
  failures.push('coverage 与黄金 fixture 的 contractVersion 不一致');
}
for (const section of [
  'compatibility',
  'authentication',
  'retry',
  'pagination',
  'postFloorAuthorFiltering',
  'collaborationManagement',
  'categories',
  'media',
  'profileCovers',
  'momentCommentNavigation',
  'idempotency',
  'unknownEnums',
  'readingAndMessages',
]) {
  if (!Array.isArray(fixture[section]) || fixture[section].length === 0) {
    failures.push(`黄金 fixture 缺少 ${section} 用例`);
  }
}

const profileCoverCases = new Map(
  (fixture.profileCovers as Array<Record<string, any>>).map((item) => [item.id, item]),
);
for (const id of [
  'profile-cover-mobile-present',
  'profile-cover-mobile-missing',
  'profile-cover-empty',
  'profile-cover-dual-write',
  'profile-cover-legacy-write',
  'profile-cover-remove',
]) {
  if (!profileCoverCases.has(id)) failures.push(`黄金 fixture 缺少双画幅用例 ${id}`);
}
const mobilePresent = profileCoverCases.get('profile-cover-mobile-present');
if (
  mobilePresent?.profileCover?.width / mobilePresent?.profileCover?.height !== 3 ||
  mobilePresent?.profileCover?.mobile?.width / mobilePresent?.profileCover?.mobile?.height !== 2 ||
  mobilePresent?.expectedSurface !== 'mobile'
) {
  failures.push('profile-cover-mobile-present 必须固定 Web 3:1、移动端 2:1 与移动优先');
}
const mobileMissing = profileCoverCases.get('profile-cover-mobile-missing');
if (mobileMissing?.profileCover?.mobile !== null || mobileMissing?.expectedSurface !== 'web') {
  failures.push('profile-cover-mobile-missing 必须固定移动裁切为空时回退 Web');
}
const dualWrite = profileCoverCases.get('profile-cover-dual-write');
if (!dualWrite?.request?.mediaId || !dualWrite?.request?.mobileMediaId) {
  failures.push('profile-cover-dual-write 必须同时包含 Web 与移动 mediaId');
}
const legacyWrite = profileCoverCases.get('profile-cover-legacy-write');
if (!legacyWrite?.request?.mediaId || 'mobileMediaId' in (legacyWrite?.request ?? {})) {
  failures.push('profile-cover-legacy-write 必须固定省略 mobileMediaId 的旧请求');
}
const momentNavigationCases = new Map(
  (fixture.momentCommentNavigation as Array<Record<string, any>>).map((item) => [item.id, item]),
);
for (const id of [
  'moment-comment-root-target',
  'moment-comment-reply-target',
  'moment-comment-tombstone-root',
  'moment-comment-target-unavailable',
  'moment-comment-context-transient-failure',
]) {
  if (!momentNavigationCases.has(id)) failures.push(`黄金 fixture 缺少动态评论定位用例 ${id}`);
}
const rootTarget = momentNavigationCases.get('moment-comment-root-target');
if (
  rootTarget?.contextRequest?.operationId !== 'momentsCommentContext' ||
  rootTarget?.contextResponse?.rootId !== rootTarget?.contextResponse?.targetId ||
  rootTarget?.expected?.scanPagination !== false
) {
  failures.push('moment-comment-root-target 必须直接注入并定位主评论且不得扫描分页');
}
const replyTarget = momentNavigationCases.get('moment-comment-reply-target');
if (
  replyTarget?.contextResponse?.targetParentCommentId !== replyTarget?.contextResponse?.rootId ||
  replyTarget?.expected?.injectTargetReply !== true ||
  replyTarget?.expected?.expandReplies !== true ||
  replyTarget?.expected?.scanPagination !== false
) {
  failures.push('moment-comment-reply-target 必须注入所属主评论与目标楼中楼且不得扫描分页');
}
const tombstoneRoot = momentNavigationCases.get('moment-comment-tombstone-root');
if (
  tombstoneRoot?.contextResponse?.rootDeleted !== true ||
  tombstoneRoot?.expected?.preserveRootTombstone !== true
) {
  failures.push('moment-comment-tombstone-root 必须保留已删除主评论墓碑上下文');
}
const unavailableTarget = momentNavigationCases.get('moment-comment-target-unavailable');
if (
  unavailableTarget?.httpStatus !== 404 ||
  unavailableTarget?.expected?.keepMomentDetail !== true ||
  unavailableTarget?.expected?.retryContext !== false
) {
  failures.push('moment-comment-target-unavailable 必须保留动态详情且不自动重试定位');
}
const transientFailure = momentNavigationCases.get('moment-comment-context-transient-failure');
if (
  transientFailure?.httpStatus !== 503 ||
  transientFailure?.expected?.keepMomentDetail !== true ||
  transientFailure?.expected?.retryContext !== true
) {
  failures.push('moment-comment-context-transient-failure 必须保留动态详情并允许重试定位');
}
const floorFilterCases = new Map(
  (fixture.postFloorAuthorFiltering as Array<Record<string, any>>).map((item) => [item.id, item]),
);
for (const id of [
  'post-floor-author-filter-compatibility',
  'post-floor-author-filter-owner',
  'post-floor-author-filter-collaborator',
  'post-floor-author-filter-player',
  'post-floor-author-filter-participant-excluded',
  'post-floor-author-filter-cursor-order',
  'post-floor-author-filter-preview-unaffected',
  'post-floor-author-directory-current-subthread',
  'post-reply-author-directory-current-root',
]) {
  if (!floorFilterCases.has(id)) failures.push(`黄金 fixture 缺少主楼作者筛选用例 ${id}`);
}
const floorCompatibility = floorFilterCases.get('post-floor-author-filter-compatibility');
if (
  'authorId' in (floorCompatibility?.request?.query ?? {}) ||
  floorCompatibility?.expected?.defaultOrder !== 'OLDEST' ||
  floorCompatibility?.expected?.preserveCursorBehavior !== true ||
  floorCompatibility?.expected?.previewAuthorFilter !== null
) {
  failures.push(
    'post-floor-author-filter-compatibility 必须固定省略筛选时的默认排序、游标与预览兼容行为',
  );
}
for (const id of [
  'post-floor-author-filter-owner',
  'post-floor-author-filter-collaborator',
  'post-floor-author-filter-player',
]) {
  const value = floorFilterCases.get(id);
  if (value?.expected?.includeInDirectory !== true || value?.expected?.filterRootFloors !== true) {
    failures.push(`${id} 必须进入角色目录并可筛选主楼层`);
  }
}
const excludedParticipant = floorFilterCases.get('post-floor-author-filter-participant-excluded');
if (
  excludedParticipant?.expected?.includeInDirectory !== false ||
  excludedParticipant?.expected?.response?.items?.length !== 0 ||
  excludedParticipant?.expected?.response?.cursor !== null ||
  excludedParticipant?.expected?.response?.hasMore !== false
) {
  failures.push('post-floor-author-filter-participant-excluded 必须排除普通参与者并固定为空页');
}
const floorCursor = floorFilterCases.get('post-floor-author-filter-cursor-order');
if (
  floorCursor?.request?.query?.order !== 'NEWEST' ||
  floorCursor?.expected?.preserveCursorVerbatim !== true ||
  floorCursor?.expected?.resetCursorWhenFilterChanges !== true
) {
  failures.push('post-floor-author-filter-cursor-order 必须固定作者、排序与游标的同一查询范围');
}
const floorPreview = floorFilterCases.get('post-floor-author-filter-preview-unaffected');
if (
  floorPreview?.previewReplies?.[0]?.authorId === floorPreview?.request?.authorId ||
  floorPreview?.expected?.includePreviewReplyIds?.[0] !== floorPreview?.previewReplies?.[0]?.id
) {
  failures.push('post-floor-author-filter-preview-unaffected 必须保留其他作者的楼中楼预览');
}
const floorAuthorDirectory = floorFilterCases.get('post-floor-author-directory-current-subthread');
if (
  floorAuthorDirectory?.request?.operationId !== 'postsFindFloorAuthors' ||
  floorAuthorDirectory?.expected?.scope !== 'currentSubthreadNonDeletedRootFloors' ||
  floorAuthorDirectory?.expected?.authorIds?.length !== 1
) {
  failures.push(
    'post-floor-author-directory-current-subthread 必须只返回当前子贴实际发言的角色作者',
  );
}
const replyAuthorDirectory = floorFilterCases.get('post-reply-author-directory-current-root');
if (
  replyAuthorDirectory?.request?.operationId !== 'postsFindReplyAuthors' ||
  replyAuthorDirectory?.expected?.scope !== 'currentRootNonDeletedReplies' ||
  replyAuthorDirectory?.expected?.authorIds?.length !== 1
) {
  failures.push(
    'post-reply-author-directory-current-root 必须只返回当前主楼层下实际回复的角色作者',
  );
}
const collaborationCases = new Map(
  (fixture.collaborationManagement as Array<Record<string, any>>).map((item) => [item.id, item]),
);
for (const id of [
  'collaboration-list-scope-and-cursor',
  'posting-capability-matrix',
  'posting-capability-blocked-but-readable',
  'collaborator-appointed-notification',
  'collaborator-revoked-notification',
]) {
  if (!collaborationCases.has(id)) failures.push(`黄金 fixture 缺少协作管理用例 ${id}`);
}
const collaborationList = collaborationCases.get('collaboration-list-scope-and-cursor');
if (
  collaborationList?.request?.operationId !== 'usersGetMyCollaboratedThreads' ||
  collaborationList?.expected?.includeRole !== 'COLLABORATOR' ||
  collaborationList?.expected?.invalidCursorBusinessCode !== 40007
) {
  failures.push('collaboration-list-scope-and-cursor 必须固定协作角色范围与非法游标语义');
}
const capabilityMatrix = collaborationCases.get('posting-capability-matrix');
if (
  capabilityMatrix?.expectedByViewer?.guest?.some(
    (reason: unknown) => reason !== 'AUTHENTICATION_REQUIRED',
  ) ||
  capabilityMatrix?.expectedByViewer?.owner?.some((reason: unknown) => reason !== null) ||
  capabilityMatrix?.expected?.samePolicyForFloorAndReply !== true
) {
  failures.push('posting-capability-matrix 必须固定游客、楼主和楼层/回复统一判定');
}
const blockedCapability = collaborationCases.get('posting-capability-blocked-but-readable');
if (
  blockedCapability?.expected?.threadRemainsReadable !== true ||
  blockedCapability?.expected?.denialReasons?.some(
    (reason: unknown) => reason !== 'BLOCKED_RELATION',
  )
) {
  failures.push('posting-capability-blocked-but-readable 必须固定拉黑后可读但不可发言');
}
const appointed = collaborationCases.get('collaborator-appointed-notification');
const revoked = collaborationCases.get('collaborator-revoked-notification');
if (
  appointed?.notification?.action !== 'thread_collaborator_added' ||
  revoked?.notification?.action !== 'thread_collaborator_removed' ||
  revoked?.expected?.exitManagementPage !== true ||
  revoked?.expected?.deduplicateOutboxReplay !== true
) {
  failures.push('协作者任免通知必须固定 action、撤权退出管理页与 Outbox 重放幂等');
}
const caseIds = Object.values(fixture)
  .filter(Array.isArray)
  .flatMap((cases: any[]) => cases.map((item) => item?.id));
if (caseIds.some((id) => typeof id !== 'string') || new Set(caseIds).size !== caseIds.length) {
  failures.push('黄金 fixture case id 必须存在且全局唯一');
}

if (failures.length > 0) throw new Error(`移动端 V1 契约检查失败：\n${failures.join('\n')}`);
console.log(
  `Mobile V1 contract is valid (${rows.length} classified operations, ${caseIds.length} golden cases)`,
);
