import { ValidationPipe, Type } from '@nestjs/common';
import {
  ResolveModerationAppealDto,
  IssueAppealTokenDto,
} from '../moderation/dto/moderation-case.dto';
import { SanctionUserDto } from '../moderation/dto/moderation.dto';
import { UpdateThreadCategoryDto } from '../taxonomy/dto/thread-category.dto';
import { UpdateManagedTagDto } from './dto/taxonomy.dto';

describe('后台输入边界', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const validate = (metatype: Type, data: unknown) =>
    pipe.transform(data, { type: 'body', metatype });

  for (const dto of [UpdateManagedTagDto, UpdateThreadCategoryDto]) {
    it(dto.name + ' 不能把非空字段清空或让排序值溢出，允许清空描述', async () => {
      for (const data of [
        { name: null },
        { isActive: null },
        { sortOrder: null },
        { sortOrder: 2147483648 },
      ]) {
        await expect(validate(dto, data)).rejects.toThrow();
      }
      await expect(
        validate(dto, { description: null, isActive: false, sortOrder: 0 }),
      ).resolves.toMatchObject({
        description: null,
        isActive: false,
        sortOrder: 0,
      });
    });
  }

  it('拒绝空白处置理由、空白复核意见和不存在的日期', async () => {
    await expect(validate(SanctionUserDto, { type: 'BAN', reason: '  ' })).rejects.toThrow();
    await expect(
      validate(ResolveModerationAppealDto, { outcome: 'UPHELD', note: '  ' }),
    ).rejects.toThrow();
    await expect(
      validate(SanctionUserDto, {
        type: 'SUSPENSION',
        reason: '违规',
        endsAt: '2028-02-31T03:02:01Z',
      }),
    ).rejects.toThrow();
  });

  it('保留申诉登录密码首尾空格', async () => {
    const login = { account: 'test', password: ' 123456 ' };
    await expect(validate(IssueAppealTokenDto, login)).resolves.toMatchObject(login);
  });
});
