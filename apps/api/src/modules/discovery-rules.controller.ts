import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { prisma } from '@content-move/db';
import {
  createDiscoveryRuleDto,
  JobType,
  Queue,
  updateDiscoveryRuleDto,
} from '@content-move/shared';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';

@Controller('discovery-rules')
export class DiscoveryRulesController {
  @Get()
  list() {
    return prisma.discoveryRule.findMany({ orderBy: { createdAt: 'desc' } });
  }

  @Post()
  create(@Body() body: unknown) {
    const dto = parseOrThrow(createDiscoveryRuleDto, body);
    return prisma.discoveryRule.create({ data: dto });
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    const dto = parseOrThrow(updateDiscoveryRuleDto, body);
    return prisma.discoveryRule.update({ where: { id }, data: dto });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await prisma.discoveryRule.delete({ where: { id } });
    return { ok: true };
  }

  @Post(':id/run')
  async run(@Param('id') id: string) {
    await enqueueJob(Queue.DISCOVERY_RUN, JobType.DISCOVERY, 'rule', id);
    return { ok: true };
  }
}
