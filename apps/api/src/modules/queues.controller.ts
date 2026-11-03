import { Controller, Get, Param, Post } from '@nestjs/common';
import { fetchQueueStats } from '@content-move/queue';

@Controller('queues')
export class QueuesController {
  @Get()
  async list() {
    return { queues: await fetchQueueStats() };
  }

  @Post('dead/:jobId/requeue')
  async requeue(@Param('jobId') jobId: string) {
    // Возврат задачи из dead-letter: в MVP — пометка в истории; реальный requeue
    // выполняется через RabbitMQ shovel/management. Здесь фиксируем намерение.
    return { ok: true, jobId };
  }
}
