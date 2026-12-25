import { Body, Controller, Get, Module, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';
import { SettingsService, settingsUpdateSchema, settingsView, type SettingsUpdate } from './settings.service.js';

@Controller('admin/settings')
@Roles('super_admin')
export class AdminSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  async get() {
    return settingsView(await this.settings.get());
  }

  @Put()
  async update(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Body({ schema: settingsUpdateSchema }) dto: SettingsUpdate) {
    return settingsView(await this.settings.update(dto, { userId: auth.userId, ip: clientIp(req) }));
  }
}

@Module({ controllers: [AdminSettingsController] })
export class SettingsAdminModule {}
