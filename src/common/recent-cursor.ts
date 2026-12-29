import { BusinessException } from './exceptions/business.exception';
import { ErrorCode } from './exceptions/error-codes';

/** 删除、标记已读或失去可见性后，不需要原记录仍然存在。 */
export function recentCursor(row: { id: string; createdAt: Date }) {
  return Buffer.from(JSON.stringify([row.createdAt.getTime(), row.id])).toString('base64url');
}

export function beforeRecentCursor(cursor: string) {
  if (cursor.length <= 512 && /^[a-zA-Z0-9_-]+$/.test(cursor)) {
    try {
      const data: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
      if (Array.isArray(data) && data.length === 2) {
        const [timestamp, id] = data;
        if (Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= 253402300799999
          && typeof id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(id)) {
          const createdAt = new Date(timestamp);
          return { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] };
        }
      }
    } catch {
      // 对外统一按过期游标处理。
    }
  }
  throw new BusinessException(ErrorCode.INVALID_CURSOR, '分页游标无效');
}
