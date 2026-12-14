// Telegram setup helpers. The bot token is read only from the local .env
// (never chat, never printed, never logged). Flow: owner creates the bot
// with @BotFather, puts TELEGRAM_BOT_TOKEN in .env through a secure local
// path, sends /start to the bot, then `npm run telegram:chat-id` prints
// the chat id(s) that talked to it so TELEGRAM_CHAT_ID can be filled in.
export async function telegramChatIds(): Promise<{ id: number; label: string }[]> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error(
    "TELEGRAM_BOT_TOKEN is not in .env yet. Create the bot with @BotFather and " +
    "put the token in the local .env through a secure path — never through chat.");
  const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
  if (!res.ok) throw new Error(`Telegram getUpdates -> HTTP ${res.status}`);
  const body = await res.json() as { result?: { message?: { chat?: {
    id: number; type: string; title?: string; username?: string; first_name?: string } } }[] };
  const seen = new Map<number, string>();
  for (const u of body.result ?? []) {
    const c = u.message?.chat;
    if (c) seen.set(c.id, c.title ?? c.username ?? c.first_name ?? c.type);
  }
  return [...seen].map(([id, label]) => ({ id, label }));
}
