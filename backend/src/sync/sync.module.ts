import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module';
import { SettlementModule } from '../settlement/settlement.module';
import { SyncController } from './sync.controller';
import { SyncScheduler } from './sync.scheduler';
import { SyncService } from './sync.service';

@Module({
  imports: [CategoriesModule, SettlementModule],
  controllers: [SyncController],
  providers: [SyncService, SyncScheduler],
  exports: [SyncService],
})
export class SyncModule {}
