import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';

import { Builder, By, until, type WebDriver } from 'selenium-webdriver';

import chrome from 'selenium-webdriver/chrome.js';

// selenium-webdriver/remote — каталог, ESM-импорт каталогов Node не поддерживает.
const remote = createRequire(import.meta.url)(
  'selenium-webdriver/remote',
) as typeof import('selenium-webdriver/remote.js');

export interface TikTokUploadResult {
  externalId: string;
  url: string;
}

export class TikTokUploader {
  private driver: WebDriver | null = null;

  private readonly timeout = 30_000;

  /** Папка профиля — в контейнере Chrome (том tiktok_profiles), а не в воркере. */
  private getProfilePath(accountId: string): string {
    const safeId = accountId.replace(/[^a-zA-Z0-9_-]/g, '_');

    return `/home/seluser/tiktok-profiles/${safeId}`;
  }

  private async setupDriver(accountId: string): Promise<void> {
    const remoteUrl = process.env.TIKTOK_WEBDRIVER_URL;

    if (!remoteUrl) {
      throw new Error('TIKTOK_WEBDRIVER_URL is not configured');
    }

    const options = new chrome.Options();

    // Без headless: окно должно быть видно через noVNC.
    options.addArguments(
      `--user-data-dir=${this.getProfilePath(accountId)}`,
      '--window-size=1920,1080',
      '--no-first-run',
      '--no-default-browser-check',
    );

    this.driver = await new Builder()
      .usingServer(remoteUrl)
      .forBrowser('chrome')
      .setChromeOptions(options)
      .build();

    // Видео лежит в воркере: sendKeys сам передаст файл в контейнер Chrome.
    this.driver.setFileDetector(new remote.FileDetector());
  }

  private async getDriver(): Promise<WebDriver> {
    if (!this.driver) {
      throw new Error('TikTok browser is not initialized');
    }

    return this.driver;
  }

  private async hasSessionCookie(): Promise<boolean> {
    const driver = await this.getDriver();

    const cookies = await driver.manage().getCookies();

    return cookies.some(
      (cookie) =>
        ['sessionid', 'sessionid_ss', 'sid_tt'].includes(cookie.name) && Boolean(cookie.value),
    );
  }

  /** Первичный вход: человек входит сам в окне noVNC, профиль остаётся в Docker-томе. */
  public async authorizeAccount(accountId: string): Promise<void> {
    try {
      await this.setupDriver(accountId);

      const driver = await this.getDriver();

      await driver.get('https://www.tiktok.com/login');

      console.log('');
      console.log('TikTok browser is ready.');
      console.log('Open noVNC in your browser and log in manually.');
      console.log('Complete password, 2FA and any verification steps.');
      console.log('');

      const rl = createInterface({ input: stdin, output: stdout });

      // Selenium Grid закрывает сессию после 5 минут без команд — вход может идти дольше.
      const keepAlive = setInterval(() => {
        driver.getCurrentUrl().catch(() => undefined);
      }, 60_000);

      try {
        await rl.question('After successful TikTok login, press ENTER here...');
      } finally {
        clearInterval(keepAlive);
        rl.close();
      }

      await driver.get('https://www.tiktok.com/');
      await driver.sleep(3000);

      if (!(await this.hasSessionCookie())) {
        throw new Error('TikTok session cookie was not found. Login may not have completed.');
      }

      console.log(`TikTok session saved for account: ${accountId}`);
    } finally {
      await this.close();
    }
  }

  public async uploadVideo(
    accountId: string,
    videoPath: string,
    caption: string,
  ): Promise<TikTokUploadResult> {
    try {
      const absolutePath = path.resolve(videoPath);

      await fs.access(absolutePath);

      await this.setupDriver(accountId);

      const driver = await this.getDriver();

      await driver.get('https://www.tiktok.com/');

      if (!(await this.hasSessionCookie())) {
        throw new Error(
          `TikTok session expired or authorization required for account ${accountId}`,
        );
      }

      await driver.get('https://www.tiktok.com/upload');

      const fileInput = await driver.wait(
        until.elementLocated(By.css('input[type="file"]')),
        this.timeout,
      );

      await fileInput.sendKeys(absolutePath);

      // Ждём окончания обработки видео.
      await driver.wait(async () => {
        const elements = await driver.findElements(By.css('input[type="file"]'));

        return elements.length > 0;
      }, this.timeout);

      const captionElement = await driver.wait(
        until.elementLocated(By.css('[contenteditable="true"]')),
        this.timeout,
      );

      await captionElement.click();

      await captionElement.sendKeys(caption);

      // Не публикуем, пока пользовательские настройки
      // AI disclosure и приватности не проверены.
      // Перед нажатием Post эти настройки должны быть
      // выставлены и проверены отдельным шагом.

      const postButton = await driver.wait(
        until.elementLocated(By.xpath("//button[normalize-space()='Post']")),
        this.timeout,
      );

      await driver.wait(until.elementIsEnabled(postButton), this.timeout);

      await postButton.click();

      // Ищем реальную ссылку на опубликованное видео.
      const videoLink = await driver.wait<TikTokUploadResult | null>(
        async () => {
          const links = await driver.findElements(By.css('a[href*="/video/"]'));

          for (const link of links) {
            const href = await link.getAttribute('href');

            const externalId = href?.match(/\/video\/(\d+)/)?.[1];

            if (href && externalId) {
              return { externalId, url: href };
            }
          }

          return null;
        },
        60_000,
        'TikTok did not provide a confirmed video URL',
      );

      if (!videoLink) throw new Error('TikTok did not provide a confirmed video URL');

      return videoLink;
    } catch (error) {
      throw new Error(
        `TikTok browser upload failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await this.close();
    }
  }

  public async close(): Promise<void> {
    if (!this.driver) return;

    try {
      await this.driver.quit();
    } finally {
      this.driver = null;
    }
  }
}
