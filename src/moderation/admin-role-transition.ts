import type { AdminRole } from './admin-policy.service';
import { Prisma, UserRole } from '@prisma/client';
import { activeSanctionWhere } from '../access/account-status';
import { lockInteractionUsers } from '../access/block-visibility.where';
import { forbidden } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';

/** 请求经过守卫后席位可能已移交。锁定参与者并复核当前权限，再处理邀请及会话。 */
export async function lockCurrentAdmin(
  tx: Prisma.TransactionClient,
  actorId: string,
  role: AdminRole,
  targets: string[],
) {
  await lockInteractionUsers(tx, [actorId, ...targets]);
  const current = await tx.user.findFirst({
    where: {
      id: actorId,
      role,
      deletedAt: null,
      sanctions: { none: activeSanctionWhere() },
    },
    select: { id: true },
  });
  if (!current) throw forbidden('管理员权限已变更，请重新登录', ErrorCode.ADMIN_REQUIRED);
}

export function lockSupervisor(
  tx: Prisma.TransactionClient,
  actorId: string,
  targets: string[] = [],
) {
  return lockCurrentAdmin(tx, actorId, UserRole.SUPER_ADMIN, targets);
}

export async function revokeRoleSessions(tx: Prisma.TransactionClient, userIds: string[]) {
  const where = { userId: { in: userIds }, revokedAt: null };
  const data = { revokedAt: new Date() };
  await tx.adminSession.updateMany({ where, data });
  await tx.refreshToken.updateMany({ where, data });
}
