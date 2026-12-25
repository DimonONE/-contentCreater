import { TikTokUploader } from '../packages/providers/src/real/tiktok-uploader.js';

const accountId = process.argv[2]?.trim();

if (!accountId) {
  console.error('Usage: pnpm exec tsx scripts/tiktok-auth.ts <accountId>');

  process.exitCode = 1;
} else {
  const uploader = new TikTokUploader();

  uploader.authorizeAccount(accountId).catch((error: unknown) => {
    console.error(
      'TikTok authorization failed:',
      error instanceof Error ? error.message : String(error),
    );

    process.exitCode = 1;
  });
}
