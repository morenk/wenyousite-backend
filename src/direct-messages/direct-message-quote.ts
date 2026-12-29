import type { Prisma } from '@prisma/client';
import { BusinessException } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';

type Messages = Pick<Prisma.TransactionClient, 'directMessage'>;

export function findDuplicate(db: Messages, senderId: string, clientRequestId: string) {
  return db.directMessage.findUnique({
    where: { senderId_clientRequestId: { senderId, clientRequestId } },
    select: { id: true, conversationId: true, recipientId: true, replyToMessageId: true },
  });
}

export function assertSameQuote(existing: string | null, requested?: string) {
  if ((existing ?? undefined) !== requested) {
    throw new BusinessException(ErrorCode.INVALID_DIRECT_MESSAGE, '幂等键已用于其他引用');
  }
}

/** 不向当前会话透露其他私聊的消息是否存在。引用只持久化 ID，读取时再投影。 */
export async function checkQuotedMessage(db: Messages, conversationId: string, id?: string) {
  if (!id) return;
  const original = await db.directMessage.findFirst({
    where: { id, conversationId, recalledAt: null },
    select: { id: true },
  });
  if (!original) throw new BusinessException(ErrorCode.INVALID_DIRECT_MESSAGE, '引用的消息不可用');
}
