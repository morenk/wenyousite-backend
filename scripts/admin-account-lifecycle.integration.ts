import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { AdminAccountsService } from '../src/admin/admin-accounts.service';
import { EmailService } from '../src/email/email.service';
import { AuditService } from '../src/moderation/audit.service';
import { PrismaService } from '../src/prisma/prisma.service';

/** 由 admin-console.integration 在通过身份核验的本轮独立临时数据库内调用。 */
export async function verifyAdminAccountLifecycle(db: PrismaService, audit: AuditService) {
  const random = () => randomBytes(8).toString('hex');
  const create = (role: UserRole) =>
    db.user.create({
      data: {
        email: random() + '@e2e.invalid',
        username: 'adm_' + random(),
        password: random(),
        role,
      },
    });
  const supervisor = await create(UserRole.SUPER_ADMIN);
  const actor = { id: supervisor.id, username: supervisor.username, role: UserRole.SUPER_ADMIN };
  const target = await create(UserRole.USER);
  let deliver = true;
  let token = '';
  const email = {
    async sendAdminInvite(_email: string, link: string) {
      if (!deliver) throw new Error('隔离邮箱故障');
      token = new URL(link).searchParams.get('token')!;
      assert(token);
    },
  } as EmailService;
  const accounts = new AdminAccountsService(
    db,
    new ConfigService({ app: { webUrl: 'https://e2e.invalid' } }),
    email,
    audit,
  );
  const status = async (id: string) =>
    (await db.adminInvite.findUniqueOrThrow({ where: { id } })).status;
  const role = async () => (await db.user.findUniqueOrThrow({ where: { id: target.id } })).role;
  const expire = async (id: string) =>
    db.adminInvite.update({ where: { id }, data: { expiresAt: new Date(0) } });
  const invite = () => accounts.invite(actor, target.id, {});
  const first = await invite();
  await expire(first.id);
  await assert.rejects(accounts.accept(token, target.id), { status: 409 });
  assert.equal(await status(first.id), 'EXPIRED', '返回过期冲突前应已提交 EXPIRED');
  const second = await invite();
  await expire(second.id);
  assert(!(await accounts.list()).invites.some((row) => row.id === second.id));
  deliver = false;
  await assert.rejects(invite(), { status: 503 });
  assert.equal(await status(second.id), 'EXPIRED');
  assert.equal(await db.adminInvite.count({ where: { userId: target.id, status: 'PENDING' } }), 0);
  deliver = true;
  const pending = await invite();
  await assert.rejects(invite(), { status: 409 });
  const race = await Promise.allSettled([
    accounts.accept(token, target.id),
    accounts.cancel(actor, pending.id, '取消邀请', {}),
  ]);
  assert.equal(race.filter((result) => result.status === 'fulfilled').length, 1);
  const end = await status(pending.id);
  if (end === 'CANCELED') {
    assert.equal(await role(), 'USER');
    await invite();
    await accounts.accept(token, target.id);
  } else assert.equal(end, 'ACCEPTED');
  assert.equal(await role(), 'ADMIN');
  const session = await db.adminSession.create({
    data: {
      userId: target.id,
      tokenHash: randomBytes(32).toString('hex'),
      expiresAt: new Date(Date.now() + 3600000),
      lastActiveAt: new Date(Date.now() - 3600000),
    },
  });
  const current = (await accounts.list()).accounts.find((row) => row.id === target.id);
  assert(current && current.adminSessions.length === 0, '闲置过期的短会话不算在线');
  const changes = await Promise.allSettled([
    accounts.transferSuperAdmin(actor, target.id, '移交站务', {}),
    accounts.revoke(actor, target.id, '撤销权限', {}),
  ]);
  assert.equal(changes.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(await db.user.count({ where: { role: UserRole.SUPER_ADMIN, deletedAt: null } }), 1);
  assert.equal(await role(), changes[0].status === 'fulfilled' ? 'SUPER_ADMIN' : 'USER');
  assert((await db.adminSession.findUniqueOrThrow({ where: { id: session.id } })).revokedAt);
  console.log('管理员邀请过期、重邀、邮件恢复、取消竞争、交接与撤权互斥通过');
}
