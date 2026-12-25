import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    // One database, so run files one after another.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://tebyad:tebyad@localhost:5432/tebyad_test',
      AUTH_PEPPER: 'test-pepper-test-pepper-test-pepper-0000',
      SMS_PROVIDERS: 'console',
      OTP_RESEND_COOLDOWN_SECONDS: '0',
      OTP_MAX_PER_HOUR: '1000',
      RATE_LIMIT_PER_MINUTE: '100000',
      OTP_VERIFY_PER_IP_PER_MINUTE: '100000',
      // admin.e2e-spec.ts turns MFA on for itself; other suites test features, not the second factor.
      ADMIN_MFA_ROLES: '',
      JOBS_MODE: 'off',
      PROFILE_GIFT_RIAL: '500000',
      WEB_ORIGIN: 'http://localhost:3000',
      STORAGE_DIR: join(tmpdir(), `tebyad-e2e-storage-${process.pid}`),
    },
  },
});
