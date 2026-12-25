import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { type UpdateProfileDto, updateProfileSchema } from './users.schemas.js';
import { UsersService } from './users.service.js';

@Controller('me')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  me(@CurrentAuth() auth: AuthContext) {
    return this.users.getProfile(auth.userId);
  }

  @Patch()
  update(@CurrentAuth() auth: AuthContext, @Body({ schema: updateProfileSchema }) dto: UpdateProfileDto) {
    return this.users.updateProfile(auth.userId, dto);
  }

  @Post('onboarding')
  @HttpCode(HttpStatus.OK)
  onboarding(@CurrentAuth() auth: AuthContext) {
    return this.users.completeOnboarding(auth.userId);
  }
}
