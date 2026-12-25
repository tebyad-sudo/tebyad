import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminExamsService } from './admin-exams.service.js';
import { AdminExamsController, ExamsController } from './exams.controller.js';
import { ExamsService } from './exams.service.js';
import { AdminQuestionMediaController, QuestionMediaController, QuestionMediaService } from './question-media.js';

@Module({
  imports: [UsersModule],
  controllers: [ExamsController, AdminExamsController, AdminQuestionMediaController, QuestionMediaController],
  providers: [ExamsService, AdminExamsService, QuestionMediaService],
  exports: [ExamsService],
})
export class ExamsModule {}
