import { Controller, Get, Query } from '@nestjs/common';
import { presignGet } from '@content-move/media';

@Controller('media')
export class MediaController {
  /** Короткоживущий presigned URL для превью/плеера (ТЗ 9, 11: ≤ 15 мин). */
  @Get()
  async get(@Query('key') key: string) {
    const url = await presignGet(key, 900);
    return { url };
  }
}
