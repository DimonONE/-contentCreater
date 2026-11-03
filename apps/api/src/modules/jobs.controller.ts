import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { prisma } from '@content-move/db';

@Controller('jobs')
export class JobsController {
  @Get()
  list(
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('status') status?: string,
  ) {
    return prisma.job.findMany({
      where: {
        entityType: entityType || undefined,
        entityId: entityId || undefined,
        status: status as never,
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const job = await prisma.job.findUnique({ where: { id } });
    if (!job) throw new NotFoundException();
    return job;
  }
}
