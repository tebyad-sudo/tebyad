import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminCoursesService } from './admin-courses.service.js';
import { CertificateRenderer, GotenbergCertificateRenderer } from './certificate-renderer.js';
import { AdminCoursesController, CoursesController } from './courses.controller.js';
import { CoursesService } from './courses.service.js';
import { VideoTranscoder } from './video-transcoder.js';

@Module({
  imports: [UsersModule],
  controllers: [CoursesController, AdminCoursesController],
  providers: [CoursesService, AdminCoursesService, VideoTranscoder, { provide: CertificateRenderer, useClass: GotenbergCertificateRenderer }],
  exports: [CoursesService, VideoTranscoder],
})
export class CoursesModule {}
