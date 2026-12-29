-- 仅保留原消息关联，不复制私聊原文。旧消息没有引用。
ALTER TABLE "direct_messages" ADD COLUMN "reply_to_message_id" TEXT;
CREATE INDEX "direct_messages_reply_to_message_id_idx" ON "direct_messages"("reply_to_message_id");
ALTER TABLE "direct_messages" ADD CONSTRAINT "direct_messages_reply_to_message_id_fkey"
  FOREIGN KEY ("reply_to_message_id") REFERENCES "direct_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "post_bookmarks" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "post_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "post_bookmarks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "post_bookmarks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "post_bookmarks_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "post_bookmarks_user_id_post_id_key" ON "post_bookmarks"("user_id", "post_id");
CREATE INDEX "post_bookmarks_recent_idx" ON "post_bookmarks"("user_id", "created_at" DESC, "id" DESC);
CREATE INDEX "post_bookmarks_post_id_idx" ON "post_bookmarks"("post_id");
