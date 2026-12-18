import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminExamsService } from './admin-exams.service.js';
import { AdminExamsController, ExamsController } from './exams.controller.js';
import { ExamsService } from './exams.service.js';

@Module({
  imports: [UsersModule],
  controllers: [ExamsController, AdminExamsController],
  providers: [ExamsService, AdminExamsService],
  exports: [ExamsService],
})
export class ExamsModule {}
