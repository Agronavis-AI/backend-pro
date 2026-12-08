import type { Request, Response } from 'express';

jest.mock('../../src/modules/auth/totp.service', () => ({
  totpService: {
    status: jest.fn(),
    verify: jest.fn(),
    setup: jest.fn(),
  },
}));
jest.mock('../../src/middleware/auth.middleware', () => ({
  farmerId: () => 'farmer-1',
}));

import { authController } from '../../src/modules/auth/auth.controller';
import { totpService } from '../../src/modules/auth/totp.service';

const service = totpService as jest.Mocked<typeof totpService>;

function reqRes(body: Record<string, unknown> = {}) {
  const req = { body, user: { email: 'farmer@example.com' } } as unknown as Request;
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() } as unknown as Response;
  return { req, res };
}

/**
 * Enrolling a new authenticator replaces the old one, so it is as good as
 * turning two-factor off and costs the same proof.
 *
 * Before this, POST /auth/2fa/setup took no code at all: a password on its
 * own — phished, reused, read off a note — was enough to strip an account of
 * its second factor and bind a new authenticator to it.
 */
describe('starting two-factor setup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    service.setup.mockResolvedValue({
      qrCodeDataUrl: 'data:image/png;base64,x',
      manualKey: 'ABC',
      backupCodes: ['1'],
    });
  });

  describe('when two-factor is already on', () => {
    beforeEach(() => {
      service.status.mockResolvedValue({ enabled: true, backupCodesRemaining: 5 });
    });

    it('refuses with no code, and does not touch the authenticator', async () => {
      const { req, res } = reqRes({});
      await expect(authController.setupTwoFactor(req, res)).rejects.toThrow(/current code/i);
      expect(service.setup).not.toHaveBeenCalled();
    });

    it('refuses a wrong code, and does not touch the authenticator', async () => {
      service.verify.mockResolvedValue(false);
      const { req, res } = reqRes({ token: '000000' });
      await expect(authController.setupTwoFactor(req, res)).rejects.toThrow(/not valid/i);
      expect(service.setup).not.toHaveBeenCalled();
    });

    it('allows it once a current code is given', async () => {
      service.verify.mockResolvedValue(true);
      const { req, res } = reqRes({ token: '123456' });
      await authController.setupTwoFactor(req, res);
      expect(service.verify).toHaveBeenCalledWith('farmer-1', '123456');
      expect(service.setup).toHaveBeenCalledWith('farmer-1', 'farmer@example.com');
    });
  });

  describe('when two-factor is off', () => {
    beforeEach(() => {
      service.status.mockResolvedValue({ enabled: false, backupCodesRemaining: 0 });
    });

    it('needs no code, since there is no second factor to lose', async () => {
      const { req, res } = reqRes({});
      await authController.setupTwoFactor(req, res);
      expect(service.verify).not.toHaveBeenCalled();
      expect(service.setup).toHaveBeenCalledWith('farmer-1', 'farmer@example.com');
    });
  });

  it('still refuses an account with no email to bind to', async () => {
    const req = { body: {}, user: {} } as unknown as Request;
    const res = {} as Response;
    await expect(authController.setupTwoFactor(req, res)).rejects.toThrow(/email/i);
    expect(service.setup).not.toHaveBeenCalled();
  });
});
