import { Body, Controller, Get, Put } from '@nestjs/common';
import { loadSettings, saveSettings } from '@content-move/queue';
import { settingsSchema } from '@content-move/shared';
import { parseOrThrow } from '../common/zod.pipe.js';

@Controller('settings')
export class SettingsController {
  @Get()
  get() {
    return loadSettings();
  }

  @Put()
  async put(@Body() body: unknown) {
    const settings = parseOrThrow(settingsSchema, body);
    // Сохранение инвалидирует Redis-кэш → воркеры подхватывают без рестарта.
    return saveSettings(settings);
  }
}
