import { CoachesService } from './modules/coaches/coaches.service.js';
import { CoachesController } from './modules/coaches/coaches.controller.js';
import { PhoneVerificationService } from './modules/coaches/phone-verification.service.js';
import { ControlService } from './modules/control/control.service.js';
import { ControlController } from './modules/control/control.controller.js';
import { MatchesService } from './modules/matches/matches.service.js';
import { MatchesController } from './modules/matches/matches.controller.js';
import { LiveService } from './modules/matches/live.service.js';
import { PublicController } from './modules/public/public.controller.js';
import { PublicService } from './modules/public/public.service.js';
import { ProtocolsController } from './modules/protocols/protocols.controller.js';
import { ProtocolsService } from './modules/protocols/protocols.service.js';
import { ProtocolPublicationsService } from './modules/protocols/protocol-publications.service.js';
import { DrawsController } from './modules/draws/draws.controller.js';
import { DrawsService } from './modules/draws/draws.service.js';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { AccessService } from './modules/auth/access.service.js';
import { AuthGuard } from './modules/auth/auth.guard.js';
import { TatamisController } from './modules/tatamis/tatamis.controller.js';
import { TatamisService } from './modules/tatamis/tatamis.service.js';
import { Module } from '@nestjs/common';
import { AdjustmentService } from './modules/roster/adjustment.service.js';
import { RosterController } from './modules/roster/roster.controller.js';
import { RosterService } from './modules/roster/roster.service.js';
import { DatabaseService } from './database/database.service.js';
import { TournamentsService } from './modules/tournaments/tournaments.service.js';
import { TournamentsController } from './modules/tournaments/tournaments.controller.js';
import { RuntimeConfig } from './infrastructure/runtime-config.js';
import { RedisService } from './infrastructure/redis.service.js';
import { HealthController } from './infrastructure/health.controller.js';
@Module({
  controllers: [
    CoachesController,
    ControlController,
    MatchesController,
    PublicController,
    ProtocolsController,
    DrawsController,
    TournamentsController,
    RosterController,
    TatamisController,
    AuthController,
    HealthController,
  ],
  providers: [
    CoachesService,
    PhoneVerificationService,
    ControlService,
    MatchesService,
    LiveService,
    DatabaseService,
    PublicService,
    ProtocolsService,
    ProtocolPublicationsService,
    DrawsService,
    TournamentsService,
    RosterService,
    AdjustmentService,
    TatamisService,
    AuthService,
    AccessService,
    RuntimeConfig,
    RedisService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
