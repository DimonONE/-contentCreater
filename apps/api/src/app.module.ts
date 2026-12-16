import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './common/auth.guard.js';
import { AuthController } from './modules/auth.controller.js';
import { DashboardController } from './modules/dashboard.controller.js';
import { DiscoveryRulesController } from './modules/discovery-rules.controller.js';
import { SourcesController } from './modules/sources.controller.js';
import { ClipsController } from './modules/clips.controller.js';
import { PublicationsController } from './modules/publications.controller.js';
import { JobsController } from './modules/jobs.controller.js';
import { QueuesController } from './modules/queues.controller.js';
import { AccountsController } from './modules/accounts.controller.js';
import { SettingsController } from './modules/settings.controller.js';
import { MediaController } from './modules/media.controller.js';
import { AllowedChannelsController } from './modules/allowed-channels.controller.js';
import { MusicController } from './modules/music.controller.js';
import { VideosController } from './modules/videos.controller.js';
import { MemesController } from './modules/memes.controller.js';
import { EventsGateway } from './events.gateway.js';

@Module({
  controllers: [
    AuthController,
    DashboardController,
    DiscoveryRulesController,
    SourcesController,
    ClipsController,
    PublicationsController,
    JobsController,
    QueuesController,
    AccountsController,
    SettingsController,
    MediaController,
    AllowedChannelsController,
    MusicController,
    VideosController,
    MemesController,
  ],
  providers: [EventsGateway, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
