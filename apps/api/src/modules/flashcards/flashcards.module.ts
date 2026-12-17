import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminFlashcardsService } from './admin-flashcards.service.js';
import { AdminFlashcardsController, FlashcardsController } from './flashcards.controller.js';
import { FlashcardsService } from './flashcards.service.js';

@Module({
  imports: [UsersModule],
  controllers: [FlashcardsController, AdminFlashcardsController],
  providers: [FlashcardsService, AdminFlashcardsService],
})
export class FlashcardsModule {}
