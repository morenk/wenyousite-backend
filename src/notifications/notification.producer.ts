import { Injectable } from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import type { CampaignBatch, StoredNotification } from './admin-notification';
import { NotificationDeliveryService } from './notification-delivery.service';

export interface NotificationJob {
  type: NotificationType;
  recipients: string[];
  content: string;
  postId?: string;
  threadId?: string;
  momentId?: string;
  momentCommentId?: string;
  fromUserId?: string;
  payload?: Record<string, unknown> | null;
  eventKey?: string;
  campaignId?: string;
}

/** 通知应用入口：同步等待权威通知落库，移动推送由投递服务尽力提交。 */
@Injectable()
export class NotificationProducer {
  constructor(private readonly delivery: NotificationDeliveryService) {}

  /** 仅落库。调用者负责将进度写入同一事务，成功提交后再排队。 */
  stageCampaignBatch(tx: Prisma.TransactionClient, batch: CampaignBatch) {
    return this.delivery.stageCampaignBatch(tx, batch);
  }

  pushCommitted(stored: StoredNotification[]) {
    return this.delivery.pushCommitted(stored);
  }

  /** 批量发送通知 */
  async notify(
    type: NotificationType,
    recipients: string[],
    content: string,
    opts?: {
      postId?: string;
      threadId?: string;
      momentId?: string;
      momentCommentId?: string;
      fromUserId?: string;
      payload?: Record<string, unknown>;
      /** 同一业务事件的稳定键；投递服务会按收件人拼接，保证 Outbox 重放幂等。 */
      eventKey?: string;
      campaignId?: string;
    },
  ) {
    if (recipients.length === 0) return 0;
    return this.delivery.deliver({
      type,
      recipients,
      content,
      payload: opts?.payload ?? null,
      ...opts,
    });
  }
}
