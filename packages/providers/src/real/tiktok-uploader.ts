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

const text = (...variants: string[]) =>
  variants.map((v) => `contains(normalize-space(.), '${v}')`).join(' or ');

const POST_BUTTON = "//button[normalize-space()='Post' or normalize-space()='Опубликовать']";
const AI_LABEL = `//*[not(*) and (${text('AI-generated content', 'Контент, созданный ИИ', 'Создано ИИ', 'ИИ-контент')})]`;
const SHOW_MORE = `//*[(self::button or @role='button' or self::div) and not(*) and (${text('Show more', 'Ещё', 'Показать больше')})]`;
const TOGGLE_NEAR_LABEL =
  "ancestor::*[.//input[@type='checkbox'] or .//*[@role='switch']][1]//*[(self::input and @type='checkbox') or @role='switch'][1]";
const CONFIRM_DIALOG = `//*[@role='dialog']//button[${text('Turn on', 'Включить', 'Confirm', 'Подтвердить')}]`;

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
    return this.upload(accountId, [videoPath], caption, { aiGenerated: false });
  }

  /**
   * Фото-пост (мем): картинки загружаются тем же полем, что и видео (TikTok Studio сам
   * переключается в фото-режим). aiGenerated=true — пост не выйдет без включённой метки ИИ.
   */
  public async uploadPhotos(
    accountId: string,
    imagePaths: string[],
    caption: string,
    opts: { aiGenerated: boolean },
  ): Promise<TikTokUploadResult> {
    if (!imagePaths.length) throw new Error('no images to upload');
    return this.upload(accountId, imagePaths, caption, opts);
  }

  private async upload(
    accountId: string,
    files: string[],
    caption: string,
    opts: { aiGenerated: boolean },
  ): Promise<TikTokUploadResult> {
    try {
      const absolutePaths = files.map((f) => path.resolve(f));

      for (const f of absolutePaths) await fs.access(f);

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

      // Несколько файлов в одном поле — через перевод строки (так принимает WebDriver).
      await fileInput.sendKeys(absolutePaths.join('\n'));

      const captionElement = await driver.wait(
        until.elementLocated(By.css('[contenteditable="true"]')),
        this.timeout,
      );

      await captionElement.click();

      await captionElement.sendKeys(caption);

      if (opts.aiGenerated) await this.enableAiLabel();

      const postButton = await driver.wait(
        until.elementLocated(By.xpath(POST_BUTTON)),
        this.timeout,
      );

      await driver.wait(until.elementIsEnabled(postButton), this.timeout);

      await postButton.click();

      // Ищем реальную ссылку на опубликованный пост (видео или фото).
      const postLink = await driver.wait<TikTokUploadResult | null>(
        async () => {
          const links = await driver.findElements(By.css('a[href*="/video/"], a[href*="/photo/"]'));

          for (const link of links) {
            const href = await link.getAttribute('href');

            const m = href?.match(/\/(video|photo)\/(\d+)/);

            if (href && m) {
              return { externalId: m[1] === 'photo' ? `photo_${m[2]}` : m[2]!, url: href };
            }
          }

          return null;
        },
        60_000,
        'TikTok did not provide a confirmed post URL',
      );

      if (!postLink) throw new Error('TikTok did not provide a confirmed post URL');

      return postLink;
    } catch (error) {
      throw new Error(
        `TikTok browser upload failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      await this.close();
    }
  }

  /**
   * Включает «AI-generated content» (раздел «Ещё»/«Show more» на странице загрузки).
   * Не нашли переключатель или он не включился — бросаем ошибку ДО нажатия Post:
   * ИИ-контент без метки TikTok снимает.
   */
  private async enableAiLabel(): Promise<void> {
    const driver = await this.getDriver();

    const findLabel = async () => (await driver.findElements(By.xpath(AI_LABEL)))[0];

    let label = await findLabel();

    if (!label) {
      for (const more of await driver.findElements(By.xpath(SHOW_MORE))) {
        await more.click().catch(() => undefined);
      }

      label = await driver.wait(findLabel, 10_000).catch(() => undefined);
    }

    if (!label) throw new Error('AI-generated content toggle not found — post not published');

    // Ближайший к подписи переключатель.
    const toggle = await label.findElement(By.xpath(TOGGLE_NEAR_LABEL));

    const isOn = async () =>
      (await toggle.getAttribute('aria-checked')) === 'true' ||
      (await toggle.getAttribute('checked')) !== null ||
      (await toggle.isSelected().catch(() => false));

    if (!(await isOn())) {
      await toggle.click();

      // Иногда TikTok показывает диалог подтверждения метки.
      await driver.sleep(1000);

      for (const btn of await driver.findElements(By.xpath(CONFIRM_DIALOG))) {
        await btn.click().catch(() => undefined);
      }
    }

    if (!(await isOn())) throw new Error('AI-generated content toggle did not turn on — post not published');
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
